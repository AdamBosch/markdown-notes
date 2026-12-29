import { type MouseEvent, useEffect, useRef, useState } from 'react';
import { daysFrom, formatDay, startOfWeek, toMinutes, toTime } from '../../shared/dates';
import { dropEntries, EntryItem, movedTo, showTime } from './EntryItem';
import { byTime, placeDay } from './layout';
import type { ViewProps } from './MonthView';

/** Pixels for one hour. */
const HOUR = 48;
const OPENS_AT = 7;
const LAST = 24 * 60 - 15;

const minutesAt = (event: MouseEvent, step: number, above = 0) => {
  const y = event.clientY - event.currentTarget.getBoundingClientRect().top - above;
  return Math.max(0, Math.min(LAST, Math.floor((y / HOUR) * 60 / step) * step));
};

export function WeekView({ day, today, now, firstDay, entries, actions }: ViewProps & { /** HH:MM */ now: string }) {
  const [target, setTarget] = useState<string | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const days = daysFrom(startOfWeek(day, firstDay), 7);
  const find = (path: string) => entries.find((entry) => entry.path === path);
  const isTarget = (id: string) => (target === id ? ' drop' : '');

  // A hidden tab loses its place, and cannot be scrolled until it shows.
  useEffect(() => {
    const element = view.current!;
    let place = OPENS_AT * HOUR;
    let shown = false;
    const remember = () => element.clientHeight && shown && (place = element.scrollTop);
    const observer = new ResizeObserver(() => {
      const visible = element.clientHeight > 0;
      if (visible && !shown) element.scrollTop = place;
      shown = visible;
    });
    observer.observe(element);
    element.addEventListener('scroll', remember);
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', remember);
    };
  }, []);

  return (
    <div className="week" ref={view}>
      <div className="week-top">
        <span className="corner">All day</span>
        {days.map((one) => (
          <section
            key={one}
            className={`all-day${one === today ? ' today' : ''}${isTarget(one)}`}
            aria-label={`${formatDay(one, { weekday: 'long', day: 'numeric', month: 'long' })}, all day`}
            onClick={() => actions.add(one)}
            {...dropEntries(
              (is) => setTarget(is ? one : null),
              (path) => {
                const entry = find(path);
                if (entry && (entry.date !== one || entry.start)) actions.change(entry, movedTo(entry, one, ''));
              },
            )}
          >
            <button className="number" aria-label={`Add on ${formatDay(one, { day: 'numeric', month: 'long' })}`}>
              {formatDay(one, { weekday: 'short' })} <b>{Number(one.slice(8))}</b>
            </button>
            <div className="entries">
              {entries
                .filter(({ date, start }) => date === one && !start)
                .sort(byTime)
                .map((entry) => (
                  <EntryItem key={entry.path} entry={entry} actions={actions} />
                ))}
            </div>
          </section>
        ))}
      </div>
      <div className="week-hours" style={{ height: 24 * HOUR, backgroundSize: `100% ${HOUR}px` }}>
        <div className="hours" aria-hidden="true">
          {Array.from({ length: 23 }, (_, i) => (
            <span key={i} style={{ top: (i + 1) * HOUR }}>
              {showTime(toTime((i + 1) * 60))}
            </span>
          ))}
        </div>
        {days.map((one) => (
          <section
            key={one}
            className={`times${one === today ? ' today' : ''}${isTarget(`${one}T`)}`}
            aria-label={`${formatDay(one, { weekday: 'long', day: 'numeric', month: 'long' })}, by hour`}
            onClick={(event) => actions.add(one, toTime(minutesAt(event, 30)))}
            {...dropEntries(
              (is) => setTarget(is ? `${one}T` : null),
              (path, grabbed, event) => {
                const entry = find(path);
                // Half a step more, so that it lands on the nearest quarter of an hour.
                const start = toTime(minutesAt(event, 15, grabbed - HOUR / 8));
                if (entry && (entry.date !== one || entry.start !== start)) actions.change(entry, movedTo(entry, one, start));
              },
            )}
          >
            {placeDay(entries.filter(({ date }) => date === one)).map(({ entry, top, length, column, columns }) => (
              <EntryItem
                key={entry.path}
                entry={entry}
                actions={actions}
                detailed
                style={{
                  top: (top / 60) * HOUR,
                  height: (length / 60) * HOUR - 1,
                  left: `${(column / columns) * 100}%`,
                  width: `calc(${100 / columns}% - 2px)`,
                }}
              />
            ))}
            {one === today && <div className="now" style={{ top: (toMinutes(now) / 60) * HOUR }} />}
          </section>
        ))}
      </div>
    </div>
  );
}
