import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { NotesApi } from '../../shared/api';
import { type Entry, type EntryFields, isInCalendar, readEntry } from '../../shared/calendar';
import { addDays, addMonths, dayOf, daysFrom, firstDayOfWeek, formatDay, startOfWeek, toMinutes, toTime } from '../../shared/dates';
import { tagMatches } from '../../shared/tags';
import { errorMessage } from '../documents';
import { titleOf } from '../workspace';
import { EntryDialog } from './EntryDialog';
import type { EntryActions } from './EntryItem';
import { MonthView } from './MonthView';
import { WeekView } from './WeekView';

/** What the calendar asks the rest of the app to do. */
export interface CalendarHost {
  api: NotesApi;
  create(fields: EntryFields): Promise<void>;
  /** Changes only the fields that are given. */
  update(entry: Entry, fields: Partial<EntryFields>): Promise<void>;
  trash(path: string): void;
  open(path: string): void;
  failed(error: unknown): void;
}
export const CalendarContext = createContext<CalendarHost | null>(null);

const RELOAD_DELAY = 50;
const VIEW = 'calendar-view';
const firstDay = firstDayOfWeek(navigator.language);

interface Problem {
  path: string;
  reason: string;
}
type Read = { text: string; entry: Entry | null; problem: Problem | null };

function read(path: string, text: string): Read {
  try {
    return { text, entry: readEntry(path, text), problem: null };
  } catch (error) {
    return { text, entry: null, problem: { path, reason: errorMessage(error) } };
  }
}

/** The entries in the Calendar folder, kept in step with the files. */
function useEntries({ api, failed }: CalendarHost) {
  const [notes, setNotes] = useState<Read[]>([]);
  const known = useRef(new Map<string, Read>());
  const latest = useRef(0);
  const reload = async () => {
    const request = ++latest.current;
    try {
      const found = await api.calendarNotes();
      if (request !== latest.current) return;
      const next = new Map<string, Read>();
      for (const { path, text } of found) {
        const before = known.current.get(path);
        next.set(path, before?.text === text ? before : read(path, text));
      }
      known.current = next;
      setNotes([...next.values()]);
    } catch (error) {
      failed(error);
    }
  };
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    void reload();
    const stop = api.onEvent((event) => {
      // Moving a whole folder reports only that the tree changed.
      if (event.type !== 'tree-changed' && !('path' in event && isInCalendar(event.path))) return;
      clearTimeout(timer);
      timer = setTimeout(() => void reload(), RELOAD_DELAY);
    });
    return () => {
      latest.current++;
      clearTimeout(timer);
      stop();
    };
  }, []);
  return {
    entries: useMemo(() => notes.flatMap(({ entry }) => entry ?? []), [notes]),
    problems: useMemo(() => notes.flatMap(({ problem }) => problem ?? []), [notes]),
    reload,
  };
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Each value once, ignoring capitals, in alphabetical order. */
function distinct(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) if (value && !seen.has(value.toLowerCase())) seen.set(value.toLowerCase(), value);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** work/lab/early is also in work/lab and in work. */
const withParents = (tag: string) => tag.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));

const changedFields = (before: EntryFields, after: EntryFields): Partial<EntryFields> =>
  Object.fromEntries(Object.entries(after).filter(([name, value]) => String(value) !== String(before[name as keyof EntryFields])));

function titleFor(view: 'month' | 'week', day: string): string {
  if (view === 'month') return formatDay(day, { month: 'long', year: 'numeric' });
  const week = daysFrom(startOfWeek(day, firstDay), 7);
  const [from, to] = [week[0], week[6]];
  const start: Intl.DateTimeFormatOptions = { day: 'numeric' };
  if (from.slice(0, 7) !== to.slice(0, 7)) start.month = 'short';
  if (from.slice(0, 4) !== to.slice(0, 4)) start.year = 'numeric';
  return `${formatDay(from, start)} – ${formatDay(to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

export function CalendarPane() {
  const host = useContext(CalendarContext)!;
  const { entries, problems, reload } = useEntries(host);
  const now = useNow();
  const today = dayOf(now);
  const [day, setDay] = useState(today);
  const [view, setView] = useState<'month' | 'week'>(() => (localStorage.getItem(VIEW) === 'week' ? 'week' : 'month'));
  const [tag, setTag] = useState('');
  const [editing, setEditing] = useState<{ fields: EntryFields; entry: Entry | null } | null>(null);
  const [allTags, setAllTags] = useState<string[]>([]);

  const shown = useMemo(() => (tag ? entries.filter((entry) => entry.allTags.some((one) => tagMatches(one, tag))) : entries), [entries, tag]);
  const tagChoices = distinct([...entries.flatMap((entry) => entry.allTags.flatMap(withParents)), tag]);

  const edit = (fields: EntryFields, entry: Entry | null) => {
    setEditing({ fields, entry });
    // Tags from ordinary notes are suggested too.
    host.api.tags().then(setAllTags, () => setAllTags(tagChoices));
  };
  const actions: EntryActions = {
    edit: (entry) => edit(entry, entry),
    change: (entry, fields) =>
      void host
        .update(entry, fields)
        .catch(host.failed)
        .then(reload),
    add: (date, start = '') =>
      edit(
        // While only one tag shows, an entry without it would disappear at once.
        { title: '', kind: 'event', done: false, date, start, end: start && toTime(toMinutes(start) + 60), location: '', tags: tag ? [tag] : [] },
        null,
      ),
  };
  const step = (count: number) => setDay(view === 'month' ? addMonths(day, count) : addDays(day, count * 7));
  const viewProps = { day, today, firstDay, entries: shown, actions };

  return (
    <div className="pane calendar">
      <header>
        <button onClick={() => setDay(today)}>Today</button>
        <button className="step" aria-label={`Previous ${view}`} onClick={() => step(-1)}>
          ‹
        </button>
        <button className="step" aria-label={`Next ${view}`} onClick={() => step(1)}>
          ›
        </button>
        <h2 aria-live="polite">{titleFor(view, day)}</h2>
        {tagChoices.length > 0 && (
          <select aria-label="Show tag" value={tag} onChange={(event) => setTag(event.target.value)}>
            <option value="">All tags</option>
            {tagChoices.map((one) => (
              <option key={one} value={one}>
                #{one}
              </option>
            ))}
          </select>
        )}
        <div className="views" role="group" aria-label="View">
          {(['month', 'week'] as const).map((one) => (
            <button
              key={one}
              aria-pressed={view === one}
              onClick={() => {
                localStorage.setItem(VIEW, one);
                setView(one);
              }}
            >
              {one === 'month' ? 'Month' : 'Week'}
            </button>
          ))}
        </div>
        <button className="primary" onClick={() => actions.add(today)}>
          New
        </button>
      </header>
      {problems.map(({ path, reason }) => (
        <div className="banner" role="alert" key={path}>
          <span>
            “{titleOf(path)}” is not shown, because the settings at its top cannot be read. {reason}
          </span>
          <button onClick={() => host.open(path)}>Open note</button>
        </div>
      ))}
      {view === 'month' ? <MonthView {...viewProps} /> : <WeekView {...viewProps} now={toTime(now.getHours() * 60 + now.getMinutes())} />}
      {editing && (
        <EntryDialog
          fields={editing.fields}
          isNew={!editing.entry}
          places={distinct(entries.map(({ location }) => location))}
          tags={allTags}
          save={async (fields) => {
            await (editing.entry ? host.update(editing.entry, changedFields(editing.fields, fields)) : host.create(fields));
            await reload();
          }}
          close={() => setEditing(null)}
          openNote={() => {
            setEditing(null);
            host.open(editing.entry!.path);
          }}
          trash={() => {
            setEditing(null);
            host.trash(editing.entry!.path);
          }}
        />
      )}
    </div>
  );
}
