import { useState } from 'react';
import type { Entry } from '../../shared/calendar';
import { daysFrom, formatDay, monthDays } from '../../shared/dates';
import { dropEntries, type EntryActions, EntryItem } from './EntryItem';
import { byTime } from './layout';

export interface ViewProps {
  /** Any day of the month or week to show. */
  day: string;
  today: string;
  firstDay: number;
  entries: Entry[];
  actions: EntryActions;
}

export function MonthView({ day, today, firstDay, entries, actions }: ViewProps) {
  const [target, setTarget] = useState<string | null>(null);
  const days = monthDays(day, firstDay);
  return (
    <div className="month">
      <div className="weekdays" aria-hidden="true">
        {daysFrom(days[0], 7).map((one) => (
          <span key={one}>{formatDay(one, { weekday: 'short' })}</span>
        ))}
      </div>
      <div className="days">
        {days.map((one) => (
          <section
            key={one}
            className={['day', one.slice(0, 7) !== day.slice(0, 7) && 'other', one === today && 'today', one === target && 'drop'].filter(Boolean).join(' ')}
            aria-label={formatDay(one, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            onClick={() => actions.add(one)}
            {...dropEntries(
              (is) => setTarget(is ? one : null),
              (path) => {
                const entry = entries.find((entry) => entry.path === path);
                if (entry && entry.date !== one) actions.change(entry, { date: one });
              },
            )}
          >
            <button className="number" aria-label={`Add on ${formatDay(one, { day: 'numeric', month: 'long' })}`}>
              {Number(one.slice(8))}
            </button>
            <div className="entries">
              {entries
                .filter(({ date }) => date === one)
                .sort(byTime)
                .map((entry) => (
                  <EntryItem key={entry.path} entry={entry} actions={actions} />
                ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
