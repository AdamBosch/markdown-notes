import { Vim } from '@replit/codemirror-vim';

/*
 * Lets y, d, c, x and p use the normal clipboard, like `set clipboard=unnamedplus` in Vim.
 *
 * Reading the clipboard takes a moment, but p, a macro or a repeat with . needs the text at once.
 * So the clipboard is read ahead into the register p uses, whenever it can have changed.
 */

/** Counts what Vim has copied, so a reading that began before that is not used after it. */
let copies = 0;
let on = false;

const registers = Vim.getRegisterController();
const pushText = registers.pushText;
registers.pushText = function (name, operator, text, linewise, blockwise) {
  const { unnamedRegister } = this;
  const before = { text: unnamedRegister.toString(), linewise: unnamedRegister.linewise, blockwise: unnamedRegister.blockwise };
  pushText.call(this, name, operator, text, linewise, blockwise);
  if (!on || name === '_') return;
  if (name && name !== '+' && this.isValidRegister(name)) {
    // `"ay` copies to a only, so p still pastes the clipboard.
    unnamedRegister.setText(before.text, before.linewise, before.blockwise);
    return;
  }
  copies++;
  // `"+y` has already been written.
  if (name !== '+') navigator.clipboard.writeText(unnamedRegister.toString()).catch((error) => console.error('Copying failed:', error));
};

async function readAhead(): Promise<void> {
  // The clipboard can be read only while the window has focus. Gaining focus reads it again.
  if (!document.hasFocus()) return;
  const started = copies;
  const text = (await navigator.clipboard.readText().catch(() => '')).replace(/\r\n?/g, '\n');
  const { unnamedRegister } = registers;
  // For its own text, Vim also knows if it was a block.
  if (!on || !text || started !== copies || text === unnamedRegister.toString()) return;
  unnamedRegister.setText(text, text.endsWith('\n'));
}

/** Starts sharing the clipboard. The returned function stops it. */
export function shareClipboard(): () => void {
  on = true;
  const read = () => void readAhead();
  // The clipboard has the new text only after this event.
  const copied = () => void setTimeout(read);
  read();
  addEventListener('focus', read);
  addEventListener('copy', copied);
  addEventListener('cut', copied);
  return () => {
    on = false;
    removeEventListener('focus', read);
    removeEventListener('copy', copied);
    removeEventListener('cut', copied);
  };
}
