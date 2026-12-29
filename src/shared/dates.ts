/*
 * Days are written YYYY-MM-DD and times HH:MM, as in the files. They have no time zone: an entry
 * at 10:00 stays at 10:00. UTC is used only to count days, because it has no clock changes.
 */

const DAY = 86_400_000;
const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (time: number) => new Date(time).toISOString().slice(0, 10);

export const isDate = (text: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(toUtc(text)) && fromUtc(toUtc(text)) === text;

const two = (n: number) => String(n).padStart(2, '0');
export const dayOf = (now: Date) => `${String(now.getFullYear()).padStart(4, '0')}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
export const addDays = (day: string, count: number) => fromUtc(toUtc(day) + count * DAY);

/** The same day in another month, or that month's last day if it is shorter. */
export function addMonths(day: string, count: number): string {
  const date = new Date(toUtc(day));
  const wanted = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(wanted, last));
  return fromUtc(date.getTime());
}

/** `firstDay` is 1 for Monday to 7 for Sunday. */
export function startOfWeek(day: string, firstDay: number): string {
  const weekday = new Date(toUtc(day)).getUTCDay();
  return addDays(day, -((weekday - firstDay + 7) % 7));
}

export const daysFrom = (day: string, count: number) => Array.from({ length: count }, (_, i) => addDays(day, i));

/** Every day of the weeks that a month touches. */
export function monthDays(day: string, firstDay: number): string[] {
  const first = startOfWeek(`${day.slice(0, 7)}-01`, firstDay);
  const last = addDays(addMonths(`${day.slice(0, 7)}-01`, 1), -1);
  const days: string[] = [];
  for (let start = first; start <= last; start = addDays(start, 7)) days.push(...daysFrom(start, 7));
  return days;
}

/** The first day of the week where this computer's language is spoken. */
export function firstDayOfWeek(locale: string): number {
  try {
    const info = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?(): { firstDay: number } };
    return info.getWeekInfo?.().firstDay ?? 1;
  } catch {
    return 1;
  }
}

export const formatDay = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(toUtc(day));

export const toMinutes = (time: string) => +time.slice(0, 2) * 60 + +time.slice(3, 5);
/** Past midnight it starts again from 00:00. */
export const toTime = (minutes: number) => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
