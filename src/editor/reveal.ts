import { EditorView } from '@codemirror/view';

/** Scrolls to a line, counted from 1, and selects `text` in it. The line may have changed since it was found. */
export function revealLine(view: EditorView, number: number, text: string): void {
  const { doc } = view.state;
  const line = doc.line(Math.max(1, Math.min(number, doc.lines)));
  const at = line.text.toLowerCase().indexOf(text.toLowerCase());
  const anchor = line.from + Math.max(0, at);
  const head = at < 0 ? anchor : Math.min(line.to, anchor + text.length);
  view.dispatch({
    selection: { anchor, head },
    effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
  });
}
