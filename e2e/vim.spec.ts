import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let app: ElectronApplication;
let page: Page;

const TABLE = 'above\n| a | b |\n| - | - |\n| one | two |\nbetween\n$$\nx + y\n$$\nbelow\n';

const editor = () => page.locator('.cm-content:visible');
const row = (name: string) => page.locator('.sidebar .row', { hasText: name });
const list = () => page.locator('.cm-tooltip-autocomplete');
const status = () => page.locator('.cm-vim-panel:visible');
const type = (text: string) => page.keyboard.type(text, { delay: 15 });
const press = async (...keys: string[]) => {
  for (const key of keys) await page.keyboard.press(key);
};
const saved = (name = 'Draft') => expect.poll(() => fs.readFile(path.join(base, `notes/${name}.md`), 'utf8'));

const toggle = (label: string) =>
  app.evaluate(({ Menu }, label) => {
    const view = Menu.getApplicationMenu()!.items.find((item) => item.label === '&View')!;
    view.submenu!.items.find((entry) => entry.label === label)!.click();
  }, label);
const toggleVim = () => toggle('Vim keys');
const clipboard = () => expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()));
/** Copies in another program, then comes back to the app. */
async function copyElsewhere(text: string) {
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), text);
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  await page.waitForTimeout(150);
}

async function start() {
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('page error:', error));
}
async function open(text: string) {
  await fs.writeFile(path.join(base, 'notes/Draft.md'), text);
  await start();
  await row('Draft').click();
  await expect(editor()).toBeVisible();
  await expect(status()).toContainText('NORMAL');
  await expect(editor()).toBeFocused();
}

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-app-')));
  await fs.mkdir(path.join(base, 'notes'));
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: path.join(base, 'notes'), vimKeys: true, vimClipboard: false }));
  await fs.writeFile(path.join(base, 'notes/Waves.md'), 'interference interference interval\n');
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('Vim keys are off at first, and the menu turns them on for good', async () => {
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: path.join(base, 'notes'), vimClipboard: false }));
  await fs.writeFile(path.join(base, 'notes/Draft.md'), '');
  await start();
  await row('Draft').click();
  await editor().click();
  await type('dd');
  await saved().toBe('dd');
  await expect(status()).toHaveCount(0);

  await toggleVim();
  await expect(status()).toContainText('NORMAL');
  await type('dd');
  await saved().toBe('');

  await app.close();
  await start();
  await expect(status()).toContainText('NORMAL');
  await toggleVim();
  await expect(status()).toHaveCount(0);
  await editor().click();
  await type('jk');
  await saved().toBe('jk');
});

test('edit with operators, counts, visual mode, repeat, undo and redo', async () => {
  await open('one two three\nfour\nfive\nsix\n');
  await type('dw');
  await saved().toBe('two three\nfour\nfive\nsix\n');
  await type('j2dd');
  await saved().toBe('two three\nsix\n');
  await type('uu');
  await saved().toBe('one two three\nfour\nfive\nsix\n');
  await press('Control+r');
  await saved().toBe('two three\nfour\nfive\nsix\n');
  await type('ggciwTWO');
  await press('Escape');
  await type('w.');
  await saved().toBe('TWO TWO\nfour\nfive\nsix\n');
  await type('jVjd');
  await saved().toBe('TWO TWO\nsix\n');
  await type('yyp');
  await saved().toBe('TWO TWO\nsix\nsix\n');
});

test('j and k go through tables and equations instead of over them', async () => {
  await open(TABLE);
  await expect(page.locator('.cm-table-view')).toBeVisible();
  await type('jjjfox');
  await expect(page.locator('.cm-table-view')).toHaveCount(0);
  await type('0');
  await type('jj');
  await expect(page.locator('.cm-table-view')).toBeVisible();
  await expect(page.locator('.cm-math-source').first()).toBeVisible();
  await type('jAz');
  await press('Escape');
  await saved().toBe(TABLE.replace('one', 'ne').replace('x + y', 'x + yz'));
  await type('G');
  await expect(page.locator('.cm-math-block')).toBeVisible();
  await type('kgkgk');
  await expect(page.locator('.cm-math-source').first()).toBeVisible();
  await page.screenshot({ path: '/tmp/vim-equation.png' });
  await type('gggjgj');
  await expect(page.locator('.cm-table-view')).toHaveCount(0);
});

test('suggestions work in insert mode and stay away in normal mode', async () => {
  await open('');
  await type('iinter');
  await expect(list()).toBeVisible();
  await press('Escape');
  await expect(status()).toContainText('NORMAL');
  await expect(list()).toHaveCount(0);
  await type('x');
  await page.waitForTimeout(200);
  await expect(list()).toHaveCount(0);
  await type('ccinter');
  await expect(list()).toBeVisible();
  await press('Tab', 'Enter');
  await type('$$');
  await press('Enter');
  await type('\\fra');
  await expect(list()).toBeVisible();
  await page.screenshot({ path: '/tmp/vim-insert.png' });
  await press('Tab');
  await type('a');
  await press('Tab');
  await type('b');
  await saved().toBe('interference\n$$\n\\frac{a}{b}\n$$');
});

test('keys without a Vim meaning do not change the text', async () => {
  await open('one\ntwo\n');
  await press('Tab', 'Shift+Tab', 'Shift+Enter');
  await type('v');
  await press('Enter', 'Tab', 'Escape');
  await type('ggx');
  await saved().toBe('ne\ntwo\n');
});

test('the shortcuts of the app keep working', async () => {
  await open('one two\n');
  // The menu only gets a key that the page has left alone.
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    addEventListener('keydown', (event) => event.ctrlKey && event.key.length === 1 && !event.defaultPrevented && seen.push(event.key));
  });
  await press('Control+o', 'Control+n', 'Control+w');
  await type('i');
  await press('Control+o', 'Control+n', 'Control+w', 'Escape');
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['o', 'n', 'w', 'o', 'n', 'w']);
  await type('0ve');
  await press('Control+b');
  await saved().toBe('**one** two\n');
  await press('Control+f');
  await expect(page.locator('.cm-search input[name=search]')).toBeFocused();
  await press('Escape');
  await expect(editor()).toBeFocused();
});

// Every other test here leaves the clipboard alone.
test.describe('the clipboard', { tag: '@clipboard' }, () => {
  // On is what people get when they have never chosen.
  const shareClipboard = () =>
    fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: path.join(base, 'notes'), vimKeys: true }));

  test('copy and paste with the clipboard', async () => {
    await open('one two\n');
    await type('"+yw');
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('one ');
    await app.evaluate(({ clipboard }) => clipboard.writeText('new '));
    await type('"+P');
    await saved().toBe('new one two\n');
    await type('u0ve');
    await press('Control+c');
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('one');
    await expect(status()).toContainText('NORMAL');
  });

  test('y, d and p use the normal clipboard', async () => {
    await shareClipboard();
    await open('one two\nthree\n');
    await type('yw');
    await clipboard().toBe('one ');
    await type('jdd');
    await clipboard().toBe('three\n');
    await type('ggP');
    await saved().toBe('three\none two\n');

    await copyElsewhere('new ');
    await type('P');
    await saved().toBe('new three\none two\n');
    await copyElsewhere('a line\r\n');
    await type('p');
    await saved().toBe('new three\na line\none two\n');

    // A named register keeps its text to itself.
    await type('gg"ayyGp');
    await clipboard().toBe('a line\r\n');
    await saved().toBe('new three\na line\none two\n\na line');
  });

  test('text copied elsewhere in the app can be pasted with p', async () => {
    await shareClipboard();
    await open('one\n');
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'command', command: 'search' }),
    );
    await expect(page.locator('.search input')).toBeFocused();
    await type('found');
    await press('Control+a', 'Control+c');
    await clipboard().toBe('found');
    await editor().click();
    await type('ggP');
    await saved().toBe('foundone\n');
  });

  test('sharing the clipboard can be switched off, and stays off', async () => {
    await shareClipboard();
    await open('one two\n');
    await toggle('Vim keys use the clipboard');
    await copyElsewhere('mine');
    await type('ywP');
    await saved().toBe('one one two\n');
    await clipboard().toBe('mine');
    await app.close();
    await start();
    await expect(status()).toContainText('NORMAL');
    await expect(editor()).toBeFocused();
    await copyElsewhere('still mine');
    await type('ggyw');
    await page.waitForTimeout(200);
    await clipboard().toBe('still mine');
  });
});

test('search, replace, save and close with commands', async () => {
  await open('one two\nthree two\n');
  await type('/two');
  await press('Enter');
  await type('nx');
  await saved().toBe('one two\nthree wo\n');
  await type(':%s/o/0/g');
  await press('Enter');
  await saved().toBe('0ne tw0\nthree w0\n');
  await type('ggx:wq');
  await page.screenshot({ path: '/tmp/vim-command.png' });
  await press('Enter');
  await expect(editor()).toHaveCount(0);
  await saved().toBe('ne tw0\nthree w0\n');
});

test('two panes of one note each have their own mode', async () => {
  await open('one\ntwo\n');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'command', command: 'open-right' }),
  );
  await expect(status()).toHaveCount(2);
  await expect(editor().nth(1)).toBeFocused();
  await type('jinew ');
  await expect(status().nth(0)).toContainText('NORMAL');
  await expect(status().nth(1)).toContainText('INSERT');
  await expect(editor().nth(0)).toContainText('new two');
  await saved().toBe('one\nnew two\n');
});

test('opening a search result leaves the cursor in normal mode', async () => {
  await open('');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'command', command: 'search' }),
  );
  await expect(page.locator('.search input')).toBeFocused();
  await type('interval');
  await page.locator('.hit.line').click();
  await expect(editor()).toContainText('interval');
  await expect(status()).toContainText('NORMAL');
  await expect(editor()).toBeFocused();
  await type('x');
  await saved('Waves').toBe('interference interference nterval\n');
});
