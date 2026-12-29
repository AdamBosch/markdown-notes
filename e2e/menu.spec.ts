import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let app: ElectronApplication;
let page: Page;

const top = (name: string) => page.locator('.menu-bar .top > button', { hasText: name });
const entry = (name: string) => page.locator('.menu-bar .menu button', { hasText: name });
const menu = () => page.locator('.menu-bar .menu');
const editor = () => page.locator('.cm-content:visible');
const disk = () => fs.readFile(path.join(base, 'notes/Draft.md'), 'utf8');

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-menu-')));
  await fs.mkdir(path.join(base, 'notes'));
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: path.join(base, 'notes') }));
  await fs.writeFile(path.join(base, 'notes/Draft.md'), 'one two\n');
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`], colorScheme: null });
  page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('page error:', error));
  await page.locator('.sidebar .row', { hasText: 'Draft' }).click();
  await editor().click();
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('the menu bar runs commands and shows what is switched on', async () => {
  // The system's white one is gone.
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible())).toBe(false);

  await top('View').click();
  await expect(entry('Show or hide sidebar')).toContainText('Ctrl+Shift+E');
  await expect(entry('Same as system')).toHaveAttribute('aria-checked', 'true');
  await entry('Dark').click();
  await expect(menu()).toHaveCount(0);
  await expect.poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark');
  await top('View').click();
  await expect(entry('Dark')).toHaveAttribute('aria-checked', 'true');
  await expect(entry('Same as system')).toHaveAttribute('aria-checked', 'false');

  await entry('Suggest words').click();
  await top('View').click();
  await expect(entry('Suggest words')).toHaveAttribute('aria-checked', 'false');
  await entry('Show or hide sidebar').click();
  await expect(page.locator('.sidebar')).toHaveCount(0);

  // Pointing at another menu opens it, and a click elsewhere closes it.
  await top('View').click();
  await top('File').hover();
  await expect(entry('New note')).toBeVisible();
  await editor().click();
  await expect(menu()).toHaveCount(0);
});

test('the Edit menu acts on the text selected in the note', async () => {
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+Shift+ArrowRight');
  await top('Edit').click();
  await expect(entry('Copy')).toContainText('Ctrl+C');
  await entry('Cut').click();
  await expect.poll(disk).toBe(' two\n');
  await page.keyboard.press('Control+End');
  await top('Edit').click();
  await entry('Paste').first().click();
  await expect.poll(disk).toBe(' two\none');
  await top('Edit').click();
  await entry('Undo').click();
  await expect.poll(disk).toBe(' two\n');
  await top('Edit').click();
  await entry('Redo').click();
  await expect.poll(disk).toBe(' two\none');
});

test('the menus work from the keyboard, and typing carries on in the note after', async () => {
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Alt+f');
  await expect(entry('New note')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(entry('Undo')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(entry('Show or hide sidebar')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(entry('Suggest words')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu()).toHaveCount(0);
  await page.keyboard.type('three');
  await expect.poll(disk).toBe('one two\nthree');
  await page.keyboard.press('F10');
  await page.keyboard.press('ArrowUp');
  await expect(entry('Quit')).toBeFocused();
});

test('shortcuts still work with the system menu bar hidden', async () => {
  // Sent the way the system sends them, because Playwright's own key presses skip the app's shortcuts.
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    webContents.focus();
    webContents.sendInputEvent({ type: 'rawKeyDown', keyCode: 'E', modifiers: ['control', 'shift'] });
    webContents.sendInputEvent({ type: 'keyUp', keyCode: 'E', modifiers: ['control', 'shift'] });
  });
  await expect(page.locator('.sidebar')).toHaveCount(0);
});
