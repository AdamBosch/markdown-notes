import { closeCompletion } from '@codemirror/autocomplete';
import { Compartment, type Extension, Facet, Prec } from '@codemirror/state';
import { type EditorView, keymap, ViewPlugin } from '@codemirror/view';
import { CodeMirror, type CodeMirrorV, getCM, type MotionArgs, type Pos, Vim, vim, type vimState } from '@replit/codemirror-vim';

/*
 * Vim keys, from @replit/codemirror-vim. That package keeps one set of keys and commands for all
 * editors, so the changes to it below are made once, when this file loads.
 */

/** What `:w` and `:q` need from outside the editor. */
export interface VimHost {
  save(): void;
  close(): void;
}
export const vimHost = Facet.define<VimHost, VimHost | null>({ combine: (hosts) => hosts[0] ?? null });

/** True while keys are Vim commands instead of text. Always false when Vim keys are off. */
export function isCommanding(view: EditorView): boolean {
  const state = getCM(view)?.state.vim as vimState | undefined;
  return !!state && !state.insertMode;
}

// Shortcuts of the app that Vim also has a meaning for. The app keeps these, in every mode.
const APP_KEYS = new Set(['a', 'b', 'f', 'i', 'n', 'o', 'v', 'w', 'x']);
const keyFromEvent = Vim.vimKeyFromEvent;
Vim.vimKeyFromEvent = (event, state) =>
  event.ctrlKey && !event.altKey && APP_KEYS.has(event.key.toLowerCase()) ? undefined : keyFromEvent(event, state);

// The package moves by what is on screen, and so jumps over drawn tables and equations. These
// move by lines of text, so the cursor goes into them and their source shows.

type Motions = Record<string, unknown>;
const vertical = (motions: Motions, state: vimState) =>
  ['moveByLines', 'moveByDisplayLines', 'moveByScroll', 'moveToColumn', 'moveToEol'].some((name) => motions[name] === state.lastMotion);

function byLines(this: unknown, cm: CodeMirrorV, head: Pos, args: MotionArgs, state: vimState): Pos {
  // After $, this column is Infinity: the cursor stays at the end of each line.
  if (!vertical(this as Motions, state)) state.lastHPos = head.ch;
  const distance = args.repeat + (args.repeatOffset ?? 0);
  const line = Math.max(cm.firstLine(), Math.min(cm.lastLine(), head.line + (args.forward ? distance : -distance)));
  if (args.toFirstChar) state.lastHPos = Math.max(0, cm.getLine(line).search(/\S/));
  const target = new CodeMirror.Pos(line, state.lastHPos);
  state.lastHSPos = cm.charCoords(target, 'div').left;
  return target;
}

function byDisplayLines(this: unknown, cm: CodeMirrorV, head: Pos, args: MotionArgs, state: vimState): Pos {
  if (!vertical(this as Motions, state)) state.lastHSPos = cm.charCoords(head, 'div').left;
  const step = args.forward ? 1 : -1;
  let at = head;
  for (let i = 0; i < args.repeat; i++) {
    const next: Pos & { hitSide?: boolean } = cm.findPosV(at, step, 'line', state.lastHSPos);
    if (next.hitSide) break;
    at = Math.abs(next.line - at.line) > 1 ? new CodeMirror.Pos(at.line + step, Math.min(at.ch, cm.getLine(at.line + step).length)) : next;
  }
  state.lastHPos = at.ch;
  return at;
}

Vim.defineMotion('moveByLines', byLines);
Vim.defineMotion('moveByDisplayLines', byDisplayLines);

const hostOf = (cm: { cm6: EditorView }) => cm.cm6.state.facet(vimHost);
// Vim still has to put the cursor back after a command, so the editor cannot close during one.
const close = (cm: { cm6: EditorView }) => {
  const host = hostOf(cm);
  setTimeout(() => host?.close());
};
const saveAndClose = (cm: { cm6: EditorView }) => {
  hostOf(cm)?.save();
  close(cm);
};
Vim.defineEx('write', 'w', (cm) => hostOf(cm)?.save());
Vim.defineEx('quit', 'q', close);
Vim.defineEx('wq', 'wq', saveAndClose);
Vim.defineEx('xit', 'x', saveAndClose);

/** Suggestions belong to writing, so they go away with insert mode. */
const closeSuggestions = ViewPlugin.define((view) => {
  const cm = getCM(view);
  const changed = () => void (isCommanding(view) && closeCompletion(view));
  cm?.on('vim-mode-change', changed);
  return { destroy: () => cm?.off('vim-mode-change', changed) };
});

const extension: Extension = [
  // Vim must see a key before the other keymaps do.
  Prec.high([vim({ status: true }), closeSuggestions]),
  // Keys Vim has no command for would otherwise still change the text.
  Prec.highest(
    keymap.of([
      { key: 'Tab', run: isCommanding, shift: isCommanding },
      { key: 'Enter', run: isCommanding, shift: isCommanding },
    ]),
  ),
];

const slot = new Compartment();
const none: Extension = [];
const contents = (on: boolean) => (on ? extension : none);

/** Goes into an editor's extensions when it is made. */
export const vimKeys = (on: boolean): Extension => slot.of(contents(on));

/** Turns Vim keys on or off in an open editor. */
export function setVimKeys(view: EditorView, on: boolean): void {
  if (slot.get(view.state) !== contents(on)) view.dispatch({ effects: slot.reconfigure(contents(on)) });
}
