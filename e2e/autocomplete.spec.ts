import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let app: ElectronApplication;
let page: Page;

const list = () => page.locator('.cm-tooltip-autocomplete');
const type = (text: string) => page.keyboard.type(text, { delay: 15 });
const press = (key: string) => page.keyboard.press(key);
const saved = () => expect.poll(() => fs.readFile(path.join(base, 'notes/Draft.md'), 'utf8'));

async function start() {
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('page error:', error));
  await page.locator('.sidebar .row', { hasText: 'Draft' }).click();
  await page.locator('.cm-content').click();
}

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-app-')));
  await fs.mkdir(path.join(base, 'notes'));
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: path.join(base, 'notes') }));
  await fs.writeFile(path.join(base, 'notes/Draft.md'), '');
  await fs.writeFile(path.join(base, 'notes/Waves.md'), 'interference interference interval\n');
  await start();
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('write a fraction, a sum and a matrix from suggestions', async () => {
  await type('$$');
  await press('Enter');
  await type('\\fra');
  await expect(list().locator('li').first()).toContainText('\\frac');
  await expect(list().locator('li').first().locator('.katex')).toBeVisible();
  await page.screenshot({ path: '/tmp/autocomplete-latex.png' });
  await press('Tab');
  await type('a');
  await press('Tab');
  await type('\\bet');
  await press('Tab');
  await press('Tab');
  await type(' + \\sum_');
  await press('Escape');
  for (let i = 0; i < 5; i++) await press('Backspace');
  await type('\\sum');
  await press('ArrowDown');
  await press('ArrowDown');
  await press('Enter');
  await press('Tab');
  await press('Tab');
  await type('i');
  await press('Enter');
  await type('\\begin{pm');
  await press('Tab');
  for (const value of ['1', '2', '3', '4']) {
    await type(value);
    await press('Tab');
  }
  await saved().toBe(
    '$$\n\\frac{a}{\\beta} + \\sum_{i=1}^{n} i\n\\begin{pmatrix}\n1 & 2 \\\\\n3 & 4\n\\end{pmatrix}\n$$',
  );
});

test('$$ gets its closing half, and typing it by hand still works', async () => {
  await type('so $$x$$ and $y$, $5 or $6.');
  await press('Enter');
  await type('$$');
  await press('Backspace');
  await press('Backspace');
  await type('> $$');
  await press('Enter');
  await type('z');
  await saved().toBe('so $$x$$ and $y$, $5 or $6.\n> $$\n> z\n> $$');
});

test('a block written entirely by hand has no spare $$', async () => {
  await type('$$\nx + y\n$$\nafter\n> $$\nz\n$$ end');
  await saved().toBe('$$\nx + y\n$$\nafter\n> $$\n> z\n> $$ end');
});

test('a matrix inside a sentence stays on one line', async () => {
  await type('so $\\bmat');
  await press('Escape');
  for (let i = 0; i < 5; i++) await press('Backspace');
  await type('\\begin{bm');
  await press('Tab');
  await type('1');
  await saved().toBe('so $\\begin{bmatrix} 1 & b \\\\ c & d \\end{bmatrix}');
});

test('words from other notes are suggested, and Enter still starts a new line', async () => {
  await type('Inter');
  await expect(list().locator('li')).toHaveText(['Interference', 'Interval']);
  await page.screenshot({ path: '/tmp/autocomplete-words.png' });
  await press('Enter');
  await expect(list()).toHaveCount(0);
  await type('inter');
  await expect(list()).toBeVisible();
  await press('Tab');
  await type(' inter');
  await expect(list()).toBeVisible();
  await press('ArrowDown');
  await press('ArrowDown');
  await press('Enter');
  await type(' inter');
  await expect(list()).toBeVisible();
  await press('Escape');
  await expect(list()).toHaveCount(0);
  await saved().toBe('Inter\ninterference interval inter');
});

test('word suggestions can be switched off, and stay off', async () => {
  const toggle = () =>
    app.evaluate(({ Menu }) => {
      const view = Menu.getApplicationMenu()!.items.find((item) => item.label === '&View')!;
      const item = view.submenu!.items.find((entry) => entry.label === 'Suggest words')!;
      const was = item.checked;
      item.click();
      return was;
    });
  await type('inter');
  await expect(list()).toBeVisible();
  expect(await toggle()).toBe(true);
  await type(' inter');
  await expect(list()).toHaveCount(0);
  await type(' $\\alp');
  await expect(list()).toBeVisible();
  await press('Tab');
  await type('$');
  await saved().toBe('inter inter $\\alpha$');

  await app.close();
  await start();
  await press('Control+End');
  await type(' inter');
  await page.waitForTimeout(300);
  await expect(list()).toHaveCount(0);
  expect(await toggle()).toBe(false);
  await expect(async () => {
    await type(' inter');
    await expect(list()).toBeVisible({ timeout: 300 });
  }).toPass();
});
