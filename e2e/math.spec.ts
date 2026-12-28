import { _electron, type ElectronApplication, expect, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let base: string;
let app: ElectronApplication;
let page: Page;

const editor = () => page.locator('.cm-content:visible');
const line = (text: string) => page.locator('.cm-line', { hasText: text });
const inline = () => page.locator('.cm-math:not(.cm-math-block)');
const block = () => page.locator('.cm-math-block');
const result = () => page.locator('.cm-math-result');
const disk = () => fs.readFile(path.join(base, 'notes/Note.md'), 'utf8');

async function open(text: string) {
  await fs.writeFile(path.join(base, 'notes/Note.md'), text);
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`] });
  page = await app.firstWindow();
  await page.locator('.sidebar .row', { hasText: 'Note' }).click();
  await expect(editor()).toBeVisible();
}

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-math-')));
  await fs.mkdir(path.join(base, 'notes'));
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: path.join(base, 'notes') }));
});
test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('equations are drawn, while prices and code stay text', async () => {
  await open(
    [
      '# Heat $Q$',
      'Euler wrote $e^{i\\pi} + 1 = 0$ and the sum $$\\sum_{i=1}^n i$$ in a sentence.',
      'Lunch is $5 and $10, and `$x$` is code.',
      '',
      '$$',
      '\\int_0^\\infty e^{-x^2} \\, dx = \\frac{\\sqrt{\\pi}}{2}',
      '$$',
      '',
      '> A quote',
      '> $$',
      '> \\begin{pmatrix} a & b \\\\',
      '> c & d \\end{pmatrix}',
      '> $$',
      '',
      '- item',
      '',
      '  $$',
      '  y = mx + b',
      '  $$',
      '',
      '- $$z^2$$',
      '',
      'A mistake: $\\frac{a}{$ here.',
      '',
      '$$',
      '\\nosuch',
      '$$',
      '',
      'The end.',
    ].join('\n'),
  );
  await line('The end.').click();
  await expect(inline()).toHaveCount(3);
  await expect(block()).toHaveCount(4);
  await expect(line('Lunch')).toHaveText('Lunch is $5 and $10, and $x$ is code.');
  // The > of the later lines is not part of the matrix.
  await expect(block().nth(1).locator('annotation')).not.toContainText('>');
  // A mistake shows its source and what is wrong, and the rest still renders.
  await expect(line('A mistake')).toContainText('$\\frac{a}{$');
  await expect(page.locator('.cm-math-note')).toHaveText("Unexpected end of input in a macro argument, expected '}'");
  await expect(line('\\nosuch')).toBeVisible();
  await expect(result()).toHaveText('Undefined control sequence: \\nosuch');
  // The fonts come with the app.
  expect(await page.evaluate(() => document.fonts.ready.then((f) => [...f].some((x) => x.family === 'KaTeX_Main' && x.status === 'loaded')))).toBe(true);
  await page.screenshot({ path: '/tmp/math.png' });
});

test('typing an equation draws it once the cursor leaves', async () => {
  await open('');
  await editor().click();
  await page.keyboard.type('Area $\\pi r^2$');
  await expect(inline()).toHaveCount(0);
  await page.keyboard.type(' done');
  await expect(inline()).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('$$\na^2 + b^2\n$$');
  // While writing a block, the source and the equation are both there.
  await expect(block()).toHaveCount(0);
  await expect(result().locator('.katex')).toBeVisible();
  await page.keyboard.type('\n\nafter');
  await expect(block()).toHaveCount(1);
  await expect(result()).toHaveCount(0);
  await expect.poll(disk).toBe('Area $\\pi r^2$ done\n$$\na^2 + b^2\n$$\n\nafter');
});

test('clicking an equation puts the cursor inside it', async () => {
  await open('Take $abc$ here.\n\n$$\nx + y\n$$\n\nThe end.\n');
  await line('The end.').click();
  const box = (await inline().boundingBox())!;
  await inline().click({ position: { x: box.width - 2, y: box.height / 2 } });
  await expect(inline()).toHaveCount(0);
  await page.keyboard.type('d');
  await expect.poll(disk).toContain('$abcd$');

  const wide = (await block().boundingBox())!;
  await block().click({ position: { x: wide.width / 2 + 40, y: wide.height / 2 } });
  await expect(block()).toHaveCount(0);
  await page.keyboard.type(' + z');
  await expect.poll(disk).toContain('$$\nx + y + z\n$$');
});

test('arrow keys go through a block line by line, in both directions', async () => {
  await open('above\n$$\nxy\n$$\nbelow\n\n$$q$$\n\nlast');
  await line('above').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await expect(block()).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('1');
  await expect.poll(disk).toContain('$$\n1xy\n$$');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('2');
  await expect.poll(disk).toMatch(/\n(b2elow|2below)\n/);
  await expect(block()).toHaveCount(2);

  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.type('3');
  await expect.poll(disk).toContain('$$\n31xy\n$$');

  // Left and right also enter it.
  await line('last').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(line('$$q$$')).toBeVisible();
});
