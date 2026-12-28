import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { readPicture } from './images';
import { renderInline } from './inlineDom';
import { linkAttributes, linkHost, linkParts } from './links';
import { blockRule, type PreviewRule } from './preview';

interface Cell {
  /** Null when the cell is empty. */
  node: SyntaxNode | null;
  /** Where the cursor goes when the cell is clicked. */
  pos: number;
}

/** The cells of a row, including empty ones, which the parser leaves out. */
function cellsOf(row: SyntaxNode, state: EditorState): Cell[] {
  const cells: Cell[] = [];
  let node: SyntaxNode | null = null;
  let start = row.from;
  let first = true;
  const finish = (end: number) => {
    const space = /^\s*/.exec(state.sliceDoc(start, end))![0].length;
    cells.push({ node, pos: node ? node.to : start + Math.min(space, 1) });
    node = null;
  };
  for (let child = row.firstChild; child; child = child.nextSibling) {
    if (child.name === 'TableCell') node = child;
    if (child.name !== 'TableDelimiter') continue;
    // A bar at the start of the row opens the first cell.
    if (!first || node) finish(child.from);
    first = false;
    start = child.to;
  }
  if (node) finish(row.to);
  return cells;
}

function alignments(table: SyntaxNode, state: EditorState): string[] {
  const line = table.getChild('TableDelimiter');
  if (!line) return [];
  return state
    .sliceDoc(line.from, line.to)
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((part) => {
      const [left, right] = [part.trim().startsWith(':'), part.trim().endsWith(':')];
      return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
    });
}

class TableWidget extends WidgetType {
  private readonly source: string;
  constructor(
    readonly table: SyntaxNode,
    readonly state: EditorState,
    /** Where the replaced lines start. */
    readonly from: number,
    readonly to: number,
    readonly quoted: boolean,
    /** Which links and pictures exist. Compared, because they are drawn differently when they do not. */
    readonly outside: string,
  ) {
    super();
    this.source = state.sliceDoc(from, to);
  }
  eq(other: TableWidget) {
    return other.source === this.source && other.outside === this.outside;
  }
  get estimatedHeight() {
    return this.source.split('\n').length * 36;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = this.quoted ? 'cm-table-view cm-blockquote' : 'cm-table-view';
    const element = document.createElement('table');
    box.append(element);
    const align = alignments(this.table, this.state);
    let columns = 0;
    const addRow = (parent: HTMLElement, row: SyntaxNode, tag: 'th' | 'td') => {
      const cells = cellsOf(row, this.state);
      if (tag === 'th') columns = cells.length;
      const line = document.createElement('tr');
      for (let i = 0; i < columns; i++) {
        const cell = document.createElement(tag);
        if (align[i]) cell.style.textAlign = align[i];
        const content = cells[i] as Cell | undefined;
        // Counted from the start of the table, which can move without a redraw.
        cell.dataset.at = String((content?.pos ?? row.to) - this.from);
        if (content?.node) renderInline(cell, content.node, this.state, () => view.requestMeasure());
        line.append(cell);
      }
      parent.append(line);
    };
    const head = element.createTHead();
    const body = element.createTBody();
    for (const row of this.table.getChildren('TableHeader')) addRow(head, row, 'th');
    for (const row of this.table.getChildren('TableRow')) addRow(body, row, 'td');
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

/** Lists which links work and where pictures are, so the table is redrawn when that changes. */
function outsideOf(table: SyntaxNode, state: EditorState): string {
  const found: string[] = [];
  table.cursor().iterate((node) => {
    const picture = readPicture(node.node, state);
    const link = picture ? null : linkParts(node.node, state);
    if (picture) found.push(picture.url ?? '-');
    if (link) found.push(linkAttributes(link.source, state.facet(linkHost)).class);
  });
  return found.join('\n');
}

const drawTables: PreviewRule = {
  nodes: ['Table'],
  render(node, cx) {
    const first = cx.state.doc.lineAt(node.from);
    const last = cx.state.doc.lineAt(node.to);
    const before = cx.state.sliceDoc(first.from, node.from);
    // A table that starts beside a list bullet would hide the bullet.
    if (cx.active(first.from, last.to) || !/^[\s>]*$/.test(before)) return false;
    const widget = new TableWidget(node.node, cx.state, first.from, last.to, before.includes('>'), outsideOf(node.node, cx.state));
    cx.add(Decoration.replace({ widget, block: true }).range(first.from, last.to));
    return false;
  },
};

/** Clicking a cell opens the source with the cursor in that cell. */
const clicks = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target as Element;
    const cell = target.closest<HTMLElement>('.cm-table-view [data-at]');
    if (!cell || event.button !== 0) return false;
    event.preventDefault();
    const pos = view.posAtDOM(cell.closest('.cm-table-view')!) + Number(cell.dataset.at);
    view.focus();
    view.dispatch({ selection: { anchor: Math.min(pos, view.state.doc.length) } });
    return true;
  },
});

/** The arrow keys would jump over a drawn table, so step into its nearest line instead. */
const enterTable = (down: boolean) => (view: EditorView) => {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (ranges.length > 1 || !main.empty) return false;
  const line = state.doc.lineAt(main.head);
  const next = line.number + (down ? 1 : -1);
  if (next < 1 || next > state.doc.lines) return false;
  // A long line takes several rows on screen. Only its outermost row is next to the table.
  const moved = view.moveVertically(main, down).head;
  if (moved !== main.head && moved >= line.from && moved <= line.to) return false;
  const target = state.doc.line(next);
  const inTable = (pos: number) => {
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1);
    while (node && node.name !== 'Table') node = node.parent;
    return node;
  };
  const table = inTable(target.to);
  if (!table || (table.from <= line.to && table.to >= line.from)) return false;
  view.dispatch({ selection: { anchor: Math.min(target.from + main.head - line.from, target.to) }, scrollIntoView: true, userEvent: 'select' });
  return true;
};

/** Shows tables as tables until the cursor enters them. */
export const tables: Extension = [
  blockRule.of(drawTables),
  clicks,
  keymap.of([
    { key: 'ArrowUp', run: enterTable(false) },
    { key: 'ArrowDown', run: enterTable(true) },
  ]),
];
