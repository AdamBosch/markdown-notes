import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let vault: string;
let app: ElectronApplication;
let page: Page;

const file = (rel: string) => path.join(vault, rel);
const disk = (rel: string) => fs.readFile(file(rel), 'utf8');
const row = (name: string) => page.locator('.sidebar .row', { hasText: new RegExp(`^[▸▾]?${name}$`) });
const editor = () => page.locator('.cm-content:visible');
const tab = (name: string) => page.locator('.dv-tab', { hasText: name });

async function start() {
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  await expect(row('Physics')).toBeVisible();
  page.on('pageerror', (error) => console.error('page error:', error));
}
async function command(name: string) {
  await app.evaluate(({ BrowserWindow }, command) => {
    BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'command', command });
  }, name);
}

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-app-')));
  vault = path.join(base, 'My notes');
  await fs.mkdir(file('Physics'), { recursive: true });
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: vault }));
  await fs.writeFile(
    file('Physics/Waves.md'),
    '# Waves\n\nSome **bold** and *italic* text with `code`.\n\n- first\n- [ ] do this\n\n> a quote\n\n```js\nconst a = 1;\n```\n\nThe end.\n',
  );
  await fs.writeFile(file('Todo.md'), 'plain\n');
  await start();
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('browse folders and read a formatted note', async () => {
  await row('Physics').click();
  await row('Waves').click();
  await expect(editor()).toContainText('Some bold and italic text');
  await page.locator('.cm-line', { hasText: 'The end.' }).click();
  await expect(page.locator('.cm-heading-1')).toHaveText('Waves');
  await page.screenshot({ path: '/tmp/note.png' });
  // The source shows only where the cursor is.
  await page.locator('.cm-strong').click();
  await expect(editor()).toContainText('**bold**');
  await expect(editor()).not.toContainText('*italic*');
});

test('typing saves by itself, and a checkbox changes the note', async () => {
  await row('Physics').click();
  await row('Waves').click();
  await page.locator('.cm-line', { hasText: 'The end.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Really.');
  await expect.poll(() => disk('Physics/Waves.md')).toContain('The end. Really.\n');
  await page.locator('.cm-checkbox').click();
  await expect.poll(() => disk('Physics/Waves.md')).toContain('- [x] do this');
});

test('closing the window saves the last keystrokes', async () => {
  await row('Todo').click();
  await editor().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('last words');
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;
  expect(await disk('Todo.md')).toBe('plain\nlast words');
});

test('create, rename and move notes while they stay open', async () => {
  await command('new-note');
  await page.getByLabel('Name', { exact: true }).fill('Ideas');
  await page.keyboard.press('Enter');
  await expect(tab('Ideas')).toBeVisible();
  await page.keyboard.type('hello');
  await expect.poll(() => disk('Ideas.md')).toBe('hello');

  await row('Ideas').dragTo(row('Physics'));
  // The move may not have happened yet, and `poll` stops at the first exception.
  await expect.poll(() => disk('Physics/Ideas.md').catch(() => null)).toBe('hello');
  await editor().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' again');
  await expect.poll(() => disk('Physics/Ideas.md')).toBe('hello again');
  await expect(fs.access(file('Ideas.md'))).rejects.toThrow();
  await expect(page.locator('.banner')).toHaveCount(0);
});

test('a name that is taken is refused with a reason', async () => {
  await row('Todo').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New note' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Todo');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('already exists');
  expect(await disk('Todo.md')).toBe('plain\n');
});

test('deleting closes the tab', async () => {
  // The trash is not available on a test machine, so stand in for it.
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (full) => (await process.getBuiltinModule('fs/promises')).rm(full, { recursive: true });
  });
  await row('Todo').click();
  await expect(tab('Todo')).toBeVisible();
  await row('Todo').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to trash' }).click();
  await expect(row('Todo')).toHaveCount(0);
  await expect(tab('Todo')).toHaveCount(0);
});

test('changes made by another program appear, and never overwrite yours', async () => {
  await row('Todo').click();
  await expect(editor()).toHaveText('plain');
  await fs.writeFile(file('Todo.md'), 'from outside\n');
  await expect(editor()).toContainText('from outside');
  await fs.writeFile(file('New.md'), '');
  await expect(row('New')).toBeVisible();

  // Type and change the file in the same moment.
  await editor().click();
  await page.keyboard.type('mine ');
  await fs.writeFile(file('Todo.md'), 'theirs\n');
  await expect(page.locator('.banner')).toContainText('Another program changed this note');
  expect(await disk('Todo.md')).toBe('theirs\n');
  await page.getByRole('button', { name: 'Keep my version' }).click();
  await expect.poll(() => disk('Todo.md')).toContain('mine');
  await expect(page.locator('.banner')).toHaveCount(0);
});

test('one note in two panes stays in step', async () => {
  await row('Todo').click();
  await row('Todo').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open to the right' }).click();
  await expect(editor()).toHaveCount(2);
  await editor().last().click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('both ');
  await expect(editor().first()).toContainText('both plain');
  await page.keyboard.press('Control+z');
  await expect(editor().first()).toHaveText('plain');
  await page.screenshot({ path: '/tmp/panes.png' });
});
