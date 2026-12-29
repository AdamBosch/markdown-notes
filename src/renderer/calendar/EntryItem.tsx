import type { CSSProperties, DragEvent } from 'react';
import type { Entry, EntryFields } from '../../shared/calendar';
import { toMinutes, toTime } from '../../shared/dates';

const DRAG_TYPE = 'application/x-calendar-entry';

const clock = new Intl.DateTimeFormat(navigator.language, { hour: 'numeric', minute: '2-digit' }).resolvedOptions();
/** A time the way this computer writes it: 14:30 or 2:30 pm. */
export function showTime(time: string): string {
  if (!clock.hour12) return time;
  const minutes = toMinutes(time);
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}${minutes % 60 ? time.slice(2) : ''} ${hour < 12 ? 'am' : 'pm'}`;
}

export const timesOf = ({ start, end }: Pick<Entry, 'start' | 'end'>) =>
  start && end ? `${showTime(start)} – ${showTime(end)}` : start && showTime(start);

export interface EntryActions {
  edit(entry: Entry): void;
  change(entry: Entry, fields: Partial<EntryFields>): void;
  add(date: string, start?: string): void;
}

interface Props {
  entry: Entry;
  actions: EntryActions;
  /** Also shows the place and tags, where there is room. */
  detailed?: boolean;
  style?: CSSProperties;
}

/** One event or task. It can be dragged, and a task can be ticked off. */
export function EntryItem({ entry, actions, detailed = false, style }: Props) {
  const { title, kind, done, start, location, allTags } = entry;
  const tags = allTags.map((tag) => `#${tag}`).join(' ');
  return (
    <div
      className={['entry', kind, done && 'done', start && 'timed'].filter(Boolean).join(' ')}
      style={style}
      title={[title, timesOf(entry), location, tags].filter(Boolean).join('\n')}
      draggable
      onDragStart={(event) => {
        const grabbed = event.clientY - event.currentTarget.getBoundingClientRect().top;
        event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ path: entry.path, grabbed: start && detailed ? grabbed : 0 }));
        event.dataTransfer.effectAllowed = 'move';
      }}
      onClick={(event) => event.stopPropagation()}
    >
      {kind === 'task' && (
        <input type="checkbox" aria-label={`Done: ${title}`} checked={done} onChange={() => actions.change(entry, { done: !done })} />
      )}
      <button onClick={() => actions.edit(entry)}>
        {start && !detailed && <span className="time">{showTime(start)} </span>}
        <span className="entry-title">{title}</span>
        {start && detailed && <span className="time">{timesOf(entry)}</span>}
        {detailed && location && <span className="place">{location}</span>}
        {detailed && tags && <span className="tags">{tags}</span>}
      </button>
    </div>
  );
}

/** Lets entries be dropped on an element. `drop` also gets how far below its top edge the entry was held. */
export const dropEntries = (over: (is: boolean) => void, drop: (path: string, grabbed: number, event: DragEvent) => void) => ({
  onDragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    over(true);
  },
  onDragLeave: () => over(false),
  onDrop(event: DragEvent) {
    const data = event.dataTransfer.getData(DRAG_TYPE);
    if (!data) return;
    event.preventDefault();
    event.stopPropagation();
    over(false);
    const { path, grabbed } = JSON.parse(data) as { path: string; grabbed: number };
    drop(path, grabbed, event);
  },
});

/** The fields that move an entry to another time and keep its length. */
export function movedTo(entry: Entry, date: string, start: string): Partial<EntryFields> {
  if (!start || !entry.start || !entry.end) return { date, start, end: '' };
  const length = (toMinutes(entry.end) - toMinutes(entry.start) + 24 * 60) % (24 * 60);
  return { date, start, end: toTime(toMinutes(start) + length) };
}
