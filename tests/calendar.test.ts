import { describe, expect, it } from 'vitest';
import { type EntryFields, entryChanges, fileNameFor, readEntry } from '../src/shared/calendar';
import { addDays, addMonths, isDate, monthDays, startOfWeek, toTime } from '../src/shared/dates';
import type { TextChange } from '../src/shared/frontmatter';

const apply = (text: string, changes: TextChange[]) =>
  changes.reduceRight((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text);
const PATH = 'Calendar/Dentist.md';
const fields = (extra: Partial<EntryFields> = {}): EntryFields => ({
  title: 'Dentist', kind: 'event', done: false, date: '2026-12-29', start: '', end: '', location: '', tags: [], ...extra,
});
const save = (text: string, extra: Partial<EntryFields>, path = PATH) => apply(text, entryChanges(path, text, fields(extra)));

describe('entries as notes', () => {
  it('writes only what is filled in', () => {
    expect(save('', {})).toBe('---\ndate: 2026-12-29\n---\n\n');
    expect(save('', { start: '10:00', end: '11:30', location: 'Room 4: left', tags: ['work', 'work/visit'] })).toBe(
      '---\ndate: 2026-12-29\nstartTime: 10:00\nendTime: 11:30\nlocation: "Room 4: left"\ntags:\n  - work\n  - work/visit\n---\n\n',
    );
    expect(save('', { kind: 'task' })).toBe('---\ndate: 2026-12-29\ndone: false\n---\n\n');
    expect(save('', { title: 'Q&A: part 2' }, 'Calendar/Q&A part 2.md')).toContain('title: "Q&A: part 2"');
  });

  it.each<Partial<EntryFields>>([
    {},
    { title: '2026', location: 'no', start: '09:05' },
    { title: '# "odd" \\ title', location: "- it's: [here] # yes", tags: ['a', 'b/c', 'été'], kind: 'task', done: true },
    { start: '22:00', end: '01:00' },
  ])('reads back %j', (extra) => {
    expect(readEntry(PATH, save('', extra))).toMatchObject(fields(extra));
  });

  const OWN = '---\n# mine\nid: 202612290730123456789\ndate: 2026-12-29 # moved once\naliases: [ a,  b ]\ntags: [home,   "x"]\ndone:\nlocation: >-\n  a long\n  place\nstartTime: 9:30\n---\n# Text\n\ndate: stays #body\n';
  it('leaves everything else in the note as it was', () => {
    const now = readEntry(PATH, OWN)!;
    expect(now).toMatchObject({ kind: 'task', done: false, start: '09:30', location: 'a long place', tags: ['home', 'x'], allTags: ['home', 'x', 'body'] });
    expect(entryChanges(PATH, OWN, now)).toEqual([]);
    expect(save(OWN, { ...now, date: '2027-01-02' })).toBe(OWN.replace('2026-12-29', '2027-01-02'));
    expect(save(OWN, { ...now, done: true })).toBe(OWN.replace('done:\n', 'done: true\n'));
    expect(save(OWN, { ...now, location: '' })).toBe(OWN.replace('location: >-\n  a long\n  place\n', ''));
    expect(save(OWN, { ...now, tags: [], kind: 'event' })).toBe(OWN.replace('tags: [home,   "x"]\ndone:\n', ''));
    expect(save(OWN, { ...now, tags: ['y'] })).toBe(OWN.replace('tags: [home,   "x"]', 'tags:\n  - y'));
    const list = '---\ntags:\n- a\n- b\ndate: 2026-12-29\n---';
    expect(save(list, { tags: ['a'] })).toBe('---\ntags:\n  - a\ndate: 2026-12-29\n---');
    expect(save(list, { tags: ['a', 'b'], end: '10:00', start: '09:00' })).toBe('---\ntags:\n- a\n- b\ndate: 2026-12-29\nstartTime: 09:00\nendTime: 10:00\n---');
  });

  it('adds settings above text that has none', () => {
    expect(save('Hello\n---\n', {})).toBe('---\ndate: 2026-12-29\n---\nHello\n---\n');
  });

  it('ignores notes without a date, and refuses settings it cannot read', () => {
    expect(readEntry(PATH, 'text')).toBeNull();
    expect(readEntry(PATH, '---\ntags: a\n---')).toBeNull();
    expect(() => readEntry(PATH, '---\ndate: tomorrow\n---')).toThrow('tomorrow');
    expect(() => readEntry(PATH, '---\ndate: 2026-02-30\n---')).toThrow('2026-02-30');
    expect(() => readEntry(PATH, '---\ndate: 2026-12-29\nstartTime: 25:00\n---')).toThrow('25:00');
    const broken = '---\ndate: 2026-12-29\nlocation: a: b: c\n---\n';
    expect(() => readEntry(PATH, broken)).toThrow();
    expect(() => entryChanges(PATH, broken, fields())).toThrow();
  });

  it('makes file names that the notes folder accepts', () => {
    expect(fileNameFor('Q&A: part 2 / #3?')).toBe('Q&A part 2 3');
    expect(fileNameFor('.hidden')).toBe('hidden');
    expect(fileNameFor('???')).toBe('Untitled');
    expect(Buffer.byteLength(fileNameFor('😀'.repeat(200)))).toBeLessThan(255);
  });
});

describe('days', () => {
  it('counts across months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-01-31', -2)).toBe('2026-11-30');
    expect(isDate('2027-02-29')).toBe(false);
    expect(toTime(24 * 60 + 30)).toBe('00:30');
  });
  it('fills whole weeks around a month', () => {
    expect(startOfWeek('2026-12-29', 1)).toBe('2026-12-28');
    expect(startOfWeek('2026-12-29', 7)).toBe('2026-12-27');
    const days = monthDays('2026-12-29', 1);
    expect([days.length, days[0], days.at(-1)]).toEqual([35, '2026-11-30', '2027-01-03']);
    expect(monthDays('2027-02-10', 1)).toHaveLength(28);
  });
});
