import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { EntryFields } from '../../shared/calendar';
import { tagProblem, toTags } from '../../shared/tags';
import { errorMessage } from '../documents';

interface Props {
  /** What to start from. */
  fields: EntryFields;
  isNew: boolean;
  /** Places and tags used before. */
  places: string[];
  tags: string[];
  save(fields: EntryFields): Promise<void>;
  close(): void;
  openNote(): void;
  trash(): void;
}

/** Adds or changes an event or task. */
export function EntryDialog({ fields, isNew, places, tags, save, close, openNote, trash }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(fields);
  const [tagText, setTagText] = useState(fields.tags.map((tag) => `#${tag}`).join(' '));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (part: Partial<EntryFields>) => setNow((current) => ({ ...current, ...part }));

  useEffect(() => {
    dialog.current!.showModal();
    // Opening it moves to the first control, which is the kind.
    title.current!.focus();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const wanted = { ...now, title: now.title.trim(), location: now.location.trim(), tags: toTags(tagText) };
    if (!wanted.title) return setProblem('Give it a title.');
    const badTag = wanted.tags.map(tagProblem).find(Boolean);
    if (badTag) return setProblem(badTag);
    setSaving(true);
    try {
      await save(wanted);
      close();
    } catch (error) {
      setProblem(errorMessage(error));
      setSaving(false);
    }
  };

  return (
    <dialog className="entry-dialog" ref={dialog} aria-label={isNew ? 'New entry' : 'Edit entry'} onClose={close} onClick={(event) => event.stopPropagation()}>
      <form onSubmit={(event) => void submit(event)}>
        <div className="kinds" role="radiogroup" aria-label="Kind">
          {(['event', 'task'] as const).map((kind) => (
            <label key={kind}>
              <input type="radio" name="kind" checked={now.kind === kind} onChange={() => set({ kind, done: false })} />
              {kind === 'event' ? 'Event' : 'Task'}
            </label>
          ))}
        </div>
        <label>
          Title
          <input ref={title} type="text" required value={now.title} onChange={(event) => set({ title: event.target.value })} />
        </label>
        <div className="when">
          <label>
            Date
            <input type="date" required max="9999-12-31" value={now.date} onChange={(event) => set({ date: event.target.value })} />
          </label>
          <label>
            Start
            <input type="time" value={now.start} onChange={(event) => set({ start: event.target.value })} />
          </label>
          <label>
            End
            <input type="time" disabled={!now.start} value={now.start && now.end} onChange={(event) => set({ end: event.target.value })} />
          </label>
        </div>
        <p className="hint">
          {!now.start ? 'Leave the start empty for the whole day.' : now.end && now.end < now.start ? 'Ends the next day.' : 'The end is optional.'}
        </p>
        <label>
          Location
          <input type="text" list="entry-places" value={now.location} onChange={(event) => set({ location: event.target.value })} />
        </label>
        <datalist id="entry-places">
          {places.map((place) => (
            <option key={place} value={place} />
          ))}
        </datalist>
        <TagInput value={tagText} change={setTagText} known={tags} />
        {now.kind === 'task' && !isNew && (
          <label className="check">
            <input type="checkbox" checked={now.done} onChange={(event) => set({ done: event.target.checked })} />
            Done
          </label>
        )}
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <footer>
          {!isNew && (
            <>
              <button type="button" onClick={openNote}>
                Open note
              </button>
              <button type="button" onClick={trash}>
                Delete
              </button>
            </>
          )}
          <span />
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={saving}>
            {isNew ? 'Add' : 'Save'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

const MAX_SHOWN = 6;

/** Several tags in one line, with suggestions for the one being typed. */
function TagInput({ value, change, known }: { value: string; change(value: string): void; known: string[] }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(-1);
  const typed = /[^\s,#]*$/.exec(value)![0].toLowerCase();
  const used = new Set(toTags(value).map((tag) => tag.toLowerCase()));
  const found = open && typed ? known.filter((tag) => tag.toLowerCase().includes(typed) && !used.has(tag.toLowerCase())).slice(0, MAX_SHOWN) : [];
  const take = (tag: string) => {
    change(`${value.slice(0, value.length - typed.length).replace(/#$/, '')}#${tag} `);
    setSelected(-1);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || !found.length) return;
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step) setSelected(selected < 0 ? (step > 0 ? 0 : found.length - 1) : (selected + step + found.length) % found.length);
    else if (event.key === 'Enter' && found[selected]) take(found[selected]);
    else if (event.key === 'Escape') setOpen(false);
    else return;
    event.preventDefault();
  };

  return (
    <div className="tag-input">
      <label>
        Tags
        <input
          type="text"
          role="combobox"
          aria-expanded={found.length > 0}
          aria-controls="tag-list"
          placeholder="#work #home"
          value={value}
          onChange={(event) => {
            change(event.target.value);
            setSelected(-1);
            setOpen(true);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </label>
      {found.length > 0 && (
        <ul role="listbox" id="tag-list" aria-label="Tags used before">
          {found.map((tag, index) => (
            <li key={tag} role="option" aria-selected={index === selected} onMouseDown={(event) => (event.preventDefault(), take(tag))}>
              #{tag}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
