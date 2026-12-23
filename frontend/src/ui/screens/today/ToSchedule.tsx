// To schedule on desktop Today, beside the day: a card of this week's work waiting for a time. Its head says how much can
// go today and how much waits this week, a quiet button that opens Week at its To schedule; under it, Since you planned,
// then a row for each item that can go today, which drags onto the day or opens its popup with its To schedule section
// first. Once the week is planned, Change this week's plan ends it, on the head line when only later work waits. With
// nothing waiting this week and nothing since, it's left out, and Today's title row has that button. While Plan today is
// open it folds to its head line.

import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, today, weekStart } from '../../../core/dates';
import type { LocalDate } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp, useQuery } from '../../app/store';
import { loadWeek, weekModel } from '../week/data';
import type { LaneItem, WeekModel } from '../week/data';
import { useWeekActions } from '../week/useWeekActions';
import { useLanding } from '../week/landing';
import { sincePlanned } from '../../../core/queue';
import { Button } from '../../components/ds/Button';
import { SinceGroup } from '../../components/planning/SincePlanned';
import { ToScheduleList } from '../../components/ds/ToScheduleList';
import type { ToScheduleWaiting } from '../../components/ds/ToScheduleList';
import { rowsOf, useOpenScheduled, useRowsOf } from './ToScheduleRows';

type Item = WeekModel['unscheduled'][number];

/**
 * The week's cards by the first day each can go on: `date` first, then the days from `today` on in order, then one offs
 * whose days have all gone by ('earlier'), then any that fit no day left (null), such as a count practice with a session
 * on each of them.
 */
export function byDay(
  cards: readonly Item[],
  blocks: readonly { practice_id?: string | null; date: LocalDate }[],
  date: LocalDate,
  today: LocalDate,
): { date: LocalDate | 'earlier' | null; items: Item[] }[] {
  const week = weekStart(date);
  // A count's sessions wait on any day from today without one of its sessions; a dated card, on its own days only.
  const fits = (x: Item, d: LocalDate) =>
    x.days ? x.days.includes(d) : x.dates ? x.dates.from <= d && d <= x.dates.to : d >= today && !(x.practice && blocks.some((b) => b.practice_id === x.practice!.id && b.date === d));
  let left = [...cards];
  const days: { date: LocalDate | 'earlier' | null; items: Item[] }[] = [];
  for (const d of [date, ...Array.from({ length: 7 }, (_, k) => addDays(week, k)).filter((d) => d !== date && d >= today)]) {
    const on = left.filter((x) => fits(x, d));
    left = left.filter((x) => !on.includes(x));
    if (on.length) days.push({ date: d, items: on });
  }
  const earlier = left.filter((x) => x.dates);
  if (earlier.length) days.push({ date: 'earlier', items: earlier });
  if (left.length > earlier.length) days.push({ date: null, items: left.filter((x) => !x.dates) });
  return days;
}

/**
 * The week's work waiting for a time: `items` can go on `date`, dated that day or with no day of its own; `days` are the
 * week's cards by the first day each can go on, as `byDay` groups them. Planning has its own row.
 */
export function useToSchedule(date: LocalDate) {
  const { clock } = useApp();
  const week = weekStart(date);
  const data = useQuery((sql, c) => loadWeek(sql, c, week), [week]).data;
  const model = useMemo(() => data && weekModel(data, clock), [data, clock]);
  if (!data || !model) return null;
  const days = byDay(
    model.waiting,
    model.blocks,
    date,
    today(clock),
  );
  const items = days[0]?.date === date ? days[0].items : [];
  return { week, data, model, items, days };
}

export type Lane = NonNullable<ReturnType<typeof useToSchedule>>;

/** A heading's rows: 'any' for work that can go any day, null for work no day left can take. */
export interface LaneGroup {
  date: LocalDate | 'earlier' | 'any' | null;
  items: LaneItem[];
  /** Whether its rows can go on the day shown. */
  here: boolean;
}

/** The week's groups as To schedule heads them: the day shown's own work, what can go any day, then the days left. */
export function groupsOf(days: Lane['days'], shown: LocalDate): LaneGroup[] {
  return days.flatMap((g): LaneGroup[] => {
    if (g.date !== shown) return [{ ...g, here: false }];
    const dated = g.items.filter((x) => x.dates);
    const any = g.items.filter((x) => !x.dates);
    return [...(dated.length ? [{ date: shown, items: dated, here: true }] : []), ...(any.length ? [{ date: 'any' as const, items: any, here: true }] : [])];
  });
}

type Missed = { title: string; count: number; review(): void } | null;

const sinceOf = (lane: Lane, missed: Missed) => sincePlanned(lane.data.weekPlans.find((p) => p.week_start === lane.week), missed?.count ?? 0, lane.data.inboxIds);

/** What desktop Today's card has to show, from which it works out whether it's drawn at all (toScheduleState). */
export function waitingOf(lane: Lane, date: LocalDate, missed: Missed, at: { folded?: boolean | undefined; kept?: boolean | undefined } = {}): ToScheduleWaiting {
  return {
    today: lane.days.find((g) => g.date === date)?.items.length ?? 0,
    week: lane.model.toSchedule.count,
    since: !!missed || (sinceOf(lane, missed)?.inbox.length ?? 0) > 0,
    folded: !!at.folded,
    kept: !!at.kept,
  };
}

/** How much of the week's work still waits for a time, each practice once and tasks with a day too, as planning's Schedule lists it. */
export const toPlaceOn = (model: WeekModel) =>
  new Set(model.unscheduled.filter((x) => !x.carried && x.kind !== 'planning').map((x) => x.practice?.id ?? x.id)).size;

/** Opens planning on its Schedule step, where a planned week changes. */
export function ChangePlan(props: { week: LocalDate }) {
  const nav = useNav();
  return (
    <Button type="button" onClick={() => nav.openFlow('planning', { week: props.week, step: 'schedule' })}>
      Change this week's plan
    </Button>
  );
}

export function ToSchedule(props: {
  lane: Lane;
  date: LocalDate;
  missed: Missed;
  /** Opened from Plan for what this week missed: focus lands on the card, which scrolls into view. */
  landing?: boolean;
  /** Plan today is open: only the head line shows. */
  folded?: boolean;
}) {
  const { lane } = props;
  const { model, week } = lane;
  const nav = useNav();
  const act = useWeekActions();
  // The list shows where a row can go, a wash and an outline, only while one is dragged.
  const [dragging, setDragging] = useState(false);
  // A row let go on a block asks first: keep both, replace it, or leave it.
  const { landing, takeOff, asking } = useLanding(model.blocks, week);
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (props.landing) card.current?.focus();
  }, [props.landing]);
  const open = useOpenScheduled();
  const rows = useRowsOf({
    items: lane.model.waiting,
    ctx: model.ctx,
    draggable: () => true,
    onOpen: open,
    onDrop: (x, slot) =>
      void landing(x.title, slot).then(async ({ go, off }) => {
        if (go && (await act.place(x, slot))) takeOff(off);
      }),
    onDragging: setDragging,
  });
  const groups = groupsOf(lane.days, props.date).filter((g) => g.here);
  return (
    <ToScheduleList
      as="card"
      ref={card}
      {...(props.landing ? { tabIndex: -1 } : {})}
      waiting={waitingOf(lane, props.date, props.missed, { folded: props.folded, kept: props.landing })}
      onWeek={() => nav.go('week', { open: 'to-schedule' })}
      since={<SinceGroup since={sinceOf(lane, props.missed)} missed={props.missed} />}
      end={lane.model.thisPlanned && <ChangePlan week={week} />}
      dragging={dragging}
      groups={groups.map((g) => ({ label: g.date === 'any' ? 'Any day' : 'Today', unheaded: groups.length === 1, items: rowsOf(g.items) }))}
      {...rows}
    >
      {asking}
    </ToScheduleList>
  );
}
