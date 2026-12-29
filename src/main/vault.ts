import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isInCalendar } from '../shared/calendar';
import { type FoundTag, searchedTag, tagMatches, tagsIn } from '../shared/tags';
import { MAX_SEARCH_FILES, type NoteContent, type SearchHit, type TreeNode, type WriteResult } from '../shared/api';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const NOTE = /\.md$/i;
/** Characters that break links between notes, or that other systems refuse in file names. */
const BAD_NAME = /[\\/:*?"<>|#^[\]\u0000-\u001f]/;
const MAX_LINES_PER_FILE = 5;

/** Note text as the interface sees it. */
const clean = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

export function kindOf(name: string): TreeNode['kind'] | null {
  if (NOTE.test(name)) return 'note';
  if (IMAGE.test(name)) return 'image';
  if (/\.pdf$/i.test(name)) return 'pdf';
  return null;
}

const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('This file is not UTF-8 text, so it was left untouched.');
  }
}

function checkName(name: string): string {
  const clean = name.trim();
  if (!clean) throw new Error('The name is empty.');
  if (clean.startsWith('.')) throw new Error('Names cannot start with a dot.');
  if (BAD_NAME.test(clean)) throw new Error('Names cannot contain \\ / : * ? " < > | # ^ [ or ].');
  return clean;
}

/** All file access for one notes folder. Every path is checked to be inside it. */
export class Vault {
  private cache = new Map<string, { mtimeMs: number; size: number; text: string; tags?: FoundTag[] }>();

  private constructor(readonly root: string) {}

  static async open(folder: string): Promise<Vault> {
    const root = await fs.realpath(folder);
    if (!(await fs.stat(root)).isDirectory()) throw new Error('That is not a folder.');
    return new Vault(root);
  }

  /** Turns a relative path into a real one, refusing anything that leads outside the folder. */
  async resolve(rel: string): Promise<string> {
    const parts = rel.split('/').filter(Boolean);
    if (path.isAbsolute(rel) || rel.includes('\0') || parts.some((p) => p.startsWith('.') || p.includes('\\'))) {
      throw new Error('That path is outside the notes folder.');
    }
    const full = path.join(this.root, ...parts);
    // Follow links in the part of the path that exists, so a link cannot lead outside.
    let existing = full;
    for (;;) {
      try {
        const real = await fs.realpath(existing);
        if (real !== this.root && !real.startsWith(this.root + path.sep)) {
          throw new Error('That path is outside the notes folder.');
        }
        return path.join(real, path.relative(existing, full));
      } catch (error) {
        if (!isMissing(error) || existing === this.root) throw error;
        existing = path.dirname(existing);
      }
    }
  }

  async tree(rel = ''): Promise<TreeNode[]> {
    const entries = await fs.readdir(path.join(this.root, rel), { withFileTypes: true });
    const nodes: TreeNode[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // A folder can vanish, or be unreadable, while the tree is being read.
        const children = await this.tree(child).catch(() => []);
        nodes.push({ name: entry.name, path: child, kind: 'folder', children });
      } else if (entry.isFile()) {
        const kind = kindOf(entry.name);
        if (kind) nodes.push({ name: entry.name, path: child, kind });
      }
    }
    return nodes.sort(
      (a, b) =>
        Number(b.kind === 'folder') - Number(a.kind === 'folder') ||
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
  }

  async read(rel: string): Promise<NoteContent> {
    const bytes = await fs.readFile(await this.resolve(rel));
    // The editor works with \n and no byte order mark. `write` puts both back.
    const text = decode(bytes).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    return { text, hash: hashOf(bytes) };
  }

  async write(rel: string, text: string, baseHash: string | null): Promise<WriteResult> {
    if (!NOTE.test(rel)) throw new Error('Only markdown notes can be edited.');
    const file = await this.resolve(rel);
    let old: Buffer | null = null;
    try {
      old = await fs.readFile(file);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }

    let output = text;
    if (old) {
      const before = old.toString('utf8');
      const crlf = before.match(/\r\n/g)?.length ?? 0;
      const newlines = before.match(/\n/g)?.length ?? 0;
      if (crlf > newlines / 2) output = output.replace(/\n/g, '\r\n');
      if (before.startsWith('\uFEFF')) output = '\uFEFF' + output;
    }
    const bytes = Buffer.from(output, 'utf8');
    const hash = hashOf(bytes);
    if (old && hashOf(old) === hash) return { ok: true, hash };
    if (baseHash !== null) {
      if (!old) return { ok: false, reason: 'deleted' };
      if (hashOf(old) !== baseHash) return { ok: false, reason: 'changed' };
    }

    await fs.mkdir(path.dirname(file), { recursive: true });
    const mode = old ? (await fs.stat(file)).mode & 0o777 : 0o644;
    const temp = path.join(path.dirname(file), `.${path.basename(file).slice(0, 100)}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      const handle = await fs.open(temp, 'wx', mode);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(temp, file);
    } catch (error) {
      await fs.rm(temp, { force: true });
      throw error;
    }
    return { ok: true, hash };
  }

  /** Finds a name that is free, by adding a number when needed. */
  private async free(folder: string, stem: string, ext: string): Promise<string> {
    for (let n = 0; ; n++) {
      const rel = [folder, `${stem}${n ? ` ${n}` : ''}${ext}`].filter(Boolean).join('/');
      if (!(await this.exists(rel))) return rel;
    }
  }

  private async exists(rel: string): Promise<boolean> {
    return fs.lstat(await this.resolve(rel)).then(
      () => true,
      (error) => {
        if (isMissing(error)) return false;
        throw error;
      },
    );
  }

  async createNote(folder: string, name: string): Promise<string> {
    const rel = await this.free(folder, checkName(name.replace(NOTE, '')), '.md');
    const file = await this.resolve(rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '', { flag: 'wx' });
    return rel;
  }

  async createFolder(folder: string, name: string): Promise<string> {
    const rel = await this.free(folder, checkName(name), '');
    await fs.mkdir(await this.resolve(rel));
    return rel;
  }

  async move(from: string, to: string): Promise<void> {
    if (from === to) return;
    if (!from || !to) throw new Error('The notes folder itself cannot be moved.');
    checkName(path.posix.basename(to));
    if (to.startsWith(from + '/')) throw new Error('A folder cannot be moved into itself.');
    const source = await this.resolve(from);
    const target = await this.resolve(to);
    if (await this.exists(to)) {
      // Changing only the case of a name looks like a clash on some systems.
      const [a, b] = await Promise.all([fs.lstat(source), fs.lstat(target)]);
      if (a.ino !== b.ino || from.toLowerCase() !== to.toLowerCase()) {
        throw new Error(`"${path.posix.basename(to)}" already exists there.`);
      }
    }
    await fs.rename(source, target);
  }

  async saveImage(name: string, bytes: Uint8Array): Promise<string> {
    if (!IMAGE.test(name)) throw new Error('That is not an image type the app can show.');
    const ext = path.extname(name);
    const stem = checkName(path.basename(name, ext).replace(new RegExp(BAD_NAME, 'g'), '-').replace(/^\.+/, '') || 'image');
    const rel = await this.free('attachments', stem, ext);
    const file = await this.resolve(rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes, { flag: 'wx' });
    return rel;
  }

  /** The text of every note that `wanted` accepts, re-reading only files that changed since last time. */
  private async texts(wanted: (path: string) => boolean = () => true): Promise<Map<string, string>> {
    const seen = new Map<string, string>();
    const visit = async (nodes: TreeNode[]) => {
      for (const node of nodes) {
        if (node.children) await visit(node.children);
        if (node.kind !== 'note' || !wanted(node.path)) continue;
        try {
          const file = path.join(this.root, node.path);
          const { mtimeMs, size } = await fs.stat(file);
          let entry = this.cache.get(node.path);
          if (!entry || entry.mtimeMs !== mtimeMs || entry.size !== size) {
            entry = { mtimeMs, size, text: await fs.readFile(file, 'utf8') };
            this.cache.set(node.path, entry);
          }
          seen.set(node.path, entry.text);
        } catch {
          // Removed or unreadable since the tree was listed.
        }
      }
    };
    await visit(await this.tree());
    for (const key of this.cache.keys()) if (wanted(key) && !seen.has(key)) this.cache.delete(key);
    return seen;
  }

  /** Every note that may contain links to other files. */
  async linkingNotes(): Promise<{ path: string; text: string }[]> {
    return [...(await this.texts())]
      .filter(([, text]) => /\[\[|\]\(|\]:/.test(text))
      .map(([path, text]) => ({ path, text: clean(text) }));
  }

  async calendarNotes(): Promise<{ path: string; text: string }[]> {
    return [...(await this.texts(isInCalendar))].map(([path, text]) => ({ path, text: clean(text) }));
  }

  /** The tags in a note that `texts` has just read. */
  private tagsOf(rel: string): FoundTag[] {
    const entry = this.cache.get(rel);
    return entry ? (entry.tags ??= tagsIn(clean(entry.text))) : [];
  }

  /** Every tag without its #, most used first. */
  async tags(): Promise<string[]> {
    const counts = new Map<string, { name: string; count: number }>();
    for (const rel of (await this.texts()).keys()) {
      for (const { name } of this.tagsOf(rel)) {
        const known = counts.get(name.toLowerCase());
        if (known) known.count++;
        else counts.set(name.toLowerCase(), { name, count: 1 });
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map(({ name }) => name);
  }

  private async searchTag(wanted: string): Promise<SearchHit[]> {
    const hits: SearchHit[] = [];
    for (const [rel, text] of await this.texts()) {
      const found = new Set(this.tagsOf(rel).filter(({ name }) => tagMatches(name, wanted)).map(({ line }) => line));
      if (!found.size) continue;
      const all = clean(text).split('\n');
      const lines = [...found].slice(0, MAX_LINES_PER_FILE).map((line) => ({ line, text: all[line - 1].trim().slice(0, 160) }));
      hits.push(found.size > lines.length ? { path: rel, lines, more: found.size - lines.length } : { path: rel, lines });
    }
    return hits.slice(0, MAX_SEARCH_FILES);
  }

  async search(query: string): Promise<SearchHit[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const tag = searchedTag(query);
    if (tag) return this.searchTag(tag);
    const named: SearchHit[] = [];
    const others: SearchHit[] = [];
    for (const [rel, text] of await this.texts()) {
      const lines: SearchHit['lines'] = [];
      let more = 0;
      if (text.toLowerCase().includes(needle)) {
        const all = text.split(/\r\n?|\n/);
        for (let i = 0; i < all.length; i++) {
          const at = all[i].toLowerCase().indexOf(needle);
          if (at < 0) continue;
          if (lines.length === MAX_LINES_PER_FILE) {
            more++;
            continue;
          }
          const start = Math.max(0, at - 40);
          lines.push({ line: i + 1, text: (start ? '…' : '') + all[i].slice(start, start + 160).trim() });
        }
      }
      const hit: SearchHit = more ? { path: rel, lines, more } : { path: rel, lines };
      if (path.posix.basename(rel).replace(NOTE, '').toLowerCase().includes(needle)) named.push(hit);
      else if (lines.length) others.push(hit);
    }
    return [...named, ...others].slice(0, MAX_SEARCH_FILES);
  }

  /** Words of five letters or more, most used first. */
  async words(): Promise<string[]> {
    const counts = new Map<string, number>();
    for (const text of (await this.texts()).values()) {
      for (const [word] of text.matchAll(/(?<![\\\p{L}\p{N}])\p{L}{5,40}(?![\p{L}\p{N}])/gu)) {
        counts.set(word, (counts.get(word) ?? 0) + 1);
      }
    }
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 20_000).map(([word]) => word);
  }
}
