import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Vault } from '../src/main/vault';

let base: string;
let root: string;
let vault: Vault;
const disk = (rel: string) => fs.readFile(path.join(root, rel), 'utf8');

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(tmpdir(), 'notes-'));
  root = path.join(base, 'vault');
  await fs.mkdir(path.join(root, 'Physics'), { recursive: true });
  await fs.writeFile(path.join(root, 'Physics/Waves.md'), '# Waves\nA wave equation\n');
  await fs.writeFile(path.join(base, 'secret.md'), 'secret');
  vault = await Vault.open(root);
});
afterEach(() => fs.rm(base, { recursive: true, force: true }));

describe('staying inside the folder', () => {
  it.each(['../secret.md', 'Physics/../../secret.md', '/etc/passwd', '.obsidian/app.json', 'a\0.md', '..\\secret.md'])(
    'refuses %j',
    async (rel) => {
      await expect(vault.read(rel)).rejects.toThrow('outside');
      await expect(vault.move('Physics/Waves.md', rel)).rejects.toThrow();
    },
  );

  it('refuses links that lead outside, for existing and new files', async () => {
    await fs.symlink(base, path.join(root, 'link'));
    await expect(vault.read('link/secret.md')).rejects.toThrow('outside');
    await expect(vault.write('link/new.md', 'x', null)).rejects.toThrow('outside');
  });
});

describe('saving', () => {
  it('saves and leaves no temporary file behind', async () => {
    const { hash } = await vault.read('Physics/Waves.md');
    expect(await vault.write('Physics/Waves.md', 'new', hash)).toMatchObject({ ok: true });
    expect(await disk('Physics/Waves.md')).toBe('new');
    expect(await fs.readdir(path.join(root, 'Physics'))).toEqual(['Waves.md']);
  });

  it('does not overwrite a change made by another program', async () => {
    const { hash } = await vault.read('Physics/Waves.md');
    await fs.writeFile(path.join(root, 'Physics/Waves.md'), 'theirs');
    expect(await vault.write('Physics/Waves.md', 'mine', hash)).toEqual({ ok: false, reason: 'changed' });
    expect(await disk('Physics/Waves.md')).toBe('theirs');
    expect(await vault.write('Physics/Waves.md', 'mine', null)).toMatchObject({ ok: true });
  });

  it('does not bring back a deleted note by itself', async () => {
    const { hash } = await vault.read('Physics/Waves.md');
    await fs.rm(path.join(root, 'Physics/Waves.md'));
    expect(await vault.write('Physics/Waves.md', 'mine', hash)).toEqual({ ok: false, reason: 'deleted' });
  });

  it('keeps Windows line endings, the byte order mark and file permissions', async () => {
    const file = path.join(root, 'win.md');
    await fs.writeFile(file, '\uFEFFa\r\nb\r\n', { mode: 0o600 });
    const { text, hash } = await vault.read('win.md');
    expect(text).toBe('a\nb\n');
    await vault.write('win.md', 'a\nb\nc\n', hash);
    expect(await disk('win.md')).toBe('\uFEFFa\r\nb\r\nc\r\n');
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });

  it('refuses to open text it would damage', async () => {
    await fs.writeFile(path.join(root, 'latin.md'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    await expect(vault.read('latin.md')).rejects.toThrow('UTF-8');
  });
});

describe('files and folders', () => {
  it('lists folders first and hides other programs’ files', async () => {
    await fs.mkdir(path.join(root, '.obsidian'));
    await fs.writeFile(path.join(root, 'A.md'), '');
    await fs.writeFile(path.join(root, 'script.sh'), '');
    expect((await vault.tree()).map((n) => n.name)).toEqual(['Physics', 'A.md']);
  });

  it('picks a free name for new notes and images', async () => {
    expect(await vault.createNote('Physics', 'Waves')).toBe('Physics/Waves 1.md');
    expect(await vault.saveImage('a.png', new Uint8Array([1]))).toBe('attachments/a.png');
    expect(await vault.saveImage('a.png', new Uint8Array([2]))).toBe('attachments/a 1.png');
  });

  it('never moves one note over another, or a folder into itself', async () => {
    await vault.createNote('', 'Waves');
    await expect(vault.move('Waves.md', 'Physics/Waves.md')).rejects.toThrow('already exists');
    await expect(vault.move('Physics', 'Physics/Inner')).rejects.toThrow('into itself');
    await vault.move('Physics', 'Science');
    expect(await disk('Science/Waves.md')).toContain('# Waves');
  });
});

describe('search and words', () => {
  it('finds names first, then text with line numbers', async () => {
    await fs.writeFile(path.join(root, 'A.md'), 'one\nsome WAVES here');
    expect(await vault.search('waves')).toEqual([
      { path: 'Physics/Waves.md', lines: [{ line: 1, text: '# Waves' }] },
      { path: 'A.md', lines: [{ line: 2, text: 'some WAVES here' }] },
    ]);
  });

  it('lists a few lines per note and counts the rest', async () => {
    await fs.writeFile(path.join(root, 'Many.md'), 'match\n'.repeat(8));
    const [hit] = await vault.search('match');
    expect(hit.lines.map(({ line }) => line)).toEqual([1, 2, 3, 4, 5]);
    expect(hit.more).toBe(3);
  });

  it('sees edits, and collects longer words but not LaTeX commands', async () => {
    await vault.words();
    await vault.write('Physics/Waves.md', 'Schrödinger Schrödinger \\alpha \\mathbb cat equation', null);
    expect(await vault.words()).toEqual(['Schrödinger', 'equation']);
  });
});

it('collects tags, finds them by name, and lists the calendar', async () => {
  await vault.createFolder('', 'Calendar');
  await fs.writeFile(path.join(root, 'Calendar/A.md'), '\uFEFF---\r\ndate: 2026-12-29\r\ntags: [Work]\r\n---\r\n');
  await fs.writeFile(path.join(root, 'Physics/Waves.md'), 'at #work/lab\nthe #workshop\n#work');
  expect(await vault.tags()).toEqual(['Work', 'work/lab', 'workshop']);
  expect(await vault.search('tag:#work')).toEqual([
    { path: 'Calendar/A.md', lines: [{ line: 3, text: 'tags: [Work]' }] },
    { path: 'Physics/Waves.md', lines: [{ line: 1, text: 'at #work/lab' }, { line: 3, text: '#work' }] },
  ]);
  expect(await vault.calendarNotes()).toEqual([{ path: 'Calendar/A.md', text: '---\ndate: 2026-12-29\ntags: [Work]\n---\n' }]);
});
