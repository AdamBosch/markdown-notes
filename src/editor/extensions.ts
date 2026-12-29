import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { EditorSelection, EditorState, type Extension, type StateCommand } from '@codemirror/state';
import { drawSelection, dropCursor, EditorView, keymap } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { autocomplete } from './autocomplete';
import { basicPreview } from './basicPreview';
import { hashtags } from './hashtags';
import { images } from './images';
import { links } from './links';
import { noteLanguage } from './markdown';
import { mathPreview } from './mathPreview';
import { livePreview } from './preview';
import { tables } from './tables';

/** Puts `mark` around each selection, or takes it away if it is already there. */
const toggleMark = (mark: string): StateCommand => ({ state, dispatch }) => {
  const size = mark.length;
  const change = state.changeByRange((range) => {
    const { from, to } = range;
    const outside = state.sliceDoc(from - size, from) === mark && state.sliceDoc(to, to + size) === mark;
    // `**` ends in `*`, so do not mistake bold for italic.
    if (outside && !(size === 1 && state.sliceDoc(from - 2, from) === mark + mark)) {
      return {
        changes: [{ from: from - size, to: from }, { from: to, to: to + size }],
        range: EditorSelection.range(from - size, to - size),
      };
    }
    return {
      changes: [{ from, insert: mark }, { from: to, insert: mark }],
      range: EditorSelection.range(from + size, to + size),
    };
  });
  dispatch(state.update(change, { userEvent: 'input', scrollIntoView: true }));
  return true;
};

const colors = HighlightStyle.define([
  { tag: t.processingInstruction, color: 'var(--faint)' },
  { tag: [t.meta, t.comment], color: 'var(--faint)' },
  { tag: [t.url, t.link], color: 'var(--accent)' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--code-keyword)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--code-string)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--code-number)' },
  { tag: [t.function(t.variableName), t.typeName, t.className], color: 'var(--code-name)' },
]);

/** Everything the note editor does. Add new editor features to this list. */
export const noteExtensions: Extension = [
  history(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({ 'aria-label': 'Note' }),
  indentUnit.of('    '),
  noteLanguage(),
  syntaxHighlighting(colors),
  closeBrackets(),
  autocomplete,
  search({ top: true }),
  highlightSelectionMatches(),
  livePreview,
  basicPreview,
  links,
  hashtags,
  images,
  tables,
  mathPreview,
  keymap.of([
    { key: 'Mod-b', run: toggleMark('**') },
    { key: 'Mod-i', run: toggleMark('*'), preventDefault: true },
    ...closeBracketsKeymap,
    // Mod-Shift-\ and Mod-\ belong to the panes.
    ...defaultKeymap.filter((binding) => !/^(Shift-)?Mod-(Shift-)?\\$/.test(binding.key ?? '')),
    ...searchKeymap,
    ...historyKeymap,
    indentWithTab,
  ]),
];
