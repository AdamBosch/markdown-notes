import { _electron, type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let app: ElectronApplication;
let page: Page;

const NOTE = `# Waves

A **wave** has $v = f \\lambda$ and links to [[Home]] and [[Not yet]], with \`code\`.

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$

| Name | Value |
| --- | --- |
| wave speed | $c$ |

> a quote about a wave

\`\`\`js
const wave = 'sine'; // comment
\`\`\`

![[line.svg|80]]

Last line.
`;
// Black ink with nothing behind it, like most exported diagrams.
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><path d="M0 20H80" stroke="black" stroke-width="4"/></svg>';

const settingsFile = () => path.join(base, 'settings/settings.json');
const savedTheme = async () => JSON.parse(await fs.readFile(settingsFile(), 'utf8')).theme;

async function start() {
  app = await _electron.launch({
    args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`],
    // Otherwise Playwright makes every page light, whatever the app asks for.
    colorScheme: null,
  });
  page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('page error:', error));
  await page.locator('.sidebar .row', { hasText: 'Waves' }).click();
  await expect(page.locator('.cm-content')).toContainText('Last line.');
}

/** Picks a mode in View > Appearance. */
const choose = (label: string) =>
  app.evaluate(({ Menu }, label) => {
    const view = Menu.getApplicationMenu()!.items.find((item) => item.label === '&View')!;
    const modes = view.submenu!.items.find((item) => item.label === 'Appearance')!.submenu!.items;
    modes.find((item) => item.label === label)!.click();
  }, label);
const chosen = () =>
  app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu()!.items.find((item) => item.label === '&View')!;
    const modes = view.submenu!.items.find((item) => item.label === 'Appearance')!.submenu!.items;
    return modes.filter((item) => item.checked).map((item) => item.label);
  });

/** How well text stands out from what is behind it, from 1 to 21, and how bright what is behind it is, from 0 to 1. */
const look = (target: Locator) =>
  target.first().evaluate((element) => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const luminance = () => {
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const paint = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    };
    const parents: Element[] = [];
    for (let at: Element | null = element; at; at = at.parentElement) parents.unshift(at);
    for (const parent of parents) paint(getComputedStyle(parent).backgroundColor);
    const behind = luminance();
    paint(getComputedStyle(element).color);
    const text = luminance();
    return { contrast: (Math.max(text, behind) + 0.05) / (Math.min(text, behind) + 0.05), behind };
  });
async function expectDark(target: Locator, contrast = 4.5) {
  await expect(target.first()).toBeVisible();
  const seen = await look(target);
  expect(seen.behind, `${target} has a dark background`).toBeLessThan(0.15);
  expect(seen.contrast, `${target} is readable`).toBeGreaterThanOrEqual(contrast);
}
const brightness = async () => (await look(page.locator('.cm-content'))).behind;

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-theme-')));
  await fs.mkdir(path.join(base, 'notes'));
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(settingsFile(), JSON.stringify({ folder: path.join(base, 'notes') }));
  await fs.writeFile(path.join(base, 'notes/Waves.md'), NOTE);
  await fs.writeFile(path.join(base, 'notes/Home.md'), 'A wave at home\n');
  await fs.writeFile(path.join(base, 'notes/line.svg'), SVG);
  await start();
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('the mode is picked in the menu, changes open notes at once, and is remembered', async () => {
  expect(await chosen()).toEqual(['Same as system']);
  await choose('Light');
  await expect.poll(brightness).toBeGreaterThan(0.9);
  await choose('Dark');
  await expect.poll(brightness).toBeLessThan(0.05);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor())).toBe('#1B1D21');
  await expect.poll(savedTheme).toBe('dark');

  await app.close();
  await start();
  expect(await chosen()).toEqual(['Dark']);
  expect(await brightness()).toBeLessThan(0.05);

  await choose('Same as system');
  await expect.poll(savedTheme).toBe('system');
  expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('system');
});

test('a mode the app does not know falls back to the system one', async () => {
  await app.close();
  await fs.writeFile(settingsFile(), JSON.stringify({ folder: path.join(base, 'notes'), theme: 'purple' }));
  await start();
  expect(await chosen()).toEqual(['Same as system']);
});

test('every part of the app is readable in the dark', async () => {
  await choose('Dark');
  await expect.poll(brightness).toBeLessThan(0.05);
  await page.locator('.cm-line', { hasText: 'Last line.' }).click();
  for (const part of [
    '.sidebar .row', '.dv-tab', '.cm-heading-1', '.cm-math .katex', '.cm-math-block .katex', '.cm-link', '.cm-link-missing',
    '.cm-code', '.cm-table-view th', '.cm-table-view td', '.cm-table-view .katex', '.cm-blockquote', '.cm-fencedcode', '.cm-fencedcode span',
  ]) {
    await expectDark(page.locator(part));
  }
  await expect(page.locator('.cm-image img')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.screenshot({ path: '/tmp/dark-note.png' });

  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n$\\fra');
  await expectDark(page.locator('.cm-tooltip-autocomplete li'));
  await expectDark(page.locator('.cm-tooltip-autocomplete .katex'));
  await expectDark(page.locator('.cm-completionDetail'));
  await page.keyboard.press('ArrowDown');
  await expectDark(page.locator('.cm-tooltip-autocomplete li[aria-selected]'));
  await page.screenshot({ path: '/tmp/dark-autocomplete.png' });
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+f');
  await page.keyboard.type('wave');
  await page.keyboard.press('Enter');
  for (const part of ['.cm-textfield', '.cm-button', '.cm-search label', '.cm-search [name=close]', '.cm-searchMatch', '.cm-blockquote .cm-searchMatch', '.cm-searchMatch-selected']) {
    await expectDark(page.locator(part));
  }
  await page.screenshot({ path: '/tmp/dark-find.png' });
  await page.keyboard.press('Escape');

  await expectDark(page.locator('.menu-bar .top > button'));
  await page.getByRole('menuitem', { name: 'View' }).click();
  for (const part of ['.menu-bar .menu button', '.menu-bar kbd', '.menu-bar .group-label']) await expectDark(page.locator(part));
  await page.screenshot({ path: '/tmp/dark-menu.png' });
  await page.keyboard.press('Escape');

  await page.locator('.sidebar .row', { hasText: 'Home' }).click({ button: 'right' });
  await expectDark(page.locator('.menu button'));
  await page.keyboard.press('Escape');

  const command = (name: string) =>
    app.evaluate(({ BrowserWindow }, command) => BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'command', command }), name);
  await command('search');
  await page.locator('.search input').fill('wave');
  await expectDark(page.locator('.search input'));
  await expectDark(page.locator('.hit.line'));
  await expectDark(page.locator('.hit mark'));
  await page.screenshot({ path: '/tmp/dark-search.png' });
  await command('quick-open');
  await page.locator('.quick-open input').fill('wav');
  await expectDark(page.locator('.quick-open input'));
  await expectDark(page.locator('.quick-open li[aria-selected=true]'));
  await expectDark(page.locator('.quick-open footer'));
  await page.screenshot({ path: '/tmp/dark-quick-open.png' });
});
