import { commonmarkLanguage } from '@codemirror/lang-markdown';
import { snippet } from '@codemirror/autocomplete';
import { EditorState, type Transaction } from '@codemirror/state';
import type { MarkdownParser } from '@lezer/markdown';
import { describe, expect, it } from 'vitest';
import { latexCommands, renderLatex } from '../src/editor/latex';
import { markdownExtensions, parseWikiLink } from '../src/editor/markdown';

const parser = (commonmarkLanguage.parser as MarkdownParser).configure(markdownExtensions);

function find(source: string, ...names: string[]): string[] {
  const found: string[] = [];
  parser.parse(source).iterate({
    enter: (node) => void (names.includes(node.name) && found.push(source.slice(node.from, node.to))),
  });
  return found;
}
const inline = (source: string) => find(source, 'InlineMath');
const block = (source: string) => find(source, 'BlockMath');

describe('inline equations', () => {
  it.each([
    ['Euler: $e^{i\\pi} + 1 = 0$.', ['$e^{i\\pi} + 1 = 0$']],
    ['$a$ and $b$', ['$a$', '$b$']],
    ['$a_1 * b_1 * c$', ['$a_1 * b_1 * c$']],
    ['**bold $x$**', ['$x$']],
    ['cost \\$5 but $x$', ['$x$']],
    ['$5 \\$ 6$', ['$5 \\$ 6$']],
    ['It costs $5 and $x$ is unknown', ['$x$']],
    ['$a ` b$', ['$a ` b$']],
    ['$\\text{`a`}$', ['$\\text{`a`}$']],
    ['so $$x^2$$ inside a sentence', ['$$x^2$$']],
  ])('%s', (source, expected) => expect(inline(source)).toEqual(expected));

  it.each(['$5 and $10', 'from $5-$10', '$ x $', '\\$x\\$', '`$x$`', 'pay $10, and `$x$`', 'pay $10, and ``$x` $``', '```\n$x$\n```', '    $x$', '$$', '$$$$', '$a\nb$'])(
    'leaves %j as text',
    (source) => expect([...inline(source), ...block(source)]).toEqual([]),
  );
});

describe('block equations', () => {
  it.each([
    ['$$x$$', ['$$x$$']],
    ['$$\nx\n$$', ['$$\nx\n$$']],
    ['$$\na\n\nb\n$$\nafter $y$', ['$$\na\n\nb\n$$']],
    ['text\n$$\nx\n$$\nmore', ['$$\nx\n$$']],
    ['$$a\nb$$', ['$$a\nb$$']],
    ['- item\n\n  $$\n  x\n  $$\n\nafter', ['$$\n  x\n  $$']],
    ['> $$\n> x\n> $$', ['$$\n> x\n> $$']],
    ['```\n$$\nx\n$$\n```', []],
    ['$$\nnever closed', []],
  ])('%j', (source, expected) => expect(block(source)).toEqual(expected));
});

describe('links between notes and settings blocks', () => {
  it('finds links, but not in code', () => {
    expect(find('see [[A b]], ![[p.png]] and `[[no]]`', 'WikiLink', 'WikiEmbed')).toEqual(['[[A b]]', '![[p.png]]']);
  });
  it('splits a link into its parts', () => {
    expect(parseWikiLink('[[Physics/Waves#Speed|wave speed]]')).toEqual({ target: 'Physics/Waves', heading: 'Speed', label: 'wave speed' });
    expect(parseWikiLink('![[a.png]]')).toEqual({ target: 'a.png', heading: '', label: 'a.png' });
  });
  it('tells a settings block from a line', () => {
    expect(find('---\ntags: x\n---\n# Hi', 'Frontmatter')).toEqual(['---\ntags: x\n---']);
    expect(find('---\n\ntext\n\n---', 'Frontmatter')).toEqual([]);
  });
});

describe('LaTeX', () => {
  it('reports a mistake instead of failing', () => {
    expect(renderLatex('\\frac{a}{b}', false)).toHaveProperty('html');
    expect(renderLatex('\\frac{a}{', false)).toHaveProperty('error');
    expect(renderLatex('\\nosuch', true)).toHaveProperty('error');
  });

  /** What the note holds after picking a command. */
  const inserted = (command: (typeof latexCommands)[number]) => {
    let state = EditorState.create();
    const dispatch = (tr: Transaction) => (state = tr.state);
    snippet(command.insert ?? command.label)({ state, dispatch }, null, 0, 0);
    return state.doc.toString();
  };

  it.each(latexCommands)('$label previews and inserts correctly', (command) => {
    expect(renderLatex(command.preview ?? command.label, true)).toHaveProperty('html');
    if (command.insert) expect(renderLatex(inserted(command).replaceAll('{}', '{x}'), true)).toHaveProperty('html');
  });
  it('has no duplicate commands', () => {
    expect(new Set(latexCommands.map((c) => c.label)).size).toBe(latexCommands.length);
  });
});
