// Unscheduled: the week's work with no time, as rows on a day's list, everywhere it shows: in Plan today, the sheet the
// phone's strip opens, and above the day and the week on desktop (ToSchedule.tsx, week/Desktop.tsx), where the rows drag
// onto the calendar and run in columns. The tasks come first, each to tick, to place at an open time or to give a day;
// then the practices' sessions, which take a time.

import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { Clock } from '../../../core/clock';
import { addDays, formatMinutes, formatTimeOfDay, formatWeekday, localMinutes, today, weekDates } from '../../../core/dates';
import type { DayBlock, DayListRow } from '../../../core/dayList';
import { whySaid } from '../../../core/setTimes';
import { dayOffer, DRAWN_DAY, fits, GRID } from '../../../core/slots';
import type { Slot, SlotContext, Span } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { SessionRow } from '../../components/day/DayRow';
import { ChooseTime, useOncePress, useWaitingRows } from '../../components/day/useWaitingRows';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { dayName } from '../../components/blocks/describe';
import { Button } from '../../components/ds/Button';
import { useFocusLanding } from '../../components/useFocusLanding';
import { landOn, noDayRows } from '../week/data';
import type { LaneItem } from '../week/data';
import { useWeekActions } from '../week/useWeekActions';

type Times = ReadonlyMap<string, Slot>;
const COLUMN_ROWS = 6;

/**
 * Each one's open time on the day, none overlapping another: the time it had before while that's still open, so the rest
 * hold still as one goes, then in order, each kept clear of those before. A practice takes its own time first.
 * `elsewhere` are the sessions that can't go that day, offered their own days' times. With no day, as for a week's list,
 * each has the best time the week offers it, then the first open one left.
 */
export function dayTimes(items: readonly LaneItem[], ctx: SlotContext, day: LocalDate | null, was: Times, elsewhere: ReadonlySet<string> = new Set()): Times {
  const held: Span[] = [...ctx.placed];
  const c = { ...ctx, placed: held };
  const out = new Map<string, Slot>();
  const open = (s: Slot, x: LaneItem) => fits(s.date, s.start, s.end - s.start, x.work.kind, c);
  const take = (x: LaneItem, { date, start, end }: Slot) => {
    out.set(x.id, { date, start, end });
    held.push({ date, start, end, kind: x.practice ? 'practice' : x.kind === 'one_off' ? 'one_off' : 'project' });
  };
  for (const x of items) {
    const had = was.get(x.id);
    if (had && had.end - had.start === x.length && open(had, x)) take(x, had);
  }
  for (const x of items) {
    if (out.has(x.id)) continue;
    const away = !day || elsewhere.has(x.id);
    const own = (x.practice || away) && x.offers.find((o) => (away || o.date === day) && open(o, x));
    if (own) take(x, own);
    if (own || (x.practice && away)) continue;
    for (const date of day ? [day] : weekDates(ctx.week)) {
      const start = dayOffer(date, x.length, x.work, c);
      if (start === null) continue;
      take(x, { date, start, end: start + x.length });
      break;
    }
  }
  return out;
}

/** The times offered, held from one draw to the next so they stay put (dayTimes). */
export function useDayTimes(items: readonly LaneItem[], ctx: SlotContext | undefined, day: LocalDate | null, elsewhere?: ReadonlySet<string>): Times {
  const was = useRef<Times>(new Map());
  return (was.current = ctx ? dayTimes(items, ctx, day, was.current, elsewhere) : was.current);
}

/** A time offered: '5pm', with its day when that isn't the list's: 'Tue 5pm', or next week 'Mon Nov 9 8am'. */
export const timeSaid = (slot: Slot, day: LocalDate | null, week: LocalDate) =>
  `${slot.date === day ? '' : `${slot.date > addDays(week, 6) ? dayName(slot.date) : formatWeekday(slot.date)} `}${formatTimeOfDay(slot.start)}`;

/** Where Choose a time starts a block: at the time offered, or else on the day, at the next quarter hour from now or 9am. */
export function startOf(x: LaneItem, slot: Slot | undefined, day: LocalDate, clock: Clock): Slot {
  if (slot) return slot;
  const from = day === today(clock) ? Math.ceil(localMinutes(clock.now(), clock.zone()) / GRID) * GRID : 9 * 60;
  const start = Math.min(Math.max(DRAWN_DAY.from, from), DRAWN_DAY.to - x.length);
  return { date: day, start, end: start + x.length };
}

/** The same on another day chosen for it: as near that time as fits there. */
export const startOn = (at: Slot, to: LocalDate | undefined, x: LaneItem, ctx: SlotContext, clock: Clock): Slot =>
  !to || to === at.date ? at : landOn(to, at, x.work.kind, ctx, to === today(clock) ? Math.ceil(localMinutes(clock.now(), clock.zone()) / GRID) * GRID : DRAWN_DAY.from);

/** What a row says beside its name and under it: how long it takes, and why it's here where that's news. */
function rowLines(x: LaneItem, day: LocalDate | null): { meta: string; why: string } {
  if (x.carried?.result === 'partly') return { meta: `${formatMinutes(x.left)} left`, why: x.carried.reason.split(',')[0]! };
  // '45m · Not done Nov 1' and '30m · usually 7am' lead with it, and '2 more this week · 30m each' ends with it.
  const [first, second = ''] = x.line.split(' · ') as [string, string?];
  if (!x.practice) return { meta: first, why: second };
  if (!x.dates) return { meta: second, why: first };
  const on = x.dates.from === day && !x.why ? '' : formatWeekday(x.dates.from);
  return { meta: first, why: [on, x.why ? whySaid(x.why, false) : second].filter(Boolean).join(', ') };
}

export function Unscheduled(props: {
  items: readonly LaneItem[];
  blocks: readonly DayBlock[];
  week: LocalDate;
  /** The day its rows are given: the one shown, or today once that has gone by. Null for the week's, given any day. */
  day: LocalDate | null;
  today: LocalDate;
  times: Times;
  /** The list's heading, where focus goes once nothing is left here. */
  head: RefObject<HTMLElement | null>;
  /** The heading over the practices, a level under the list's. None where the rows run in columns. */
  sub?: 'h3' | 'h4';
  /**
   * In columns, for a list as wide as the page over a calendar: each row its name over its line, with its time and
   * calendar at the end, and six tasks, two lines of them on most windows, before Show more.
   */
  columns?: boolean;
  onChoose(item: LaneItem, day?: LocalDate): void;
  onSession(item: LaneItem): void;
  /** The tag filter, for each row's pills. */
  tags?: CalendarTags;
  /** A press on a row that drags it onto the day, for those that can go there. */
  press?(e: ReactPointerEvent<HTMLElement>, item: LaneItem): void;
}) {
  const { items, day, times, head, press, columns } = props;
  const act = useWeekActions();
  const land = useFocusLanding();
  const { press: once } = useOncePress();
  const box = useRef<HTMLUListElement>(null);
  const tasks = items.filter((x) => x.task);
  const sessions = items.filter((x) => x.practice);
  const of = (row: DayListRow) => tasks.find((x) => x.id === row.task.id);
  const layout = columns ? '' : 'dltimes';
  const waiting = useWaitingRows({
    rows: noDayRows(tasks, props.blocks, day ?? props.today).map((r, i) => {
      const { meta, why } = rowLines(tasks[i]!, day);
      // Its deadline goes on from why it's here: "Not done Nov 3, due Nov 23".
      return { ...r, news: meta, why: why && r.why ? `${why}, ${r.why.charAt(0).toLowerCase()}${r.why.slice(1)}` : why || r.why };
    }),
    day,
    week: props.week,
    today: props.today,
    label: 'Unscheduled tasks',
    tags: props.tags,
    className: layout,
    head,
    ...(columns ? { first: COLUMN_ROWS } : {}),
    ...(press ? { actions: { press: (e, row) => of(row) && press(e, of(row)!) } } : {}),
    times: {
      of: (row) => {
        const slot = times.get(row.task.id);
        return slot && timeSaid(slot, day, props.week);
      },
      place: (row, undone) => void act.place(of(row)!, times.get(row.task.id)!, undone),
      choose: (row, to) => props.onChoose(of(row)!, to),
    },
  });
  const Sub = props.sub;
  /** A session's time, or its calendar with none offered. */
  const time = (x: LaneItem) => box.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(x.id)}"] .dlend button`);
  const lists = (
    <>
      {waiting.any && waiting.list}
      {sessions.length > 0 && (
        <>
          {Sub && <Sub className="dlsub">Practices</Sub>}
          <ul ref={box} role="list" aria-label="Practices" className={`dllist dlwaiting ${layout}`}>
            {sessions.map((x, i) => {
              const slot = times.get(x.id);
              const at = slot && timeSaid(slot, day, props.week);
              return (
                <SessionRow
                  key={x.id}
                  id={x.id}
                  title={x.title}
                  {...rowLines(x, day)}
                  warn={!!x.why && !!x.dates}
                  onOpen={() => props.onSession(x)}
                  press={press && ((e) => press(e, x))}
                  end={
                    <>
                      {slot && (
                        <Button
                          className="dltime"
                          size="compact"
                          type="button"
                          aria-label={`${at}: ${x.title}`}
                          {...once(() => {
                            const next = sessions[i + 1] ?? sessions[i - 1];
                            land(() => (next && time(next)) || head.current);
                            void act.place(x, slot, () => land(() => time(x)));
                          })}
                        >
                          {at}
                        </Button>
                      )}
                      <ChooseTime title={x.title} onClick={() => props.onChoose(x)} />
                    </>
                  }
                />
              );
            })}
          </ul>
        </>
      )}
    </>
  );
  return columns ? <div className="dlcols">{lists}</div> : lists;
}
