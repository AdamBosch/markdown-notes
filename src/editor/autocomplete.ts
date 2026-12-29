import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  completionStatus,
  moveCompletionSelection,
  selectedCompletionIndex,
  snippet,
  startCompletion,
} from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, Prec } from '@codemirror/state';
import { type Command, EditorView, keymap } from '@codemirror/view';
import { TAG_NAME, TYPING_TAG } from '../shared/tags';
import { type LatexCommand, latexCommands, renderLatex } from './latex';
import { linkHost } from './links';
import { isCommanding } from './vim';

/*
 * Suggestions while typing: LaTeX commands inside equations, note names after [[, tags after #,
 * and words from the notes in text.
 * Everything comes from lists already in memory. To suggest something else, write another
 * completion source and add it to `override` at the end of this file.
 */

const MATH = new Set(['InlineMath', 'BlockMath', 'UnclosedMath']);
const CODE = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'HTMLBlock', 'HTMLTag', 'Frontmatter']);
const NOT_PROSE = new Set([...CODE, ...MATH, 'URL', 'Autolink', 'WikiLink', 'WikiEmbed', 'Hashtag']);

type MathKind = 'inline' | 'display' | null;

function nodeAround(state: EditorState, pos: number, names: Set<string>) {
  for (let node: ReturnType<typeof nodeAt> | null = nodeAt(state, pos); node; node = node.parent) {
    if (names.has(node.name)) return node;
  }
  return null;
}
const nodeAt = (state: EditorState, pos: number) => syntaxTree(state).resolveInner(pos, -1);

/** Which equation is still open at the end of `text`, by the same rules as markdown.ts. */
export function openMath(text: string): MathKind {
  const source = text.replace(/(`+).*?\1/g, (code) => ' '.repeat(code.length));
  let open: MathKind = null;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\') {
      i++;
    } else if (source[i] === '$') {
      if (source[i + 1] === '$' && open !== 'inline') {
        open = open ? null : 'display';
        i++;
      } else if (open !== 'display') {
        const closes: boolean = open === 'inline' && !/\s/.test(source[i - 1]) && !/\d/.test(source[i + 1] ?? '');
        // A $ that cannot close, as after a price, may open the next equation.
        open = !closes && /\S/.test(source[i + 1] ?? '') ? 'inline' : null;
      }
    }
  }
  return open;
}

/** The kind of equation around `pos`, also while its closing $ is still missing. */
export function mathAt(state: EditorState, pos: number): MathKind {
  if (nodeAround(state, pos, CODE)) return null;
  const node = nodeAround(state, pos, MATH);
  if (node) {
    const kind = state.sliceDoc(node.from, node.from + 2) === '$$' ? 'display' : 'inline';
    const start = node.from + (kind === 'display' ? 2 : 1);
    if (pos >= start && (pos < node.to || node.name === 'UnclosedMath')) return kind;
  }
  return openMath(state.sliceDoc(state.doc.lineAt(pos).from, pos));
}

// LaTeX commands

/** Line breaks are safe only in a block equation that is not inside a list or quote. */
function allowsLineBreaks(state: EditorState, pos: number): boolean {
  const block = nodeAround(state, pos, new Set(['BlockMath', 'UnclosedMath']));
  return !!block && block.from === state.doc.lineAt(block.from).from;
}

const latexOptions = latexCommands.map((command: LatexCommand): Completion & { preview: string } => {
  const { label, insert, detail, preview = label } = command;
  if (!insert) return { label, detail, preview };
  // The last Tab always leads out of the command.
  const template = insert.endsWith('${}') ? insert : `${insert}\${}`;
  return {
    label,
    detail,
    preview,
    apply(view, completion, from, to) {
      // `\begin{` was typed by hand, and got its closing brace automatically.
      const end = view.state.sliceDoc(from, to).includes('{') && view.state.sliceDoc(to, to + 1) === '}' ? to + 1 : to;
      const text = allowsLineBreaks(view.state, from) ? template : template.replaceAll('\n', ' ');
      snippet(text)(view, completion, from, end);
    },
  };
});

const COMMAND = /\\(?:begin\{[a-z]*|[a-zA-Z]*)$/;

export function latexSource(context: CompletionContext): CompletionResult | null {
  const token = context.matchBefore(COMMAND);
  if (!token) return null;
  // In `\\` the second backslash belongs to a line break.
  const before = /\\*$/.exec(context.state.sliceDoc(Math.max(0, token.from - 20), token.from))![0].length;
  if (before % 2 || !mathAt(context.state, context.pos)) return null;
  return { from: token.from, options: latexOptions, validFor: COMMAND };
}

// Note names

export function noteSource(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context;
  const token = context.matchBefore(/!?\[\[[^[\]|#\n]*$/);
  const host = state.facet(linkHost);
  if (!token || !host || nodeAround(state, pos, CODE) || mathAt(state, pos)) return null;
  const embed = token.text.startsWith('!');
  const options = host
    .targets()
    // After ![[ the pictures come first. After [[ there are only notes and PDFs.
    .filter(({ image }) => embed || !image)
    .sort((a, b) => (embed ? Number(b.image) - Number(a.image) : 0))
    .map(({ target, name, folder }): Completion => ({
      label: name,
      detail: folder,
      apply(view, _completion, from, to) {
        const closed = view.state.sliceDoc(to, to + 2) === ']]';
        view.dispatch({
          changes: { from, to, insert: closed ? target : `${target}]]` },
          selection: { anchor: from + target.length + 2 },
          scrollIntoView: true,
          userEvent: 'input.complete',
        });
      },
    }));
  return { from: token.from + token.text.indexOf('[[') + 2, options, validFor: /^[^[\]|#\n]*$/ };
}

// Tags

let knownTags: readonly string[] = [];
/** Sets the tags to suggest, without their #, most used first. */
export function setKnownTags(tags: readonly string[]): void {
  knownTags = tags;
}

export function tagSource(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context;
  const token = context.matchBefore(TYPING_TAG);
  // A # alone is more often the start of a heading.
  if (!token || (token.text.length < 2 && !context.explicit)) return null;
  if (nodeAround(state, pos, CODE) || mathAt(state, pos)) return null;
  const typed = token.text.slice(1).toLowerCase();
  const options = knownTags.filter((tag) => tag.toLowerCase() !== typed).map((label): Completion => ({ label }));
  return { from: token.from + 1, options, validFor: TAG_NAME };
}

// Words

let knownWords: readonly string[] = [];
/** Sets the words to suggest, most used first. An empty list turns word suggestions off. */
export function setKnownWords(words: readonly string[]): void {
  knownWords = words;
}

const MIN_TYPED = 3;
const MAX_WORDS = 6;
const isUpper = (text: string) => text[0] !== text[0].toLowerCase();

export function matchWords(words: readonly string[], typed: string): string[] {
  const start = typed.toLowerCase();
  const found = new Map<string, string>();
  for (const word of words) {
    const key = word.toLowerCase();
    // Finishing a word by one letter is not worth a suggestion.
    if (word.length < typed.length + 2 || !key.startsWith(start)) continue;
    const known = found.get(key);
    if (known === undefined) found.set(key, word);
    // `Wave` is often just `wave` at the start of a sentence.
    else if (isUpper(known) && !isUpper(word)) found.set(key, word);
  }
  return [...found.values()]
    .slice(0, MAX_WORDS)
    .map((word) => (isUpper(typed) ? word[0].toUpperCase() + word.slice(1) : word));
}

export function wordSource(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context;
  const token = context.matchBefore(/(?<![\\\p{L}\p{N}])\p{L}+$/u);
  if (!knownWords.length || !token || (token.text.length < MIN_TYPED && !context.explicit)) return null;
  if (/^[\p{L}\p{N}]/u.test(state.sliceDoc(pos, pos + 2))) return null;
  const line = state.sliceDoc(state.doc.lineAt(pos).from, pos);
  if (/\[\[[^\]]*$|:\/\/\S*$/.test(line) || nodeAround(state, pos, NOT_PROSE)) return null;
  // After a price such as $5, the rest of the line is still text.
  const math = mathAt(state, pos);
  if (math === 'display' || (math === 'inline' && !/\$\d[^$]*$/.test(line))) return null;
  const options = matchWords(knownWords, token.text).map((label): Completion => ({ label }));
  if (!options.length) return null;
  return {
    from: token.from,
    options,
    filter: false,
    getMatch: () => [0, token.text.length],
    update: (_current, _from, _to, next) => wordSource(next),
  };
}

// Closing $$

/**
 * Finishing `$$` on its own line, when the closing one added for you is on the next line: use
 * that one, so writing a whole block by hand does not leave a spare `$$` behind.
 */
function closingBelow(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  if (pos !== line.to || line.number === state.doc.lines || !/^[\s>]*\$$/.test(line.text)) return null;
  const next = state.doc.line(line.number + 1);
  if (!/^[\s>]*\$\$\s*$/.test(next.text) || mathAt(state, pos - 1) !== 'display') return null;
  return { changes: { from: line.from, to: next.from }, selection: { anchor: next.from + next.text.trimEnd().length - (next.from - line.from) } };
}

const insertDollar = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (text !== '$' || from !== to || view.composing || state.readOnly || state.selection.ranges.length > 1) return false;
  const next = state.sliceDoc(from, from + 1);
  // Typing the closing $$ by hand steps over the one that is already there.
  if (next === '$' && mathAt(state, from) === 'display') {
    view.dispatch({ selection: { anchor: from + 1 }, scrollIntoView: true, userEvent: 'select' });
    return true;
  }
  const closing = closingBelow(state, from);
  if (closing) {
    view.dispatch({ ...closing, scrollIntoView: true, userEvent: 'input.type' });
    return true;
  }
  const before = state.sliceDoc(Math.max(0, from - 3), from);
  if (!/(^|[^$\\])\$$/.test(before) || !/^[\s)\]}.,:;!?]?$/.test(next) || nodeAround(state, from, CODE)) return false;
  // This $ may be ending an equation instead of starting one.
  const open = mathAt(state, from - 1);
  if (open === 'display' || (open === 'inline' && !/\s\$$/.test(before))) return false;
  view.dispatch({
    changes: { from, insert: '$$$' },
    selection: { anchor: from + 1 },
    scrollIntoView: true,
    userEvent: 'input.type',
  });
  return true;
});

/** True for `$$|$$`, with the cursor at the bar. */
function inEmptyDisplay(state: EditorState): boolean {
  const { main, ranges } = state.selection;
  return (
    ranges.length === 1 &&
    main.empty &&
    state.sliceDoc(Math.max(0, main.head - 2), main.head + 2) === '$$$$' &&
    mathAt(state, main.head) === 'display'
  );
}

/** Enter in `$$|$$` opens it up into three lines. */
const splitDisplay: Command = ({ state, dispatch }) => {
  if (state.readOnly || !inEmptyDisplay(state)) return false;
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  const prefix = line.text.slice(0, head - 2 - line.from);
  if (!/^[\s>]*([-+*]|\d+[.)])?\s*$/.test(prefix) || state.sliceDoc(head + 2, line.to).trim()) return false;
  // Stay inside a quote or list item.
  const indent = '\n' + prefix.replace(/[^\s>]/g, ' ');
  dispatch(
    state.update({
      changes: { from: head, insert: indent + indent },
      selection: { anchor: head + indent.length },
      scrollIntoView: true,
      userEvent: 'input',
    }),
  );
  return true;
};

/** Backspace in `$$|$$` also takes away the closing $$ that was added for you. */
const deleteDisplay: Command = ({ state, dispatch }) => {
  if (state.readOnly || !inEmptyDisplay(state)) return false;
  const { head } = state.selection.main;
  dispatch(state.update({ changes: { from: head - 1, to: head + 2 }, scrollIntoView: true, userEvent: 'delete.backward' }));
  return true;
};

// Keys

const nothingPicked = (state: EditorState) => (selectedCompletionIndex(state) ?? -1) < 0;

/** Takes the picked suggestion, or the first one if none is picked. */
const acceptFirst: Command = (view) => {
  if (completionStatus(view.state) !== 'active') return false;
  if (nothingPicked(view.state) && !moveCompletionSelection(true)(view)) return false;
  return acceptCompletion(view);
};

const keys = keymap.of([
  { key: 'Tab', run: acceptFirst },
  // Nothing is picked until an arrow key is used, so Enter normally starts a new line.
  { key: 'Enter', run: (view) => acceptCompletion(view) || splitDisplay(view) },
  { key: 'Escape', run: closeCompletion },
  { key: 'ArrowDown', run: moveCompletionSelection(true) },
  // Going up from an untouched list means leaving the line, not picking the last suggestion.
  { key: 'ArrowUp', run: (view) => !nothingPicked(view.state) && moveCompletionSelection(false)(view) },
  { key: 'PageDown', run: (view) => !nothingPicked(view.state) && moveCompletionSelection(true, 'page')(view) },
  { key: 'PageUp', run: (view) => !nothingPicked(view.state) && moveCompletionSelection(false, 'page')(view) },
  { key: 'Ctrl-Space', run: startCompletion },
  { key: 'Backspace', run: deleteDisplay },
]);

function renderPreview(completion: Completion): Node | null {
  const { preview } = completion as { preview?: string };
  if (!preview) return null;
  const result = renderLatex(preview, false);
  if (!('html' in result)) return null;
  const dom = document.createElement('span');
  dom.className = 'cm-completion-preview';
  dom.setAttribute('aria-hidden', 'true');
  dom.innerHTML = result.html;
  return dom;
}

/** Vim commands such as `x` change the text too, but are not a moment to suggest something. */
const whileWriting =
  (source: (context: CompletionContext) => CompletionResult | null) =>
  (context: CompletionContext): CompletionResult | null =>
    context.view && isCommanding(context.view) ? null : source(context);

export const autocomplete: Extension = [
  autocompletion({
    override: [latexSource, noteSource, tagSource, wordSource].map(whileWriting),
    selectOnOpen: false,
    defaultKeymap: false,
    icons: false,
    // The lists are in memory, so there is nothing to wait for. A fast Tab must not indent instead.
    activateOnTypingDelay: 10,
    interactionDelay: 0,
    // Equal matches keep their order: common commands and words come first.
    compareCompletions: () => 0,
    addToOptions: [{ render: renderPreview, position: 90 }],
  }),
  insertDollar,
  Prec.highest(keys),
];
