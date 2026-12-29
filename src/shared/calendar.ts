import { findFrontmatter, frontmatterChanges, readFrontmatter, type TextChange } from './frontmatter';
import { isDate } from './dates';
import { tagsIn, toTags } from './tags';

/*
 * What is on the calendar. Each entry is a note in the Calendar folder with these settings at the top:
 *
 *   date: 2026-12-29
 *   startTime: 10:00     left out for the whole day
 *   endTime: 11:30       earlier than startTime when it ends the next day
 *   location: Room 4
 *   tags:
 *     - work
 *   done: false          only tasks have this
 *   title: Q&A: part 2   only when the file cannot have this name
 */

export const CALENDAR_FOLDER = 'Calendar';
export const isInCalendar = (path: string) => path.startsWith(`${CALENDAR_FOLDER}/`);

/** What a person fills in. */
export interface EntryFields {
  title: string;
  kind: 'event' | 'task';
  done: boolean;
  date: string;
  /** HH:MM, or empty. */
  start: string;
  end: string;
  location: string;
  tags: string[];
}

export interface Entry extends EntryFields {
  path: string;
  /** Also those in the note's text, which `tags` leaves out. */
  allTags: string[];
}

const stemOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
const textOf = (value: unknown) => (value === null || value === undefined || typeof value === 'object' ? '' : String(value).trim());

function readTime(value: unknown, name: string): string {
  const text = textOf(value);
  if (!text) return '';
  const match = /^(\d{1,2}):(\d{2})(:\d{2})?$/.exec(text);
  if (!match || +match[1] > 23 || +match[2] > 59) throw new Error(`${name} "${text}" is not a time such as 09:30.`);
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

/** Null if the note has no date. Throws if its settings make no sense. */
export function readEntry(path: string, text: string): Entry | null {
  const settings = readFrontmatter(text);
  const date = textOf(settings.date);
  if (!date) return null;
  if (!isDate(date)) throw new Error(`date "${date}" is not a day such as 2026-12-29.`);
  const start = readTime(settings.startTime, 'startTime');
  const end = start && readTime(settings.endTime, 'endTime');
  const tags = toTags([settings.tags, settings.tag].flat());
  return {
    path,
    title: textOf(settings.title) || stemOf(path),
    kind: 'done' in settings ? 'task' : 'event',
    done: !/^(false|no|)$/i.test(textOf(settings.done)),
    date,
    start,
    end: end === start ? '' : end,
    location: textOf(settings.location),
    tags,
    allTags: toTags([...tags, ...tagsIn(text).map(({ name }) => name)]),
  };
}

/**
 * The edits that give a note these fields. Only settings with a new value are touched.
 * `path` is where the note will be once the edits are made.
 */
export function entryChanges(path: string, text: string, fields: EntryFields): TextChange[] {
  // This also refuses notes whose settings cannot be read, instead of damaging them.
  const settings = readFrontmatter(text);
  const values: Record<string, unknown> = {};
  const set = (key: string, current: string, wanted: string) => {
    if (current !== wanted) values[key] = wanted || undefined;
  };
  const time = (key: string) => {
    try {
      return readTime(settings[key], key);
    } catch {
      return textOf(settings[key]);
    }
  };

  const { title } = fields;
  if (title !== (textOf(settings.title) || stemOf(path))) values.title = title === stemOf(path) ? undefined : title;
  set('date', textOf(settings.date), fields.date);
  set('startTime', time('startTime'), fields.start);
  set('endTime', time('endTime'), fields.start && fields.end !== fields.start ? fields.end : '');
  set('location', textOf(settings.location), fields.location);
  const tags = toTags([settings.tags, settings.tag].flat());
  if (tags.join() !== fields.tags.join()) {
    values.tags = fields.tags.length ? fields.tags : undefined;
    if ('tag' in settings) values.tag = undefined;
  }
  if (fields.kind === 'event') {
    if ('done' in settings) values.done = undefined;
  } else if (!('done' in settings) || !/^(false|no|)$/i.test(textOf(settings.done)) !== fields.done) {
    values.done = fields.done;
  }
  for (const key of Object.keys(values)) if (values[key] === undefined && !(key in settings)) delete values[key];

  const changes = frontmatterChanges(text, values);
  // A blank line keeps what is written next apart from the settings.
  if (!findFrontmatter(text) && !text.trim() && changes.length) changes[0].insert += '\n';
  return changes;
}

/** A file name for a title, without the characters that names cannot have. */
export function fileNameFor(title: string): string {
  const name = title
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+\s*/, '');
  // Systems allow 255 bytes, and one letter can take four.
  return [...name].slice(0, 60).join('').trim() || 'Untitled';
}
