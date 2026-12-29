import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let vault: string;
let app: ElectronApplication;
let page: Page;

const NOTES: Record<string, string> = {
  'Alpha.md': 'See [b](Beta.md) and [[Gamma]].\n',
  'Beta.md': 'beta\n',
  'Gamma.md': 'gamma\n',
  'Home.md': '[a](Alpha.md) [b](Beta.md) [w](Physics/Waves.md)\n',
  'Physics/Light/Lens.md': 'lens\n',
  'Physics/Waves.md': 'waves\n',
  'Work/Beta.md': 'another beta\n',
};

const file = (rel: string) => path.join(vault, rel);
const disk = (rel: string) => fs.readFile(file(rel), 'utf8').catch(() => null);
const row = (name: string) => page.locator('.sidebar .row', { hasText: new RegExp(`^[▸▾]?${name}$`) });
const tab = (name: string) => page.locator('.dv-tab', { hasText: name });
const label = () => page.locator('.drag-label');
const selected = () => page.locator('[role=treeitem][aria-selected=true] > .row .name');
const toggle = (name: string) => row(name).click({ modifiers: ['Control'] });

async function dragOver(name: string) {
  const box = (await row(name).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
  // The first move onto something only enters it. A real pointer keeps reporting where it is.
  await page.mouse.move(box.x + 61, box.y + box.height / 2);
}
async function grab(name: string) {
  await row(name).hover();
  await page.mouse.down();
}

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-files-')));
  vault = path.join(base, 'My notes');
  for (const [rel, text] of Object.entries(NOTES)) {
    await fs.mkdir(path.dirname(file(rel)), { recursive: true });
    await fs.writeFile(file(rel), text);
  }
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: vault }));
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('page error:', error));
  await expect(row('Home')).toBeVisible();
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('dragging shows what moves and where to', async () => {
  await expect(label()).toHaveCount(0);
  await grab('Alpha');
  await dragOver('Beta');
  await expect(label()).toBeVisible();
  // It is in the top folder already, so there is nowhere to go yet.
  await expect(label()).toHaveText('Alpha');
  await dragOver('Physics');
  await expect(label()).toHaveText('AlphaMove to Physics');
  await expect(row('Physics')).toHaveClass(/drop/);
  const [at, over] = [(await label().boundingBox())!, (await row('Physics').boundingBox())!];
  expect(Math.abs(at.y - over.y)).toBeLessThan(40);

  // Outside the list a drop does nothing, and the label says so.
  await page.mouse.move(700, 300, { steps: 4 });
  await page.mouse.move(701, 300);
  await expect(label()).toHaveText('Alpha');
  await expect(row('Physics')).not.toHaveClass(/drop/);
  await page.mouse.up();
  await expect(label()).toHaveCount(0);
  expect(await disk('Alpha.md')).toBe(NOTES['Alpha.md']);
});

test('notes selected with Ctrl move together, and stay open', async () => {
  await row('Alpha').click();
  await expect(tab('Alpha')).toBeVisible();
  await toggle('Beta');
  await toggle('Gamma');
  await toggle('Home');
  await toggle('Home');
  await expect(selected()).toHaveText(['Alpha', 'Beta', 'Gamma']);
  await expect(page.locator('.dv-tab')).toHaveCount(1);

  await grab('Beta');
  await dragOver('Physics');
  await expect(label()).toHaveText('AlphaBetaGammaMove to Physics');
  await page.screenshot({ path: '/tmp/drag.png' });
  await page.mouse.up();

  await expect.poll(() => disk('Physics/Gamma.md')).toBe('gamma\n');
  // Both ends of these links moved together, so they are still right as they are.
  expect(await disk('Physics/Alpha.md')).toBe(NOTES['Alpha.md']);
  expect(await disk('Physics/Beta.md')).toBe('beta\n');
  expect(await disk('Alpha.md')).toBeNull();
  await expect(selected()).toHaveCount(0);

  // The open note is still attached to its file.
  await page.locator('.cm-content:visible').click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('Typed. ');
  await expect.poll(() => disk('Physics/Alpha.md')).toBe(`Typed. ${NOTES['Alpha.md']}`);
  await expect(page.locator('.banner, .toast')).toHaveCount(0);
});

test('links follow several notes that move from different folders', async () => {
  await fs.writeFile(file('Home.md'), '[w](Physics/Waves.md) [l](Physics/Light/Lens.md) [[Physics/Waves]]\n');
  await fs.writeFile(file('Physics/Waves.md'), 'See [l](Light/Lens.md) and [h](../Home.md).\n');
  await row('Physics').click();
  await row('Light').click();
  await toggle('Lens');
  await toggle('Waves');
  await expect(selected()).toHaveText(['Lens', 'Waves']);
  await row('Lens').dragTo(row('Work'));
  await expect.poll(() => disk('Home.md')).toBe('[w](Work/Waves.md) [l](Work/Lens.md) [[Work/Waves]]\n');
  await expect.poll(() => disk('Work/Waves.md')).toBe('See [l](Lens.md) and [h](../Home.md).\n');
  await expect(page.locator('.banner, .toast')).toHaveCount(0);
});

test('Shift selects a range, and a folder takes along what is in it', async () => {
  await row('Physics').click();
  await row('Waves').click({ modifiers: ['Shift'] });
  await expect(selected()).toHaveText(['Physics', 'Light', 'Waves']);
  await grab('Waves');
  await dragOver('Work');
  await expect(label()).toHaveText('PhysicsMove to Work');
  await page.mouse.up();
  await expect.poll(() => disk('Work/Physics/Waves.md')).toBe('waves\n');
  expect(await disk('Work/Physics/Light/Lens.md')).toBe('lens\n');

  await row('Alpha').click();
  await row('Home').click({ modifiers: ['Shift'] });
  await expect(selected()).toHaveText(['Alpha', 'Beta', 'Gamma', 'Home']);
  await grab('Alpha');
  await dragOver('Work');
  await expect(label()).toHaveText('AlphaBetaand 2 moreMove to Work');
  await page.mouse.up();
  // One name is taken there. The others still move, and nothing is overwritten.
  await expect(page.locator('.toast')).toContainText('"Beta.md" already exists there.');
  await expect.poll(() => disk('Work/Home.md')).toContain('[a](Alpha.md) [b](../Beta.md) [w](Physics/Waves.md)');
  expect(await disk('Beta.md')).toBe('beta\n');
  expect(await disk('Work/Beta.md')).toBe('another beta\n');
});

test('a click, Escape or dragging another note leaves the selection behind', async () => {
  await toggle('Alpha');
  await toggle('Beta');
  await page.keyboard.press('Escape');
  await expect(selected()).toHaveCount(0);
  await toggle('Alpha');
  await toggle('Beta');
  await row('Gamma').dragTo(row('Work'));
  await expect.poll(() => disk('Work/Gamma.md')).toBe('gamma\n');
  expect(await disk('Alpha.md')).not.toBeNull();
  await expect(selected()).toHaveCount(0);
  await toggle('Alpha');
  await toggle('Beta');
  await row('Home').click();
  await expect(selected()).toHaveCount(0);
  await expect(tab('Home')).toBeVisible();
});

test('several notes go to the trash together, after asking', async () => {
  // The trash is not available on a test machine, so stand in for it.
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (full) => (await process.getBuiltinModule('fs/promises')).rm(full, { recursive: true });
  });
  await toggle('Alpha');
  await toggle('Gamma');
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.keyboard.press('Delete');
  await expect(selected()).toHaveText(['Alpha', 'Gamma']);
  let question = '';
  page.once('dialog', (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await row('Gamma').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move 2 items to trash' }).click();
  await expect(row('Gamma')).toHaveCount(0);
  expect(question).toContain('Alpha.md\nGamma.md');
  expect(await disk('Alpha.md')).toBeNull();
  expect(await disk('Beta.md')).toBe('beta\n');
});
