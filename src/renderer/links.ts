import { parser } from '@lezer/markdown';
import { type Link, type LinkHost, type NoteLink, parseLink } from '../editor/links';
import { markdownExtensions } from '../editor/markdown';
import type { TreeNode } from '../shared/api';
import type { NoteDocument } from './documents';
import { folderOf } from './workspace';

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const key = (path: string) => path.normalize('NFC').toLowerCase();

/** Works out `.` and `..`. Null if the path leads outside the notes folder. */
function normalise(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export const imageUrl = (path: string) => `app://files/${path.split('/').map(encodeURIComponent).join('/')}`;

/** Finds the file a link leads to. */
export class LinkIndex {
  private byPath = new Map<string, string[]>();
  private byName = new Map<string, string[]>();

  constructor(readonly paths: readonly string[]) {
    const add = (map: Map<string, string[]>, at: string, path: string) => {
      const list = map.get(at);
      if (list) list.push(path);
      else map.set(at, [path]);
    };
    for (const path of paths) {
      add(this.byPath, key(path), path);
      add(this.byName, key(nameOf(path)), path);
    }
  }

  static fromTree(tree: TreeNode[]): LinkIndex {
    const paths: string[] = [];
    const visit = (nodes: TreeNode[]) => {
      for (const node of nodes) node.children ? visit(node.children) : paths.push(node.path);
    };
    visit(tree);
    return new LinkIndex(paths);
  }

  map(change: (path: string) => string): LinkIndex {
    return new LinkIndex(this.paths.map(change));
  }

  private at(path: string | null): string | null {
    const found = path ? this.byPath.get(key(path)) : undefined;
    return found ? (found.find((one) => one === path) ?? found[0]) : null;
  }

  /** The file whose path ends in `target`: beside the note if possible, else the least deeply nested. */
  private endingIn(target: string, folder: string): string | null {
    const end = '/' + key(target);
    const found = (this.byName.get(key(nameOf(target))) ?? []).filter((path) => ('/' + key(path)).endsWith(end));
    const depth = (path: string) => (folderOf(path) === folder ? 0 : path.split('/').length);
    return found.sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1))[0] ?? null;
  }

  /** `from` is the note that contains the link. */
  resolve({ style, target }: Pick<NoteLink, 'style' | 'target'>, from: string): string | null {
    if (!target) return from;
    const folder = folderOf(from);
    // The .md may be left out. A name such as "v1.2" looks as if it has an ending, so try both.
    for (const name of /\.md$/i.test(target) ? [target] : [`${target}.md`, target]) {
      const relative = this.at(normalise(`${folder}/${name}`));
      if (/^\.\.?\//.test(name)) {
        if (relative) return relative;
        continue;
      }
      const found = (style === 'path' && !name.startsWith('/') && relative) || this.at(normalise(name));
      if (found) return found;
      const ending = normalise(name);
      const nearby = ending && this.endingIn(ending, folder);
      if (nearby) return nearby;
    }
    return null;
  }

  /** The shortest [[link]] text that leads to `path`, or null if its name cannot be written in a link. */
  wikiTarget(path: string, from: string, { full = false, ending = false } = {}): string | null {
    const short = (name: string) => (ending ? name : name.replace(/\.md$/i, ''));
    const options = [...(full ? [] : [short(nameOf(path))]), short(path), path];
    return options.find((target) => !/[[\]|#^\n]/.test(target) && this.resolve({ style: 'wiki', target }, from) === path) ?? null;
  }
}

/** Where to create the note that a link asks for, or null if the link is not to a note. */
export function newNotePath({ style, target }: NoteLink, from: string): string | null {
  if (/\.(png|jpe?g|gif|webp|svg|avif|bmp|pdf|csv|txt|docx?|xlsx?|pptx?|zip|mp[34]|canvas)$/i.test(target)) return null;
  // A bare name goes beside the note. A [[path]] starts from the notes folder.
  const beside = !target.startsWith('/') && (style === 'path' || !target.includes('/') || /^\.\.?\//.test(target));
  const path = normalise(beside ? `${folderOf(from)}/${target}` : target);
  return path && path.replace(/\.md$/i, '') + '.md';
}

/** The way from one note to a file, as written in [text](address). */
function relativeAddress(path: string, from: string): string {
  const there = path.split('/');
  const here = from.split('/').slice(0, -1);
  while (here.length && there.length > 1 && here[0] === there[0]) {
    here.shift();
    there.shift();
  }
  const encode = (part: string) => part.replace(/[\s%#?<>()[\]\\|*_`$:"]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
  return [...here.map(() => '..'), ...there.map(encode)].join('/');
}

export interface Move {
  /** All files before and after it. */
  before: LinkIndex;
  after: LinkIndex;
  moved(path: string): string;
  /** The note being checked, which may itself have moved. */
  oldPath: string;
  newPath: string;
}

const markdownParser = parser.configure(markdownExtensions);

/** The edits that keep every link in a note leading to the same file after a move. */
export function linkChanges(text: string, move: Move): { from: number; to: number; insert: string }[] {
  const changes: { from: number; to: number; insert: string }[] = [];
  const goal = (link: Link): string | null => {
    if (link.style === 'web' || !link.target) return null;
    const old = move.before.resolve(link, move.oldPath);
    if (!old) return null;
    const now = move.moved(old);
    return move.after.resolve(link, move.newPath) === now ? null : now;
  };

  markdownParser.parse(text).iterate({
    enter(node) {
      if (node.name === 'WikiLink' || node.name === 'WikiEmbed') {
        const source = text.slice(node.from, node.to);
        const link = parseLink(source);
        const path = goal(link);
        if (!path || link.style === 'web') return;
        const target = move.after.wikiTarget(path, move.newPath, {
          full: link.target.includes('/'),
          ending: /\.md$/i.test(link.target),
        });
        if (!target) return;
        // Only the name changes. The heading and the shown text stay as they are.
        const from = node.from + source.indexOf(link.target, source.indexOf('[[') + 2);
        changes.push({ from, to: from + link.target.length, insert: target });
      } else if (node.name === 'URL' && /^(Link|Image|LinkReference)$/.test(node.node.parent?.name ?? '')) {
        const source = text.slice(node.from, node.to);
        const path = goal(parseLink(source));
        if (!path) return;
        const heading = /#[^>]*/.exec(source)?.[0] ?? '';
        const ending = /\.md[>#]|\.md$/i.test(source) || !/\.md$/i.test(path);
        let address = relativeAddress(path, move.newPath);
        if (!ending) address = address.replace(/\.md$/i, '');
        changes.push({ from: node.from, to: node.to, insert: address + (source.startsWith('<') ? heading.replaceAll(' ', '%20') : heading) });
      }
    },
  });
  return changes;
}

interface LinkActions {
  index(): LinkIndex;
  open(link: Link, from: string, beside: boolean): void;
  openTag(tag: string): void;
  /** Returns the path it was saved at, which the index must know by then. */
  saveImage(name: string, bytes: Uint8Array): Promise<string>;
  failed(error: unknown): void;
}

/** A pasted picture is always called image.png, so name it after the time instead. */
function imageName(file: File): string {
  if (file.name && !/^image\.\w+$/i.test(file.name)) return file.name;
  const now = new Date();
  const time = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace(/\D/g, '');
  const ending = file.type.replace(/^image\//, '').replace(/\+.*$/, '').replace('jpeg', 'jpg');
  return `Pasted image ${time}.${ending}`;
}

/** Answers the editor's questions about other files. The path is read each time, as a note can move. */
export const linkHostFor =
  (actions: LinkActions) =>
  (doc: NoteDocument): LinkHost => ({
    exists: (link) => actions.index().resolve(link, doc.path) !== null,
    imageUrl(link) {
      const path = actions.index().resolve(link, doc.path);
      return path && imageUrl(path);
    },
    targets: () =>
      actions.index().paths.flatMap((path) => {
        const target = path === doc.path ? null : actions.index().wikiTarget(path, doc.path);
        const image = !/\.(md|pdf)$/i.test(path);
        return target ? [{ target, name: nameOf(path).replace(/\.md$/i, ''), folder: folderOf(path), image }] : [];
      }),
    open: (link, beside) => actions.open(link, doc.path, beside),
    openTag: actions.openTag,
    async saveImage(file) {
      const path = await actions.saveImage(imageName(file), new Uint8Array(await file.arrayBuffer()));
      return `![[${actions.index().wikiTarget(path, doc.path) ?? path}]]`;
    },
    failed: actions.failed,
  });
