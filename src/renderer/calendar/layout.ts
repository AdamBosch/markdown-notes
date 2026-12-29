import type { Entry } from '../../shared/calendar';
import { toMinutes } from '../../shared/dates';

const DAY_END = 24 * 60;
/** How long an entry without an end is drawn, in minutes. */
const DEFAULT_LENGTH = { event: 60, task: 30 };
/** Shorter entries are drawn this long, so their title fits. */
const SHORTEST = 25;

export interface Placed {
  entry: Entry;
  /** Minutes from midnight. */
  top: number;
  length: number;
  /** Entries at the same time stand side by side: this is number `column` of `columns`. */
  column: number;
  columns: number;
}

/** Whole-day entries first, then by time. */
export const byTime = (a: Entry, b: Entry) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title);

/** Works out where the timed entries of one day go. */
export function placeDay(entries: readonly Entry[]): Placed[] {
  const placed = entries
    .filter((entry) => entry.start)
    .sort(byTime)
    .map((entry): Placed => {
      const start = toMinutes(entry.start);
      const end = entry.end ? toMinutes(entry.end) : start + DEFAULT_LENGTH[entry.kind];
      // One that ends the next day is drawn until midnight.
      const length = Math.min(end < start ? DAY_END : end, DAY_END) - start;
      const top = Math.min(start, DAY_END - SHORTEST);
      return { entry, top, length: Math.max(length, SHORTEST), column: 0, columns: 1 };
    });

  let group: Placed[] = [];
  let groupEnd = 0;
  const finish = () => {
    const columns = Math.max(0, ...group.map(({ column }) => column)) + 1;
    for (const one of group) one.columns = columns;
    group = [];
  };
  for (const one of placed) {
    if (one.top >= groupEnd) finish();
    const taken = new Set(group.filter((other) => other.top + other.length > one.top).map(({ column }) => column));
    while (taken.has(one.column)) one.column++;
    group.push(one);
    groupEnd = group.length === 1 ? one.top + one.length : Math.max(groupEnd, one.top + one.length);
  }
  finish();
  return placed;
}
