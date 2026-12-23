// Unscheduled: the week's work with no time, as rows on a day's list, in Plan today and in the sheet the phone's strip
// opens. The tasks come first, each to tick, to place at an open time that day or to give the day; then the practices'
// sessions, which take a time. Desktop's cards above the day and the week, which drag, are ToSchedule.tsx and week/lane.

import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { Clock } from '../../../core/clock';
import { formatMinutes, formatTimeOfDay, formatWeekday, localMinutes, today } from '../../../core/dates';
import type { DayBlock, DayListRow } from '../../../core/dayList';
import { whySaid } from '../../../core/setTimes';
import { dayOffer, DRAWN_DAY, fits, GRID } from '../../../core/slots';
import type { Slot, SlotContext, Span } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { SessionRow } from '../../components/day/DayRow';
import { ChooseTime, useOncePress, useWaitingRows } from '../../components/day/useWaitingRows';
import { Button } from '../../components/ds/Button';
import { useFocusLanding } from '../../components/useFocusLanding';
import { noDayRows } from '../week/data';
import type { LaneItem } from '../week/data';
import { useWeekActions } from '../week/useWeekActions';

type Times = ReadonlyMap<string, Slot>;

/**
 * Each one's open time on the day, none overlapping another: the time it had before while that's still open, so the rest
 * hold still as one goes, then in order, each kept clear of those before. A practice takes its own time first, as Week
 * offers it. `elsewhere` are the sessions that can't go that day, offered their own days' times.
 */
export function dayTimes(items: readonly LaneItem[], ctx: SlotContext, day: LocalDate, was: Times, elsewhere: ReadonlySet<string> = new Set()): Times {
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
    const away = elsewhere.has(x.id);
    const own = x.practice && x.offers.find((o) => (away || o.date === day) && open(o, x));
    if (own) take(x, own);
    if (own || away) continue;
    const start = dayOffer(day, x.length, x.work, c);
    if (start !== null) take(x, { date: day, start, end: start + x.length });
  }
  return out;
}

/** The times offered, held from one draw to the next so they stay put (dayTimes). */
export function useDayTimes(items: readonly LaneItem[], ctx: SlotContext | undefined, day: LocalDate, elsewhere?: ReadonlySet<string>): Times {
  const was = useRef<Times>(new Map());
  return (was.current = ctx ? dayTimes(items, ctx, day, was.current, elsewhere) : was.current);
}

/** Where Choose a time starts a block: at the time offered, or else on the day, at the next quarter hour from now or 9am. */
export function startOf(x: LaneItem, slot: Slot | undefined, day: LocalDate, clock: Clock): Slot {
  if (slot) return slot;
  const from = day === today(clock) ? Math.ceil(localMinutes(clock.now(), clock.zone()) / GRID) * GRID : 9 * 60;
  const start = Math.min(Math.max(DRAWN_DAY.from, from), DRAWN_DAY.to - x.length);
  return { date: day, start, end: start + x.length };
}

/** What a row says beside its name and under it: how long it takes, and why it's here where that's news. */
function rowLines(x: LaneItem, day: LocalDate): { meta: string; why: string } {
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
  /** The day its rows are given: the one shown, or today once that has gone by. */
  day: LocalDate;
  today: LocalDate;
  times: Times;
  /** The list's heading, where focus goes once nothing is left here. */
  head: RefObject<HTMLElement | null>;
  /** The heading over the practices, a level under the list's. */
  sub: 'h3' | 'h4';
  onChoose(item: LaneItem): void;
  onSession(item: LaneItem): void;
  /** A press on a row that drags it onto the day, for those that can go there. */
  press?(e: ReactPointerEvent<HTMLElement>, item: LaneItem): void;
}) {
  const { items, day, times, head, press } = props;
  const act = useWeekActions();
  const land = useFocusLanding();
  const { press: once } = useOncePress();
  const box = useRef<HTMLUListElement>(null);
  const tasks = items.filter((x) => x.task);
  const sessions = items.filter((x) => x.practice);
  const of = (row: DayListRow) => tasks.find((x) => x.id === row.task.id);
  const waiting = useWaitingRows({
    rows: noDayRows(tasks, props.blocks, day).map((r, i) => {
      const { meta, why } = rowLines(tasks[i]!, day);
      return { ...r, news: meta, why };
    }),
    day,
    today: props.today,
    label: 'Unscheduled tasks',
    className: 'dltimes',
    head,
    ...(press ? { actions: { press: (e, row) => of(row) && press(e, of(row)!) } } : {}),
    times: {
      of: (row) => times.get(row.task.id)?.start,
      place: (row, undone) => void act.place(of(row)!, times.get(row.task.id)!, undone),
      choose: (row) => props.onChoose(of(row)!),
      takeOut: (row) => {
        const item = of(row);
        return item?.picked ? (undone) => void act.takeOut(item, props.week, undone) : undefined;
      },
    },
  });
  const Sub = props.sub;
  /** A session's time, or its calendar with none offered. */
  const time = (x: LaneItem) => box.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(x.id)}"] .dlend button`);
  return (
    <>
      {waiting.any && waiting.list}
      {sessions.length > 0 && (
        <>
          <Sub className="dlsub">Practices</Sub>
          <ul ref={box} role="list" aria-label="Practices" className="dllist dlwaiting dltimes">
            {sessions.map((x, i) => {
              const slot = times.get(x.id);
              const at = slot && `${slot.date === day ? '' : `${formatWeekday(slot.date)} `}${formatTimeOfDay(slot.start)}`;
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
}
