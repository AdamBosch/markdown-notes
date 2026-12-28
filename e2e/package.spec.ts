import { _electron, expect, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

// `npm run test:package` builds the package and sets this.
const executablePath = process.env.PACKAGED_APP;

test('the packaged app opens a notes folder, saves, and remembers the folder', async () => {
  test.skip(!executablePath, 'Needs a built package');
  const base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-package-')));
  const vault = path.join(base, 'My notes');
  const note = path.join(vault, 'Waves.md');
  await fs.mkdir(vault);
  await fs.writeFile(note, 'Energy $E=mc^2$\n\nThe end.\n');
  const start = async () => {
    const app = await _electron.launch({
      executablePath: path.resolve(executablePath!),
      args: ['--no-sandbox', `--user-data-dir=${base}/settings`],
    });
    return { app, page: await app.firstWindow() };
  };

  try {
    let { app, page } = await start();
    expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, vault);
    await page.getByRole('button', { name: /folder/i }).click();
    await page.locator('.sidebar .row', { hasText: 'Waves' }).click();
    await expect(page.locator('.katex').first()).toBeVisible();
    await page.locator('.cm-line', { hasText: 'The end.' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Saved.');
    await expect.poll(() => fs.readFile(note, 'utf8')).toContain('The end. Saved.');
    await app.close();

    ({ app, page } = await start());
    await expect(page.locator('.sidebar .row', { hasText: 'Waves' })).toBeVisible();
    await app.close();
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
