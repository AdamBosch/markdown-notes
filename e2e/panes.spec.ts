import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let vault: string;
let app: ElectronApplication;
let page: Page;

const file = (rel: string) => path.join(vault, rel);
const settingsFile = () => path.join(base, 'settings/settings.json');
const row = (name: string) => page.locator('.sidebar .row', { hasText: new RegExp(`^[▸▾]?${name}$`) });
const editor = () => page.locator('.cm-content:visible');
const tab = (name: string) => page.locator('.dv-tab', { hasText: name });

async function start() {
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  await expect(row('Left')).toBeVisible();
}
async function quit() {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;
}
async function menu(label: string) {
  await app.evaluate(({ Menu }, label) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((item) => item.submenu?.items ?? []);
    items.find((item) => item.label === label)!.click();
  }, label);
}
/** The text of each visible pane, from left to right. */
async function panes() {
  const found = await editor().evaluateAll((all) =>
    all.map((el) => ({ x: el.getBoundingClientRect().x, text: el.textContent })),
  );
  return found.sort((a, b) => a.x - b.x).map((pane) => pane.text);
}

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-panes-')));
  vault = path.join(base, 'My notes');
  await fs.mkdir(vault);
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(settingsFile(), JSON.stringify({ folder: vault }));
  await fs.writeFile(file('Left.md'), 'left text');
  await fs.writeFile(file('Right.md'), 'right text');
  await start();
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('the menu opens the current note to the right and to the left', async () => {
  // With nothing open there is nothing to show twice.
  await menu('Open to the right');
  await expect(editor()).toHaveCount(0);

  await row('Left').click();
  await expect(editor()).toHaveText('left text');
  await menu('Open to the right');
  await expect(editor()).toHaveCount(2);
  // The new pane is the current one, so the next note opens there.
  await row('Right').click();
  await expect.poll(panes).toEqual(['left text', 'right text']);
  await menu('Open to the left');
  await expect.poll(panes).toEqual(['left text', 'right text', 'right text']);
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('new ');
  await expect.poll(panes).toEqual(['left text', 'new right text', 'new right text']);
});

test('panes come back after a restart, in the same places and sizes', async () => {
  await row('Left').click();
  await expect(editor()).toHaveText('left text');
  await row('Right').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open to the right' }).click();
  await expect.poll(panes).toEqual(['left text', 'right text']);

  const sash = (await page.locator('.dv-sash:visible').first().boundingBox())!;
  await page.mouse.move(sash.x + sash.width / 2, sash.y + 300);
  await page.mouse.down();
  await page.mouse.move(sash.x + 150, sash.y + 300, { steps: 5 });
  await page.mouse.up();
  const width = async () => Math.round((await page.locator('.pane:visible').first().boundingBox())!.width);
  const before = await width();

  await quit();
  await start();
  await expect.poll(panes).toEqual(['left text', 'right text']);
  expect(Math.abs((await width()) - before)).toBeLessThanOrEqual(2);
  // The pane that was in use is in use again, and saves to its file.
  await expect(row('Right')).toHaveClass(/current/);
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' again');
  await expect.poll(() => fs.readFile(file('Right.md'), 'utf8')).toBe('right text again');
});

test('a renamed note comes back, and a deleted one does not', async () => {
  await row('Left').click();
  await expect(editor()).toHaveText('left text');
  await menu('Open to the right');
  await row('Right').click();
  await expect.poll(panes).toEqual(['left text', 'right text']);
  await row('Left').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Left behind');
  await page.keyboard.press('Enter');
  await expect(tab('Left behind')).toHaveCount(2);

  await quit();
  await fs.rm(file('Right.md'));
  await fs.writeFile(file('Left.md'), 'another note');
  await start();
  await expect(tab('Right')).toHaveCount(0);
  await expect(tab('Left behind')).toHaveCount(2);
  await expect.poll(panes).toEqual(['left text', 'left text']);
  await expect(page.locator('.pane-message')).toHaveCount(0);
});

test('a damaged layout does not stop the app from opening', async () => {
  await quit();
  await fs.writeFile(settingsFile(), JSON.stringify({ folder: vault, layouts: { [vault]: { grid: 'broken' } } }));
  await start();
  await row('Left').click();
  await expect(editor()).toHaveText('left text');
});

test('each notes folder keeps its own panes', async () => {
  await row('Left').click();
  await expect(editor()).toHaveText('left text');
  const other = path.join(base, 'Other');
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, 'Elsewhere.md'), 'elsewhere');
  const choose = (folder: string) =>
    app.evaluate(({ dialog, Menu }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      const items = Menu.getApplicationMenu()!.items.flatMap((item) => item.submenu?.items ?? []);
      items.find((item) => item.label.startsWith('Choose notes folder'))!.click();
    }, folder);
  // Switch at once, while the change to the panes is still waiting to be saved.
  await menu('Open to the right');
  await choose(other);
  await expect(row('Elsewhere')).toBeVisible();
  await expect(editor()).toHaveCount(0);
  await row('Elsewhere').click();
  await expect(editor()).toHaveText('elsewhere');
  await choose(vault);
  await expect.poll(panes).toEqual(['left text', 'left text']);
});
