/** Paths are always relative to the notes folder and use forward slashes. */
export interface TreeNode {
  name: string;
  path: string;
  kind: 'folder' | 'note' | 'image' | 'pdf';
  children?: TreeNode[];
}

export interface NoteContent {
  text: string;
  /** Identifies the exact bytes on disk, so a save can tell if someone else changed them. */
  hash: string;
}

export type WriteResult = { ok: true; hash: string } | { ok: false; reason: 'changed' | 'deleted' };

export interface SearchHit {
  path: string;
  /** Lines are counted from 1. Empty when only the name matched. */
  lines: { line: number; text: string }[];
  /** How many further lines match, when not all are listed. */
  more?: number;
}

/** A search stops at this many notes. */
export const MAX_SEARCH_FILES = 100;

export interface AppState {
  folder: string | null;
  layout: unknown;
  wordSuggestions: boolean;
  vimKeys: boolean;
  /** Whether y, d and p of the Vim keys use the normal clipboard. */
  vimClipboard: boolean;
}

/** One line of the menu bar, or one of its menus. */
export interface MenuEntry {
  id: string;
  label: string;
  type: 'normal' | 'separator' | 'submenu' | 'checkbox' | 'radio' | 'header' | 'palette';
  checked: boolean;
  /** As shown to the person, such as Ctrl+N. */
  shortcut: string;
  /** Opens a menu together with Alt. */
  mnemonic: string;
  submenu?: MenuEntry[];
}

export type Command =
  | 'new-note'
  | 'new-folder'
  | 'quick-open'
  | 'search'
  | 'calendar'
  | 'open-right'
  | 'open-left'
  | 'close-tab'
  | 'toggle-sidebar';

export type AppEvent =
  | { type: 'command'; command: Command }
  | { type: 'state'; state: AppState }
  | { type: 'tree-changed' }
  | { type: 'file-changed'; path: string }
  | { type: 'file-removed'; path: string }
  | { type: 'closing' };

export interface NotesApi {
  getState(): Promise<AppState>;
  chooseFolder(): Promise<void>;
  /** `folder` is the notes folder the layout belongs to, because another one may have been opened since. */
  saveLayout(folder: string, layout: unknown): Promise<void>;
  tree(): Promise<TreeNode[]>;
  read(path: string): Promise<NoteContent>;
  /** `baseHash` is the version the edits started from. Pass null to overwrite whatever is there. */
  write(path: string, text: string, baseHash: string | null): Promise<WriteResult>;
  createNote(folder: string, name: string): Promise<string>;
  createFolder(folder: string, name: string): Promise<string>;
  /** Moves or renames a note or folder. Fails if something is already there. */
  move(from: string, to: string): Promise<void>;
  /** Every note that may contain links, with its saved text. */
  linkingNotes(): Promise<{ path: string; text: string }[]>;
  /** Every note in the Calendar folder, with its saved text. */
  calendarNotes(): Promise<{ path: string; text: string }[]>;
  /** Every tag in the notes without its #, most used first. */
  tags(): Promise<string[]>;
  trash(path: string): Promise<void>;
  /** `tag:#name` finds a tag. Anything else is looked for as text. */
  search(query: string): Promise<SearchHit[]>;
  words(): Promise<string[]>;
  saveImage(name: string, bytes: Uint8Array): Promise<string>;
  openPdf(path: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** What the menu bar holds. Empty where the system shows it, as on a Mac. */
  menu(): Promise<MenuEntry[]>;
  runMenuItem(id: string): Promise<void>;
  /** Answers a `closing` event with the names of notes that could not be saved. */
  readyToClose(unsaved: string[]): Promise<void>;
  onEvent(listener: (event: AppEvent) => void): () => void;
}
