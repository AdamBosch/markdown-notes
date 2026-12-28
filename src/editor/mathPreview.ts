import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension } from '@codemirror/state';
import { type Command, Decoration, EditorView, keymap, WidgetType } from '@codemirror/view';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { renderLatex } from './latex';
import { blockRule, inlineRule, type PreviewRule } from './preview';

type Rendered = ReturnType<typeof renderLatex>;

/** Fills `parent` with the equation, or with what is wrong with it. */
function fill(parent: HTMLElement, result: Rendered) {
  if ('html' in result) {
    parent.innerHTML = result.html;
  } else {
    parent.classList.add('cm-math-error');
    parent.textContent = result.error;
  }
}

/** A rendered equation standing in for its source. */
class Equation extends WidgetType {
  /** `start` and `end` are where the LaTeX begins and ends, counted from the start of the source. */
  constructor(
    readonly source: string,
    readonly html: string,
    readonly className: string,
    readonly start: number,
    readonly end: number,
  ) {
    super();
  }
  eq(other: Equation) {
    return other.source === this.source && other.html === this.html && other.className === this.className;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('span');
    dom.className = this.className;
    fill(dom, { html: this.html });
    // CodeMirror puts the cursor beside the equation. Move it inside, so typing changes the equation.
    dom.addEventListener('click', () => {
      const { main, ranges } = view.state.selection;
      const from = view.posAtDOM(dom);
      if (ranges.length > 1 || !main.empty || main.head < from || main.head > from + this.source.length) return;
      view.dispatch({ selection: { anchor: from + (main.head === from ? this.start : this.end) } });
    });
    return dom;
  }
  ignoreEvent() {
    return false;
  }
}

/** The equation or its error, shown next to the source. */
class Result extends WidgetType {
  constructor(readonly result: Rendered, readonly block: boolean) {
    super();
  }
  eq(other: Result) {
    return other.block === this.block && JSON.stringify(other.result) === JSON.stringify(this.result);
  }
  toDOM() {
    const dom = document.createElement(this.block ? 'div' : 'span');
    dom.className = this.block ? 'cm-math-result' : 'cm-math-note';
    fill(dom, this.result);
    return dom;
  }
  ignoreEvent() {
    return false;
  }
}

/** The LaTeX between the dollar signs, and where it sits in the source. */
function read(state: EditorState, node: SyntaxNodeRef) {
  const source = state.sliceDoc(node.from, node.to);
  const [open, close] = node.node.getChildren('MathMark');
  const size = open.to - open.from;
  const inner = source.slice(size, close.from - node.from);
  let latex = inner;
  // Inside a quote every further line starts with its own >.
  for (let at: SyntaxNode | null = node.node.parent; at; at = at.parent) {
    if (at.name === 'Blockquote') latex = latex.replace(/\n[ \t]*>/g, '\n');
  }
  latex = latex.trim();
  const start = size + inner.length - inner.trimStart().length;
  return { source, latex, size, start, end: Math.max(start, size + inner.trimEnd().length) };
}

const inlineMath: PreviewRule = {
  nodes: ['InlineMath'],
  render(node, cx) {
    const { source, latex, size, start, end } = read(cx.state, node);
    const result = renderLatex(latex, size === 2);
    const active = cx.active(node.from, node.to);
    if (!active && 'html' in result) {
      cx.add(Decoration.replace({ widget: new Equation(source, result.html, 'cm-math', start, end) }).range(node.from, node.to));
      return false;
    }
    cx.add(Decoration.mark({ class: 'cm-math-source' }).range(node.from, node.to));
    // Half-typed equations are always wrong, so wait until the cursor has left.
    if (!active) cx.add(Decoration.widget({ widget: new Result(result, false), side: 1 }).range(node.to));
    return;
  },
};

const blockMath: PreviewRule = {
  nodes: ['BlockMath'],
  render(node, cx) {
    const { source, latex, start, end } = read(cx.state, node);
    const result = renderLatex(latex, true);
    if (!cx.active(node.from, node.to) && 'html' in result) {
      const { from } = cx.state.doc.lineAt(node.from);
      // After a list mark, the equation sits beside the mark instead of in the middle of the page.
      const beside = /[^\s>]/.test(cx.state.sliceDoc(from, node.from));
      const className = `cm-math cm-math-block${beside ? ' cm-math-beside' : ''}`;
      // Not a block decoration: the equation keeps its place inside a quote or list item.
      cx.add(Decoration.replace({ widget: new Equation(source, result.html, className, start, end) }).range(node.from, node.to));
      return false;
    }
    cx.add(Decoration.mark({ class: 'cm-math-source' }).range(node.from, node.to));
    const line = cx.state.doc.lineAt(node.to);
    if (latex) cx.add(Decoration.widget({ widget: new Result(result, true), block: true, side: 1 }).range(line.to));
    return;
  },
};

/** Up and down enter a rendered block at its nearest line, where they would otherwise jump over it. */
const enterBlock = (down: boolean): Command => (view) => {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (ranges.length > 1 || !main.empty) return false;
  const line = state.doc.lineAt(main.head);
  const number = line.number + (down ? 1 : -1);
  if (number < 1 || number > state.doc.lines) return false;
  // A long line takes several rows on screen. Only its last or first row leads out.
  const moved = view.moveVertically(main, down).head;
  if (moved !== main.head && moved >= line.from && moved <= line.to) return false;

  const next = state.doc.line(number);
  let anchor = -1;
  syntaxTree(state).iterate({
    from: next.from,
    to: next.to,
    enter(node) {
      if (node.name !== 'BlockMath') return;
      const edge = down ? node.from : node.to;
      if (edge < next.from || edge > next.to || (main.head >= node.from && main.head <= node.to)) return;
      const column = next.from + main.head - line.from;
      anchor = Math.max(node.from, next.from, Math.min(column, node.to, next.to));
    },
  });
  if (anchor < 0) return false;
  view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select' });
  return true;
};

/** $ and $$ equations, drawn by KaTeX. The source shows while the cursor is in one. */
export const mathPreview: Extension = [
  inlineRule.of(inlineMath),
  blockRule.of(blockMath),
  keymap.of([
    { key: 'ArrowDown', run: enterBlock(true) },
    { key: 'ArrowUp', run: enterBlock(false) },
  ]),
];
