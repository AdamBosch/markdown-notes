import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let vault: string;
let app: ElectronApplication;
let page: Page;

const file = (rel: string) => path.join(vault, rel);
const editor = () => page.locator('.cm-content:visible');
const activeTab = () => page.locator('.dv-active-group .dv-active-tab');
const options = () => page.getByRole('option');
const hits = () => page.locator('.hit');
const selection = () => page.evaluate(() => getSelection()!.toString());

/** Clicks a menu item, as its keyboard shortcut would. */
const menu = (label: string) =>
  app.evaluate(({ Menu }, label) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((top) => top.submenu?.items ?? []);
    items.find((item) => item.label === label)!.click();
  }, label);

async function openByName() {
  await menu('Open note by name');
  await expect(page.getByLabel('Note name')).toBeFocused();
}

const long = Array.from({ length: 300 }, (_, i) => (i === 249 ? 'Here is the Entropy formula.' : `Line ${i + 1}`)).join('\n');

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-search-')));
  vault = path.join(base, 'My notes');
  await fs.mkdir(file('Physics'), { recursive: true });
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: vault }));
  await fs.writeFile(file('Physics/Heat.md'), long);
  await fs.writeFile(file('Physics/Waves.md'), 'A wave.\n');
  await fs.writeFile(file('Todo.md'), 'plain\n');
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  await expect(page.locator('.sidebar .row', { hasText: 'Todo' })).toBeVisible();
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('open a note by name with the keyboard, and go back to the previous one', async () => {
  await openByName();
  await page.keyboard.type('wav');
  await expect(options()).toHaveText(['WavesPhysics']);
  await page.keyboard.press('Enter');
  await expect(editor()).toBeFocused();
  await expect(activeTab()).toHaveText('Waves');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await openByName();
  await page.keyboard.type('todo');
  await page.keyboard.press('Enter');
  await expect(activeTab()).toHaveText('Todo');
  await openByName();
  await expect(options().first()).toHaveText('WavesPhysics');
  await page.screenshot({ path: '/tmp/quick-open.png' });
  await page.keyboard.press('Enter');
  await expect(activeTab()).toHaveText('Waves');
  await expect(editor()).toBeFocused();
  // The Enter that chose a note must not end up in it.
  expect(await fs.readFile(file('Physics/Waves.md'), 'utf8')).toBe('A wave.\n');
});

test('move through the list with arrows, and leave with Escape', async () => {
  await page.locator('.sidebar .row', { hasText: 'Todo' }).click();
  await expect(editor()).toBeFocused();
  await openByName();
  await page.keyboard.type('a');
  await expect(options()).toHaveCount(2);
  await page.keyboard.press('ArrowDown');
  await expect(options().nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(options().nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.type('zzz');
  await expect(page.getByRole('dialog')).toContainText('No note has that name.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(editor()).toBeFocused();
});

test('search all notes and jump to the line', async () => {
  await menu('Search all notes');
  await expect(page.getByLabel('Search all notes')).toBeFocused();
  await page.keyboard.type('entropy');
  await expect(hits()).toHaveText(['HeatPhysics', 'Here is the Entropy formula.']);
  await hits().nth(1).click();
  await expect(page.locator('.cm-line', { hasText: 'Entropy' })).toBeInViewport();
  await expect(editor()).toBeFocused();
  await expect.poll(selection).toBe('Entropy');
  await page.screenshot({ path: '/tmp/search.png' });

  // Again, now that the note is already open and scrolled away.
  await page.keyboard.press('Control+Home');
  await expect(page.locator('.cm-line', { hasText: 'Entropy' })).toHaveCount(0);
  await menu('Search all notes');
  await expect(page.getByLabel('Search all notes')).toBeFocused();
  await expect(hits()).toHaveCount(2);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cm-line', { hasText: 'Entropy' })).toBeInViewport();
  await expect(editor()).toBeFocused();
  await expect.poll(selection).toBe('Entropy');
  await expect(page.locator('.dv-tab')).toHaveCount(1);

  await page.getByLabel('Close search').click();
  await expect(page.locator('.sidebar .row', { hasText: 'Todo' })).toBeVisible();
  await page.waitForTimeout(600);
  expect(await fs.readFile(file('Physics/Heat.md'), 'utf8')).toBe(long);
});

test('results follow edits, and Ctrl opens a result to the right', async () => {
  await page.locator('.sidebar .row', { hasText: 'Todo' }).click();
  await expect(editor()).toBeFocused();
  await page.keyboard.type('zebra ');
  await page.getByRole('button', { name: 'Search all notes' }).click();
  await expect(page.getByLabel('Search all notes')).toBeFocused();
  await page.keyboard.type('zebra');
  await expect(hits()).toHaveText(['Todo', 'zebra plain']);
  await fs.writeFile(file('Physics/Waves.md'), 'A zebra too.\n');
  await expect(hits()).toHaveCount(4);
  await hits().filter({ hasText: 'A zebra too.' }).click({ modifiers: ['Control'] });
  await expect(editor()).toHaveCount(2);
  await expect(activeTab()).toHaveText('Waves');
  await page.getByLabel('Search all notes').fill('not there');
  await expect(page.locator('.results')).toContainText('Nothing found for “not there”.');
  await page.getByLabel('Search all notes').press('Escape');
  await expect(page.locator('.sidebar .row', { hasText: 'Todo' })).toBeVisible();
});
