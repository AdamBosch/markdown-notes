import type { Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { hide, inlineRule, type PreviewContext, type PreviewRule } from './preview';

/** Adds a class to every line from `from` to `to`. */
function styleLines(cx: PreviewContext, from: number, to: number, className: string) {
  for (let pos = from; pos <= to; ) {
    const line = cx.state.doc.lineAt(pos);
    cx.add(Decoration.line({ class: className }).range(line.from));
    pos = line.to + 1;
  }
}

const headings: PreviewRule = {
  nodes: ['ATXHeading1', 'ATXHeading2', 'ATXHeading3', 'ATXHeading4', 'ATXHeading5', 'ATXHeading6', 'SetextHeading1', 'SetextHeading2'],
  render(node, cx) {
    styleLines(cx, node.from, node.to, `cm-heading cm-heading-${node.name.at(-1)}`);
    if (node.name.startsWith('Setext') || cx.active(node.from, node.to)) return;
    for (const mark of node.node.getChildren('HeaderMark')) {
      // Hide the # together with the space beside it.
      const opening = mark.from === node.from;
      let { from, to } = mark;
      while (opening && to < node.to && /\s/.test(cx.state.sliceDoc(to, to + 1))) to++;
      while (!opening && from > node.from && /\s/.test(cx.state.sliceDoc(from - 1, from))) from--;
      if (from < to) cx.add(hide.range(from, to));
    }
  },
};

const styles: Record<string, [className: string, mark: string]> = {
  Emphasis: ['cm-em', 'EmphasisMark'],
  StrongEmphasis: ['cm-strong', 'EmphasisMark'],
  Strikethrough: ['cm-strike', 'StrikethroughMark'],
  InlineCode: ['cm-code', 'CodeMark'],
};

const textStyles: PreviewRule = {
  nodes: Object.keys(styles),
  render(node, cx) {
    const [className, markName] = styles[node.name];
    cx.add(Decoration.mark({ class: className }).range(node.from, node.to));
    if (cx.active(node.from, node.to)) return;
    for (const mark of node.node.getChildren(markName)) cx.add(hide.range(mark.from, mark.to));
  },
};

const blocks: PreviewRule = {
  nodes: ['Blockquote', 'FencedCode', 'CodeBlock', 'Table', 'Frontmatter'],
  render(node, cx) {
    styleLines(cx, node.from, node.to, `cm-${node.name.toLowerCase()}`);
  },
};

const quoteMarks: PreviewRule = {
  nodes: ['QuoteMark'],
  render(node, cx) {
    const line = cx.state.doc.lineAt(node.from);
    if (!cx.active(line.from, line.to)) cx.add(hide.range(node.from, node.to));
  },
};

class Rule extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const rule = document.createElement('span');
    rule.className = 'cm-hr';
    return rule;
  }
  ignoreEvent() {
    return false;
  }
}

class Bullet extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const bullet = document.createElement('span');
    bullet.className = 'cm-bullet';
    bullet.textContent = '•';
    return bullet;
  }
  ignoreEvent() {
    return false;
  }
}

class Checkbox extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: Checkbox) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-checkbox';
    box.checked = this.checked;
    // Change the note itself. The box is then redrawn from it.
    box.addEventListener('mousedown', (event) => event.preventDefault());
    box.addEventListener('click', (event) => {
      event.preventDefault();
      const pos = view.posAtDOM(box);
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: this.checked ? ' ' : 'x' }, userEvent: 'input' });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

const lists: PreviewRule = {
  nodes: ['ListMark', 'TaskMarker', 'HorizontalRule'],
  render(node, cx) {
    if (node.name === 'HorizontalRule') {
      if (!cx.active(node.from, node.to)) cx.add(Decoration.replace({ widget: new Rule() }).range(node.from, node.to));
      return;
    }
    if (cx.active(node.from, node.to)) return;
    if (node.name === 'TaskMarker') {
      const checked = /x/i.test(cx.state.sliceDoc(node.from, node.to));
      cx.add(Decoration.replace({ widget: new Checkbox(checked) }).range(node.from, node.to));
      return;
    }
    const item = node.node.parent;
    if (item?.parent?.name !== 'BulletList') return;
    const task = item.getChild('Task');
    if (task) cx.add(hide.range(node.from, Math.max(node.to, task.from)));
    else cx.add(Decoration.replace({ widget: new Bullet() }).range(node.from, node.to));
  },
};

/** Headings, bold, italic, code, quotes, lists, checkboxes and lines. */
export const basicPreview: Extension = [headings, textStyles, blocks, quoteMarks, lists].map((rule) => inlineRule.of(rule));
