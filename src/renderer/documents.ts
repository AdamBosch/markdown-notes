import { Annotation, type ChangeSpec, ChangeSet, EditorState, type Extension, Text, Transaction, type TransactionSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { noteExtensions } from '../editor/extensions';
import type { NotesApi } from '../shared/api';
import { type LinkIndex, linkChanges } from './links';

const SAVE_DELAY = 400;
/** Marks a change that came from another pane or from disk, so it is not passed on again. */
const fromElsewhere = Annotation.define<boolean>();

const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
export { message as errorMessage };

/**
 * One open note. Every pane showing it shares this object, so an edit in one appears in the
 * others, and there is a single place that saves.
 */
export class NoteDocument {
  text: Text = Text.empty;
  /** Set when the file on disk no longer matches what these edits started from. */
  problem: 'changed' | 'deleted' | null = null;
  /** Set when the last save failed. */
  error: string | null = null;

  private savedText: Text = Text.empty;
  private hash = '';
  private views = new Set<EditorView>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | null = null;
  private paused = false;

  constructor(public path: string, private api: NotesApi) {}

  get dirty(): boolean {
    return !this.text.eq(this.savedText);
  }

  async load(): Promise<void> {
    const { text, hash } = await this.api.read(this.path);
    this.text = this.savedText = Text.of(text.split('\n'));
    this.hash = hash;
  }

  createView(parent: HTMLElement, extra: Extension = []): EditorView {
    const view: EditorView = new EditorView({
      parent,
      state: EditorState.create({ doc: this.text, extensions: [noteExtensions, extra] }),
      dispatchTransactions: (transactions) => this.apply(view, transactions),
    });
    this.views.add(view);
    return view;
  }

  closeView(view: EditorView): void {
    this.views.delete(view);
    view.destroy();
  }

  private apply(view: EditorView, transactions: readonly Transaction[]): void {
    view.update(transactions);
    for (const tr of transactions) {
      if (!tr.docChanged || tr.annotation(fromElsewhere)) continue;
      this.text = tr.newDoc;
      this.changeOthers(view, { changes: tr.changes });
      this.schedule();
    }
  }

  /** Changes the note from outside the editor. It shows in every pane and is saved. */
  edit(changes: ChangeSpec): void {
    const set = ChangeSet.of(changes, this.text.length);
    this.text = set.apply(this.text);
    this.changeOthers(null, { changes: set });
    this.schedule();
  }

  private changeOthers(except: EditorView | null, spec: TransactionSpec): void {
    for (const other of this.views) {
      if (other === except) continue;
      other.dispatch({ ...spec, annotations: [fromElsewhere.of(true), Transaction.addToHistory.of(false)] });
    }
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), SAVE_DELAY);
  }

  /** Saves if needed. With `overwrite`, replaces whatever is on disk. */
  async save(overwrite = false): Promise<void> {
    while (this.saving) await this.saving;
    clearTimeout(this.timer);
    if (this.paused || (!overwrite && (this.problem || !this.dirty))) return;
    const text = this.text;
    this.saving = (async () => {
      try {
        const result = await this.api.write(this.path, text.toString(), overwrite ? null : this.hash);
        this.error = null;
        if (result.ok) {
          this.hash = result.hash;
          this.savedText = text;
          this.problem = null;
        } else {
          this.problem = result.reason;
        }
      } catch (error) {
        this.error = message(error);
      }
    })();
    await this.saving;
    this.saving = null;
    this.notify();
    if (this.dirty && !this.problem && !this.error) this.schedule();
  }

  /** Runs `work` with saving held back, for example while the file is being moved. */
  async whilePaused<T>(work: () => Promise<T>): Promise<T> {
    await this.save();
    this.paused = true;
    try {
      return await work();
    } finally {
      this.paused = false;
      if (this.dirty) this.schedule();
    }
  }

  /** The file changed on disk. Our own saves arrive here too, and match the known hash. */
  async changedOnDisk(): Promise<void> {
    while (this.saving) await this.saving;
    let disk;
    try {
      disk = await this.api.read(this.path);
    } catch {
      // Gone again, or not readable. Saving will report it if it matters.
      return;
    }
    if (this.saving) return this.changedOnDisk();
    if (disk.hash === this.hash) {
      if (this.problem) this.problem = null;
      else return;
    } else {
      const text = Text.of(disk.text.split('\n'));
      if (this.dirty && !text.eq(this.text)) {
        this.problem = 'changed';
      } else {
        this.replaceText(text);
        this.hash = disk.hash;
        this.problem = null;
      }
    }
    this.notify();
    if (this.dirty && !this.problem) this.schedule();
  }

  async removedOnDisk(): Promise<void> {
    while (this.saving) await this.saving;
    if (this.paused) return;
    this.problem = 'deleted';
    this.notify();
  }

  async useDiskVersion(): Promise<void> {
    const disk = await this.api.read(this.path);
    this.replaceText(Text.of(disk.text.split('\n')));
    this.hash = disk.hash;
    this.problem = null;
    this.notify();
  }

  /** Swaps in new text, touching only the part that differs so cursors stay in place. */
  private replaceText(next: Text): void {
    const before = this.text.toString();
    const after = next.toString();
    let start = 0;
    const shortest = Math.min(before.length, after.length);
    while (start < shortest && before[start] === after[start]) start++;
    let end = 0;
    while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    this.text = this.savedText = next;
    if (before !== after) {
      this.changeOthers(null, {
        changes: { from: start, to: before.length - end, insert: after.slice(start, after.length - end) },
      });
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  dispose(): void {
    clearTimeout(this.timer);
  }
}

const within = (path: string, parent: string) => path === parent || path.startsWith(parent + '/');

export interface FileMove {
  from: string;
  to: string;
}

/** All open notes. */
export class Documents {
  private entries = new Map<string, { doc: NoteDocument; loaded: Promise<void>; users: number }>();

  constructor(private api: NotesApi) {}

  /** Each call must be matched by a call to `release`, unless it fails. */
  async open(path: string): Promise<NoteDocument> {
    let entry = this.entries.get(path);
    if (!entry) {
      const doc = new NoteDocument(path, this.api);
      entry = { doc, loaded: doc.load(), users: 0 };
      this.entries.set(path, entry);
    }
    entry.users++;
    try {
      await entry.loaded;
    } catch (error) {
      if (this.entries.get(path) === entry) this.entries.delete(path);
      throw error;
    }
    return entry.doc;
  }

  /** Call when a pane closes. Forgets the note once it is saved and no pane uses it. */
  async release(doc: NoteDocument): Promise<void> {
    const entry = this.entries.get(doc.path);
    if (entry?.doc !== doc) return;
    entry.users--;
    await doc.save();
    if (entry.users === 0 && !doc.dirty) this.forget(doc.path);
  }

  private forget(path: string): void {
    this.entries.get(path)?.doc.dispose();
    this.entries.delete(path);
  }

  private under(path: string): NoteDocument[] {
    return [...this.entries.values()].map((entry) => entry.doc).filter((doc) => within(doc.path, path));
  }

  /** Moves or renames a note or folder, keeping open notes attached to their files. */
  async move(from: string, to: string): Promise<void> {
    const affected = this.under(from);
    await this.pauseAll(affected, async () => {
      await this.api.move(from, to);
      for (const doc of affected) {
        const entry = this.entries.get(doc.path)!;
        this.entries.delete(doc.path);
        doc.path = to + doc.path.slice(from.length);
        this.entries.set(doc.path, entry);
      }
    });
  }

  /**
   * Call after moving files. Changes the links in every note that would no longer lead to the
   * same file, and returns the notes where that failed. No move may be inside another.
   */
  async updateLinks(before: LinkIndex, moves: FileMove[]): Promise<string[]> {
    const moved = (path: string) => {
      const move = moves.find(({ from }) => within(path, from));
      return move ? move.to + path.slice(move.from.length) : path;
    };
    const original = (path: string) => {
      const move = moves.find(({ to }) => within(path, to));
      return move ? move.from + path.slice(move.to.length) : path;
    };
    const after = before.map(moved);
    const changesIn = (path: string, text: string) => linkChanges(text, { before, after, moved, oldPath: original(path), newPath: path });

    // What is open can be newer than what is saved.
    const texts = new Map((await this.api.linkingNotes()).map(({ path, text }) => [path, text]));
    for (const { doc } of this.entries.values()) texts.set(doc.path, doc.text.toString());

    const failed: string[] = [];
    for (const [path, text] of texts) {
      if (changesIn(path, text).length && !(await this.rewrite(path, (now) => changesIn(path, now)))) failed.push(path);
    }
    return failed;
  }

  /** Changes a note that may not be open, and saves it. Fails if that is not possible. */
  async change(path: string, changesIn: (text: string) => ChangeSpec[]): Promise<void> {
    if (!(await this.rewrite(path, changesIn))) {
      throw new Error('The note could not be saved. Open it to see why.');
    }
  }

  private async rewrite(path: string, changesIn: (text: string) => ChangeSpec[]): Promise<boolean> {
    // If another program saves the note in the same moment, start again from its version.
    for (let attempt = 0; attempt < 3; attempt++) {
      const wasOpen = this.entries.has(path);
      let doc: NoteDocument;
      try {
        doc = await this.open(path);
      } catch {
        return false;
      }
      try {
        const changes = changesIn(doc.text.toString());
        if (changes.length) doc.edit(changes);
      } catch (error) {
        await this.release(doc);
        throw error;
      }
      await doc.save();
      // A pane shows this note, or held it before, so its own banner asks what to do.
      const shared = wasOpen || this.entries.get(path)!.users > 1;
      if (!doc.dirty || shared) {
        await this.release(doc);
        return !doc.dirty;
      }
      this.forget(path);
    }
    return false;
  }

  async trash(path: string): Promise<void> {
    const affected = this.under(path);
    await this.pauseAll(affected, async () => {
      await this.api.trash(path);
      for (const doc of affected) this.forget(doc.path);
    });
  }

  private pauseAll(docs: NoteDocument[], work: () => Promise<void>): Promise<void> {
    return docs.reduceRight<() => Promise<void>>((next, doc) => () => doc.whilePaused(next), work)();
  }

  fileChanged(path: string): void {
    void this.entries.get(path)?.doc.changedOnDisk();
  }
  fileRemoved(path: string): void {
    void this.entries.get(path)?.doc.removedOnDisk();
  }

  /** Saves everything and returns the paths that could not be saved. */
  async saveAll(): Promise<string[]> {
    const docs = [...this.entries.values()].map((entry) => entry.doc);
    await Promise.all(docs.map((doc) => doc.save()));
    return docs.filter((doc) => doc.dirty).map((doc) => doc.path);
  }
}
