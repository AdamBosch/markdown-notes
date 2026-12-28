import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, Facet, type Range, StateEffect, StateField, type Transaction } from '@codemirror/state';
import { type Command, Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { SyntaxNodeRef } from '@lezer/common';

/*
 * Live preview: markdown is shown formatted, and the source of an element appears while the
 * cursor touches it. This file decides when to redraw. What to draw comes from rules, so a
 * new kind of element is a new rule in its own file, added in extensions.ts.
 */

export interface PreviewContext {
  state: EditorState;
  /** True while the cursor or selection touches this range, so its source should show. */
  active(from: number, to: number): boolean;
  add(...ranges: Range<Decoration>[]): void;
}

export interface PreviewRule {
  /** Names of the syntax nodes this rule draws. */
  nodes: string[];
  /** Return false to skip the nodes inside this one. */
  render(node: SyntaxNodeRef, cx: PreviewContext): boolean | void;
}

/** Rules that stay within a line. They run only for the visible part of the note. */
export const inlineRule = Facet.define<PreviewRule>();
/**
 * Rules that replace whole lines or add blocks between them. CodeMirror needs these before it
 * can lay out the page, so they run for the whole note. They never look inside paragraphs.
 */
export const blockRule = Facet.define<PreviewRule>();
/** Dispatch this to redraw when something outside the note changed, such as the list of notes. */
export const refreshPreview = StateEffect.define<null>();

const setFocused = StateEffect.define<boolean>();
const setPressed = StateEffect.define<boolean>();
const flag = (effect: typeof setFocused) =>
  StateField.define<boolean>({
    create: () => false,
    update: (value, tr) => tr.effects.reduce((v, e) => (e.is(effect) ? e.value : v), value),
  });
const focused = flag(setFocused);
/** While the mouse is down nothing changes shape, so text does not move under a selection. */
const pressed = flag(setPressed);

function rulesByNode(rules: readonly PreviewRule[]): Map<string, PreviewRule[]> {
  const map = new Map<string, PreviewRule[]>();
  for (const rule of rules) for (const name of rule.nodes) map.set(name, [...(map.get(name) ?? []), rule]);
  return map;
}

function draw(state: EditorState, rules: readonly PreviewRule[], spans: readonly { from: number; to: number }[], intoText: boolean) {
  const byNode = rulesByNode(rules);
  const ranges: Range<Decoration>[] = [];
  const hasFocus = state.field(focused);
  const cx: PreviewContext = {
    state,
    active: (from, to) => hasFocus && state.selection.ranges.some((r) => r.from <= to && r.to >= from),
    add: (...added) => void ranges.push(...added),
  };
  const seen = new Set<string>();
  for (const { from, to } of spans) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        const found = byNode.get(node.name);
        let inside = intoText || node.name !== 'Paragraph';
        if (!found) return inside;
        // A node can reach into two visible spans.
        const key = `${node.name}:${node.from}:${node.to}`;
        if (seen.has(key)) return inside;
        seen.add(key);
        for (const rule of found) if (rule.render(node, cx) === false) inside = false;
        return inside;
      },
    });
  }
  return Decoration.set(ranges, true);
}

function mustRedraw(startState: EditorState, state: EditorState, effects: readonly StateEffect<unknown>[]) {
  return (
    startState.selection !== state.selection ||
    syntaxTree(startState) !== syntaxTree(state) ||
    startState.field(focused) !== state.field(focused) ||
    startState.field(pressed) !== state.field(pressed) ||
    effects.some((e) => e.is(refreshPreview))
  );
}

const blocks = StateField.define<DecorationSet>({
  create: (state) => draw(state, state.facet(blockRule), [{ from: 0, to: state.doc.length }], false),
  update(value, tr: Transaction) {
    if (tr.state.field(pressed)) return value.map(tr.changes);
    if (!tr.docChanged && !mustRedraw(tr.startState, tr.state, tr.effects)) return value;
    return draw(tr.state, tr.state.facet(blockRule), [{ from: 0, to: tr.state.doc.length }], false);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const inline = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = draw(view.state, view.state.facet(inlineRule), view.visibleRanges, true);
    }
    update(update: ViewUpdate) {
      if (update.state.field(pressed) && !update.viewportChanged) {
        this.decorations = this.decorations.map(update.changes);
      } else if (
        update.docChanged ||
        update.viewportChanged ||
        mustRedraw(update.startState, update.state, update.transactions.flatMap((tr) => tr.effects))
      ) {
        this.decorations = draw(update.state, update.state.facet(inlineRule), update.view.visibleRanges, true);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const mouse = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0) return false;
    view.dispatch({ effects: setPressed.of(true) });
    const release = () => {
      removeEventListener('mouseup', release, true);
      removeEventListener('blur', release, true);
      // Wait until CodeMirror has finished with this click.
      setTimeout(() => {
        if (view.dom.isConnected) view.dispatch({ effects: setPressed.of(false) });
      });
    };
    addEventListener('mouseup', release, true);
    addEventListener('blur', release, true);
    return false;
  },
});

export const livePreview: Extension = [
  focused,
  pressed,
  EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing)),
  blocks,
  inline,
  mouse,
];

export const hide = Decoration.replace({});

/** Up and down enter a rendered block at its nearest line, where they would otherwise jump over it. */
const enterBlock = (name: string, down: boolean): Command => (view) => {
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
      if (node.name !== name) return;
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

/** Lets the arrow keys enter blocks of this kind that a `blockRule` draws. */
export const arrowsEnter = (name: string): Extension =>
  keymap.of([
    { key: 'ArrowDown', run: enterBlock(name, true) },
    { key: 'ArrowUp', run: enterBlock(name, false) },
  ]);
