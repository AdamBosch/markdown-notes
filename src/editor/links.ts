import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, type EditorState, type Extension, Facet, type StateCommand } from '@codemirror/state';
import { Decoration, EditorView, keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { parseWikiLink } from './markdown';
import { hide, inlineRule, type PreviewRule } from './preview';

export interface NoteLink {
  /** `wiki` is [[name]], found by name anywhere. `path` is [text](path), which starts from the note's folder. */
  style: 'wiki' | 'path';
  /** Empty for a link to a heading in the same note. */
  target: string;
  heading: string;
}
export type Link = NoteLink | { style: 'web'; url: string };

/** What the editor needs to know about the other files. The app fills this in for each note. */
export interface LinkHost {
  exists(link: NoteLink): boolean;
  /** Where to load a picture from, or null if it is not there. */
  imageUrl(link: NoteLink): string | null;
  open(link: Link, beside: boolean): void;
  /** Shows everything with this tag. */
  openTag(tag: string): void;
  /** Everything a [[link]] can lead to. `target` is what to write between the brackets. */
  targets(): { target: string; name: string; folder: string; image: boolean }[];
  /** Stores a pasted or dropped picture and returns the text that shows it. */
  saveImage(image: File): Promise<string>;
  failed(error: unknown): void;
}

export const linkHost = Facet.define<LinkHost, LinkHost | null>({ combine: (hosts) => hosts[0] ?? null });

/** Undoes the escapes that a path in [text](path) may contain. */
function decodePath(source: string): string {
  const path = source.replace(/^<|>$/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Reads a link from its source: `[[name]]`, or the address part of `[text](address)`. */
export function parseLink(source: string): Link {
  if (/^!?\[\[/.test(source)) {
    const { target, heading } = parseWikiLink(source);
    return { style: 'wiki', target, heading };
  }
  const address = source.replace(/^<|>$/g, '');
  if (/^([a-z][a-z\d+.-]+:|\/\/)/i.test(address)) return { style: 'web', url: address.replace(/^\/\//, 'https://') };
  // Split before decoding, because %23 is a # in the file name.
  const hash = address.indexOf('#');
  return {
    style: 'path',
    target: decodePath(hash < 0 ? address : address.slice(0, hash)),
    heading: hash < 0 ? '' : decodePath(address.slice(hash + 1)),
  };
}

/** The address that a bare web or email address in the text stands for. */
const bareAddress = (text: string) =>
  /^[a-z][a-z\d+.-]+:/i.test(text) ? text : text.includes('@') && !text.includes('/') ? `mailto:${text}` : `https://${text}`;

export interface LinkParts {
  /** What `parseLink` reads. */
  source: string;
  /** The part that stays visible. */
  from: number;
  to: number;
}

/** Splits a link node into its address and its visible text. Null if it is not a complete link. */
export function linkParts(node: SyntaxNode, state: EditorState): LinkParts | null {
  const text = state.sliceDoc(node.from, node.to);
  switch (node.name) {
    case 'WikiLink':
    case 'WikiEmbed': {
      const open = text.indexOf('[[') + 2;
      const bar = text.indexOf('|');
      const label = bar >= 0 && text.slice(bar + 1, -2).trim() ? bar + 1 : open;
      return { source: text, from: node.from + label, to: node.to - 2 };
    }
    case 'Link': {
      const url = node.getChild('URL');
      const [open, close] = node.getChildren('LinkMark');
      if (!url || !close || open.to >= close.from) return null;
      return { source: state.sliceDoc(url.from, url.to), from: open.to, to: close.from };
    }
    case 'Autolink':
      return { source: bareAddress(text.slice(1, -1)), from: node.from + 1, to: node.to - 1 };
    case 'URL':
      // Inside the others this is only their address.
      if (/^(Link|Image|Autolink|LinkReference)$/.test(node.parent?.name ?? '')) return null;
      return { source: bareAddress(text), from: node.from, to: node.to };
  }
  return null;
}

/** Attributes for anything that acts as a link. `shown` is false while its source is visible. */
export function linkAttributes(source: string, host: LinkHost | null, shown = true): { class: string; [name: string]: string } {
  const link = parseLink(source);
  const missing = link.style !== 'web' && host && !host.exists(link);
  return {
    class: ['cm-link', shown && 'cm-link-shown', missing && 'cm-link-missing'].filter(Boolean).join(' '),
    'data-link': source,
  };
}

const drawLinks: PreviewRule = {
  nodes: ['WikiLink', 'WikiEmbed', 'Link', 'Autolink', 'URL'],
  render(node, cx) {
    const parts = linkParts(node.node, cx.state);
    if (!parts || isImageEmbed(node.name, parts.source)) return;
    const shown = !cx.active(node.from, node.to);
    const { from, to } = shown ? parts : node;
    cx.add(Decoration.mark({ attributes: linkAttributes(parts.source, cx.state.facet(linkHost), shown) }).range(from, to));
    if (!shown) return;
    for (const [a, b] of [[node.from, parts.from], [parts.to, node.to]]) {
      // A link may continue on the next line, and only a block rule could hide a line break.
      if (a < b && !cx.state.sliceDoc(a, b).includes('\n')) cx.add(hide.range(a, b));
    }
  },
};

export function isImageEmbed(nodeName: string, source: string): boolean {
  return nodeName === 'WikiEmbed' && /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(parseWikiLink(source).target);
}

let pressedAt: { x: number; y: number; selection: EditorSelection } | null = null;

const clicks = EditorView.domEventHandlers({
  mousedown(event, view) {
    pressedAt = event.button === 0 ? { x: event.clientX, y: event.clientY, selection: view.state.selection } : null;
    return false;
  },
  click(event, view) {
    const element = (event.target as Element).closest?.<HTMLElement>('[data-link], [data-tag]');
    const start = pressedAt;
    pressedAt = null;
    if (!element || !start || event.shiftKey || event.altKey) return false;
    const beside = event.ctrlKey || event.metaKey;
    // While its source shows, a plain click only moves the cursor. The same goes for pictures.
    if (!beside && !element.classList.contains('cm-link-shown')) return false;
    // This was a drag to select text.
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return false;
    event.preventDefault();
    // Put the cursor back where it was, so the link is not left open for editing.
    if (start.selection.ranges.every((range) => range.to <= view.state.doc.length)) view.dispatch({ selection: start.selection });
    const host = view.state.facet(linkHost);
    const { link, tag } = element.dataset;
    if (tag) host?.openTag(tag);
    else host?.open(parseLink(link!), beside);
    return true;
  },
});

/** Opens the link or tag the cursor is in. */
const openAtCursor: StateCommand = ({ state }) => {
  for (const side of [-1, 1] as const) {
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(state.selection.main.head, side);
    for (; node; node = node.parent) {
      if (node.name === 'Hashtag') {
        state.facet(linkHost)?.openTag(state.sliceDoc(node.from + 1, node.to));
        return true;
      }
      const source = node.name === 'Image' ? node.getChild('URL') : null;
      const link = source ? state.sliceDoc(source.from, source.to) : linkParts(node, state)?.source;
      if (!link) continue;
      state.facet(linkHost)?.open(parseLink(link), false);
      return true;
    }
  }
  return false;
};

const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Scrolls to a heading, or to a line marked ^name, and puts the cursor there. */
export function revealHeading(view: EditorView, heading: string): void {
  const { state } = view;
  // [[note#Chapter#Section]] points to the section.
  const wanted = heading.split('#').pop()!.trim();
  let pos = -1;
  if (wanted.startsWith('^')) {
    for (let n = 1; n <= state.doc.lines && pos < 0; n++) {
      const line = state.doc.line(n);
      if (line.text.trimEnd().endsWith(` ${wanted}`) || line.text.trim() === wanted) pos = line.from;
    }
  } else {
    (ensureSyntaxTree(state, state.doc.length, 500) ?? syntaxTree(state)).iterate({
      enter(node) {
        if (pos >= 0) return false;
        if (/^(ATX|Setext)Heading/.test(node.name)) {
          const line = state.doc.lineAt(node.from);
          if (plain(state.sliceDoc(node.from, line.to)) === plain(wanted)) pos = line.to;
          return false;
        }
        return !/^(Paragraph|Table|FencedCode)$/.test(node.name);
      },
    });
  }
  if (pos < 0) return;
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 24 }) });
}

/** Draws links, and opens them with a click, Ctrl+click for a pane beside this one, or Alt+Enter. */
export const links: Extension = [inlineRule.of(drawLinks), clicks, keymap.of([{ key: 'Alt-Enter', run: openAtCursor }])];
