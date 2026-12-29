import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';

let base: string;
let vault: string;
let app: ElectronApplication;
let page: Page;

const file = (rel: string) => path.join(vault, rel);
const disk = (rel: string) => fs.readFile(file(rel), 'utf8');
const row = (name: string) => page.locator('.sidebar .row', { hasText: new RegExp(`^[▸▾]?${name}$`) });
const editor = () => page.locator('.cm-content:visible');
const tab = (name: string) => page.locator('.dv-tab', { hasText: name });
const link = (text: string) => page.locator('.cm-content:visible .cm-link', { hasText: text });

/** A plain blue picture. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([90, 140, 220]))]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => line)));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

const HOME = `# Home

See [[Waves]], [[Waves#Speed|the speed]] and [[Not yet]].

A [site](https://example.com/page) and a [relative link](Physics/Waves.md).

![[blue.png|120]]

![[gone.png]]

| Name | Value | Note |
| :--- | ---: | --- |
| **bold** | 1 | [[Waves]] |
| \`a \\| b\` | | [[Waves\\|other]] |

Last line.
`;

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-links-')));
  vault = path.join(base, 'My notes');
  await fs.mkdir(file('Physics'), { recursive: true });
  await fs.mkdir(file('attachments'));
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: vault }));
  await fs.writeFile(file('Home.md'), HOME);
  await fs.writeFile(file('Closed.md'), 'Also [[Waves]] and [w](Physics/Waves.md), not `[[Waves]]`.\n');
  await fs.writeFile(file('Physics/Waves.md'), `# Waves\n\n${'Some text.\n\n'.repeat(80)}## Speed\n\nFast. Back to [[Home]].\n`);
  await fs.writeFile(file('attachments/blue.png'), png(300, 100));
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('page error:', error));
  await row('Home').click();
  await expect(editor()).toContainText('Last line.');
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('links show their text, and a click opens the note or heading', async () => {
  await expect(editor()).toContainText('See Waves, the speed and Not yet.');
  await expect(link('Not yet')).toHaveClass(/cm-link-missing/);
  await page.screenshot({ path: '/tmp/links.png' });
  await link('the speed').click();
  await expect(tab('Waves')).toBeVisible();
  await expect(page.locator('.cm-heading-2:visible', { hasText: 'Speed' })).toBeInViewport();
  await link('Home').click();
  // The link that was clicked is not left open for editing.
  await expect(editor()).toContainText('See Waves, the speed');
  await link('relative link').click();
  await expect(editor()).toContainText('Fast.');
  await expect(page.locator('.dv-tab')).toHaveCount(2);
});

test('Ctrl+click opens a link beside the note, and Alt+Enter opens the one at the cursor', async () => {
  await link('the speed').click({ modifiers: ['Control'] });
  await expect(editor()).toHaveCount(2);
  await editor().first().locator('.cm-line', { hasText: 'See' }).click({ position: { x: 5, y: 8 } });
  await page.keyboard.press('Home');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await expect(editor().first()).toContainText('See [[Waves]], the speed');
  await page.keyboard.press('Alt+Enter');
  await expect(page.locator('.dv-tab.dv-active-tab', { hasText: 'Waves' })).toBeVisible();
});

test('a link to a missing note creates it, and web links open in the browser', async () => {
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => void ((globalThis as { opened?: string }).opened = url);
  });
  await link('site').click();
  await expect.poll(() => app.evaluate(() => (globalThis as { opened?: string }).opened)).toBe('https://example.com/page');
  await link('Not yet').click();
  await expect(tab('Not yet')).toBeVisible();
  expect(await disk('Not yet.md')).toBe('');
  await tab('Home').click();
  await expect(link('Not yet')).not.toHaveClass(/cm-link-missing/);
});

test('pictures show, and a pasted one is saved and shown', { tag: '@clipboard' }, async () => {
  const pictures = page.locator('.cm-image img');
  await expect(pictures).toHaveCount(1);
  await expect.poll(() => pictures.first().evaluate((img: HTMLImageElement) => [img.naturalWidth, img.clientWidth])).toEqual([300, 120]);
  await expect(page.locator('.cm-image-missing')).toHaveText('Picture not found: gone.png');

  await page.locator('.cm-line', { hasText: 'Last line.' }).click();
  await page.keyboard.press('End');
  await app.evaluate(async ({ clipboard, ClipboardItem, BrowserWindow }, data) => {
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([Buffer.from(data, 'base64')], { type: 'image/png' }) })]);
    BrowserWindow.getAllWindows()[0].webContents.paste();
  }, png(40, 30).toString('base64'));
  await expect.poll(() => disk('Home.md')).toMatch(/Last line\.!\[\[Pasted image \d{14}\.png\]\]\n$/);
  await expect(pictures).toHaveCount(2);
  await expect.poll(() => pictures.last().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(40);
  expect((await fs.readdir(file('attachments'))).filter((name) => name.startsWith('Pasted'))).toHaveLength(1);
});

test('tables are drawn, and open for editing at the clicked cell', async () => {
  const table = page.locator('.cm-table-view table');
  await expect(table.locator('th')).toHaveText(['Name', 'Value', 'Note']);
  await expect(table.locator('td')).toHaveText(['bold', '1', 'Waves', 'a | b', '', 'other']);
  await expect(table.locator('td .cm-strong')).toHaveText('bold');
  await expect(table.locator('td').nth(1)).toHaveCSS('text-align', 'right');

  await table.locator('td').nth(1).click();
  await expect(table).toHaveCount(0);
  await page.keyboard.type('23');
  await expect.poll(() => disk('Home.md')).toContain('| **bold** | 123 | [[Waves]] |');
  await page.keyboard.press('Control+End');
  await expect(table.locator('td').nth(1)).toHaveText('123');
  // An empty cell can be filled in as well.
  await table.locator('td').nth(4).click();
  await expect(table).toHaveCount(0);
  await page.keyboard.type('x');
  await expect.poll(() => disk('Home.md')).toMatch(/\| `a \\\| b` \| ?x ?\| \[\[Waves\\\|other\]\] \|/);
  await page.keyboard.press('Control+End');
  await table.locator('.cm-link', { hasText: 'other' }).click();
  await expect(editor()).toContainText('Some text.');
});

test('typing [[ suggests notes, and ![[ suggests pictures', async () => {
  const list = page.locator('.cm-tooltip-autocomplete li');
  await page.locator('.cm-line', { hasText: 'Last line.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[');
  await expect(list).toHaveCount(2);
  await page.keyboard.type('wav');
  await expect(list).toHaveText([/^Waves/]);
  await page.keyboard.press('Tab');
  await page.keyboard.type(' and ![[');
  await expect(list.first()).toContainText('blue.png');
  await page.keyboard.press('Tab');
  await expect.poll(() => disk('Home.md')).toContain('Last line. [[Waves]] and ![[blue.png]]\n');
});

test('equations are drawn inside tables', async () => {
  await fs.writeFile(file('Home.md'), 'Top\n\n| a | b |\n| - | - |\n| $x^2$ | $\\frac{$ |\n| $\\left\\|x\\right\\|$ | |\n\nLast line.\n');
  const table = page.locator('.cm-table-view');
  await expect(table.locator('.katex')).toHaveCount(2);
  await expect(table.locator('.cm-math-error')).toHaveCount(1);
});

test('the arrow keys move into a table and out of it', async () => {
  const table = page.locator('.cm-table-view');
  await page.locator('.cm-line', { hasText: 'Last line.' }).click();
  await page.keyboard.press('ArrowUp');
  await expect(table).toHaveCount(1);
  await page.keyboard.press('ArrowUp');
  await expect(table).toHaveCount(0);
  await page.keyboard.type('Z');
  await expect.poll(async () => (await disk('Home.md')).split('\n').findIndex((line) => line.includes('Z'))).toBe(13);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  await expect(table).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await expect(table).toHaveCount(0);
});

test('renaming a note updates the links to it, in open and closed notes', async () => {
  await page.locator('.cm-line', { hasText: 'Last line.' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Typed.');
  await row('Physics').click();
  await row('Waves').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Water waves');
  await page.keyboard.press('Enter');

  await expect.poll(() => disk('Closed.md')).toBe('Also [[Water waves]] and [w](Physics/Water%20waves.md), not `[[Waves]]`.\n');
  await expect
    .poll(() => disk('Home.md'))
    .toBe(
      HOME.replaceAll('[[Waves', '[[Water waves').replace('Physics/Waves.md', 'Physics/Water%20waves.md').replace('Last line.', 'Last line. Typed.'),
    );
  await expect(editor()).toContainText('See Water waves, the speed');
  await expect(page.locator('.banner, .toast')).toHaveCount(0);

  // Moving a folder changes the links that spell out the way to it.
  await row('Physics').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Science');
  await page.keyboard.press('Enter');
  await expect.poll(() => disk('Closed.md')).toContain('[[Water waves]] and [w](Science/Water%20waves.md)');
});
