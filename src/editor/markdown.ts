import { tags as t } from '@lezer/highlight';
import { GFM, type InlineContext, type Line, type LeafBlock, type BlockContext, type MarkdownConfig } from '@lezer/markdown';
import { commonmarkLanguage, markdown } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { tagAtStart } from '../shared/tags';

/*
 * Delimiters are defined here and nowhere else:
 *   $...$     an equation inside a sentence
 *   $$...$$   an equation on its own
 */
const DOLLAR = 36;
const BACKSLASH = 92;
const BACKTICK = 96;
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === -1;
const isDigit = (c: number) => c >= 48 && c <= 57;

/** Where the `code` that starts at `pos` ends, or just past its backticks when they are never closed. */
function skipCode(cx: InlineContext, pos: number): number {
  const run = (at: number) => {
    let end = at;
    while (end < cx.end && cx.char(end) === BACKTICK) end++;
    return end - at;
  };
  const size = run(pos);
  for (let i = pos + size; i < cx.end; ) {
    const length = run(i);
    if (length === size) return i + size;
    i += length || 1;
  }
  return pos + size;
}

function parseInlineMath(cx: InlineContext, next: number, pos: number): number {
  if (next !== DOLLAR) return -1;
  const size = cx.char(pos + 1) === DOLLAR ? 2 : 1;
  const start = pos + size;
  // `$ 5` and `$$$` are text.
  if (cx.char(start) === DOLLAR || (size === 1 && isSpace(cx.char(start)))) return -1;
  for (let i = start; i < cx.end; i++) {
    const c = cx.char(i);
    if (c === 10) return -1;
    if (c === BACKSLASH) {
      i++;
      continue;
    }
    if (c === BACKTICK) {
      // A $ inside code cannot close an equation.
      i = skipCode(cx, i) - 1;
      continue;
    }
    if (c !== DOLLAR) continue;
    if (size === 2 && cx.char(i + 1) !== DOLLAR) return -1;
    // "$5 and $10" is two prices, not an equation.
    if (size === 1 && (isSpace(cx.char(i - 1)) || isDigit(cx.char(i + 1)))) return -1;
    if (!cx.slice(start, i).trim()) return -1;
    return cx.addElement(
      cx.elt('InlineMath', pos, i + size, [cx.elt('MathMark', pos, start), cx.elt('MathMark', i, i + size)]),
    );
  }
  return -1;
}

/** Where an unescaped `$$` starts in `text`, or -1. */
function findFence(text: string, from: number): number {
  for (let i = from; i < text.length - 1; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '$' && text[i + 1] === '$') return i;
  }
  return -1;
}

function parseBlockMath(cx: BlockContext, line: Line): boolean {
  if (line.next !== DOLLAR || line.text.charCodeAt(line.pos + 1) !== DOLLAR) return false;
  const from = cx.lineStart + line.pos;
  const marks = [cx.elt('MathMark', from, from + 2)];
  let close = findFence(line.text, line.pos + 2);
  if (close >= 0) {
    // Text after the closing $$ makes it part of a sentence.
    if (line.text.slice(close + 2).trim() || !line.text.slice(line.pos + 2, close).trim()) return false;
  }
  let to = cx.lineStart + line.text.length;
  let closed = close >= 0;
  if (closed) {
    marks.push(cx.elt('MathMark', cx.lineStart + close, cx.lineStart + close + 2));
    to = cx.lineStart + close + 2;
    cx.nextLine();
  } else {
    // `depth` says how many quotes and lists this line is still inside. The library's own code
    // blocks end by it, but its types leave it out.
    const depth = () => (line as Line & { depth: number }).depth;
    while (cx.nextLine() && depth() >= cx.depth) {
      close = findFence(line.text, line.basePos);
      to = cx.lineStart + line.text.length;
      if (close < 0) continue;
      marks.push(cx.elt('MathMark', cx.lineStart + close, cx.lineStart + close + 2));
      closed = true;
      to = cx.lineStart + close + 2;
      cx.nextLine();
      break;
    }
  }
  cx.addElement(cx.elt(closed ? 'BlockMath' : 'UnclosedMath', from, to, marks));
  return true;
}

function endsParagraph(_cx: BlockContext, line: Line, leaf: LeafBlock): boolean {
  if (line.next !== DOLLAR || line.text.charCodeAt(line.pos + 1) !== DOLLAR) return false;
  // An odd number of $$ so far means this one closes, rather than opens.
  let count = 0;
  for (let i = findFence(leaf.content, 0); i >= 0; i = findFence(leaf.content, i + 2)) count++;
  return count % 2 === 0;
}

/** $ and $$ equations. Code is never searched, because its parsers run first or skip over it. */
export const mathSyntax: MarkdownConfig = {
  defineNodes: [
    { name: 'InlineMath', style: t.special(t.string) },
    { name: 'BlockMath', block: true, style: t.special(t.string) },
    { name: 'UnclosedMath', block: true, style: t.special(t.string) },
    { name: 'MathMark', style: t.processingInstruction },
  ],
  parseInline: [{ name: 'InlineMath', parse: parseInlineMath, before: 'Emphasis' }],
  parseBlock: [{ name: 'BlockMath', parse: parseBlockMath, endLeaf: endsParagraph, before: 'Blockquote' }],
};

/** [[note]], [[note#heading|shown text]] and ![[image.png]]. */
export const wikiLinkSyntax: MarkdownConfig = {
  defineNodes: [{ name: 'WikiLink', style: t.link }, { name: 'WikiEmbed', style: t.link }],
  parseInline: [
    {
      name: 'WikiLink',
      before: 'Link',
      parse(cx, next, pos) {
        const embed = next === 33;
        if (!embed && next !== 91) return -1;
        const open = embed ? pos + 1 : pos;
        const match = /^\[\[([^[\]\n]+)\]\]/.exec(cx.slice(open, Math.min(cx.end, open + 500)));
        if (!match || !match[1].trim()) return -1;
        return cx.addElement(cx.elt(embed ? 'WikiEmbed' : 'WikiLink', pos, open + match[0].length));
      },
    },
  ],
};

export function parseWikiLink(source: string): { target: string; heading: string; label: string } {
  const inner = source.replace(/^!?\[\[|\]\]$/g, '');
  const bar = inner.indexOf('|');
  // Inside a table the bar has to be written \|
  const link = (bar < 0 ? inner : inner.slice(0, bar)).replace(/\\$/, '').trim();
  const [target, ...heading] = link.split('#');
  return { target: target.trim(), heading: heading.join('#').trim(), label: bar < 0 ? link : inner.slice(bar + 1).trim() };
}

/** #tag, after a space or at the start of a line. */
export const hashtagSyntax: MarkdownConfig = {
  defineNodes: [{ name: 'Hashtag', style: t.link }],
  parseInline: [
    {
      name: 'Hashtag',
      before: 'Emphasis',
      parse(cx, next, pos) {
        if (next !== 35 || (pos > cx.offset && !isSpace(cx.char(pos - 1)))) return -1;
        const name = tagAtStart(cx.slice(pos, Math.min(cx.end, pos + 200)));
        return name ? cx.addElement(cx.elt('Hashtag', pos, pos + 1 + name.length)) : -1;
      },
    },
  ],
};

/** The block of settings other apps put between --- lines at the top of a note. */
export const frontmatterSyntax: MarkdownConfig = {
  defineNodes: [{ name: 'Frontmatter', block: true, style: t.meta }],
  parseBlock: [
    {
      name: 'Frontmatter',
      before: 'HorizontalRule',
      parse(cx, line) {
        if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text) || !/^([\w-]+\s*:|---\s*$)/.test(cx.peekLine())) return false;
        let to = line.text.length;
        while (cx.nextLine()) {
          to = cx.lineStart + line.text.length;
          if (!/^---\s*$/.test(line.text)) continue;
          cx.nextLine();
          break;
        }
        cx.addElement(cx.elt('Frontmatter', 0, to));
        return true;
      },
    },
  ],
};

export const markdownExtensions = [GFM, mathSyntax, wikiLinkSyntax, hashtagSyntax, frontmatterSyntax];

export const noteLanguage = () =>
  markdown({
    base: commonmarkLanguage,
    extensions: markdownExtensions,
    codeLanguages: languages,
    completeHTMLTags: false,
  });
