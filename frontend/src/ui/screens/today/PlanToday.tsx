// Plan today: one sheet on phone, and on desktop a panel beside the day, for the week's unscheduled work that can go
// today (Unscheduled.tsx) and the day's own tasks with no time yet, all as rows on a day's list. Each row ticks, and
// offers an open time today in one tap; an unscheduled one can be given today with no time too, and moves down to For
// today. Another day, or a time placed by hand, is behind the row's calendar. Placed by hand, a block waits as Week places
// a card: on phone the sheet gives way to the day, where it waits to drag, with Place here and Cancel; on desktop the
// panel says what's being placed and the day beside it is the one the block drags on. Either way Plan today comes back
// after. Each change says so with Undo. Today's numbers come from weekNumbers(), as every screen's do.

import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { formatMinutes, formatTimeOfDay, localMinutes, weekStart } from '../../../core/dates';
import { dayList } from '../../../core/dayList';
import type { DayListRow } from '../../../core/dayList';
import { timesSaid } from '../../../core/dayWords';
import { FIRST_BLOCK_MIN, minutesLeft, NO_ESTIMATE_MIN } from '../../../core/plan';
import { isRepeating } from '../../../core/schedule';
import { dayAvail, DRAWN_DAY, GRID, isOpen } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import type { LocalDate, Task } from '../../../core/types';
import { sincePlanned } from '../../../core/queue';
import { weekNumbers } from '../../../core/weekNumbers';
import { useLargeText } from '../../app/largeText';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { useOpenPractice } from '../../components/blocks/BlockName';
import type { BlockKind } from '../../components/blocks/describe';
import { useWaitingRows } from '../../components/day/useWaitingRows';
import { Button } from '../../components/ds/Button';
import { blockClass, LOOK } from '../../components/ds/Block';
import { Icon } from '../../components/ds/Icon';
import { SinceGroup } from '../../components/planning/SincePlanned';
import { Sheet } from '../../components/Sheet';
import { Said, SheetSays } from '../../components/SheetSays';
import { useFocusLanding } from '../../components/useFocusLanding';
import type { LaneItem } from '../week/data';
import { Placing } from '../week/Desktop';
import { DragDay } from '../week/DragDay';
import { laneCount } from '../week/lane';
import { useLanding } from '../week/landing';
import type { HostWeek } from '../week/Phone';
import { useWeekActions } from '../week/useWeekActions';
import type { TodayData } from './data';
import { useToSchedule } from './ToSchedule';
import { startOf, startOn, timeSaid, Unscheduled, useDayTimes } from './Unscheduled';

/** A time offered on the day, which desktop's timeline and the phone's day line draw dashed. */
export interface Offered {
  key: string;
  title: string;
  kind: BlockKind;
  slot: Slot;
}

/**
 * Plan today's lists and their times: it's used only by the sheet and the panel, so the week is read only while one is
 * open. Null while loading.
 */
function usePlanToday(data: TodayData) {
  const { clock } = useApp();
  const lane = useToSchedule(data.date);
  const day = data.date;
  const held = [...data.recent, ...data.ahead];
  const items = lane?.items ?? [];
  const listed = dayList(data.tasks, held, data.completions, day, clock).filter((r) => !r.done && !items.some((x) => x.id === r.task.id));
  const dayItem = (t: Task): LaneItem => {
    const left = minutesLeft(t) || NO_ESTIMATE_MIN;
    return { ...lane!.model.itemFor(t), left, length: Math.min(left, FIRST_BLOCK_MIN) };
  };
  const dayItems = lane ? listed.map((r) => dayItem(r.task)) : [];
  // The day's own tasks are offered its open times first.
  const all = [...dayItems, ...items];
  const times = useDayTimes(all, lane?.model.ctx, day);
  if (!lane) return null;
  const { model } = lane;

  // Today's part of the week's numbers: what's planned on it, and its open time less that. shortcut: weekNumbers()
  // gives no day's free time, so it's worked out here from the same open time (slots.dayAvail); move it into
  // weekNumbers' DayNumbers if a second screen needs it.
  const weekData = lane.data;
  const numbers = weekNumbers({
    ctx: model.ctx,
    picks: weekData.picks.filter((p) => !p.deleted_at),
    tasks: weekData.records.tasks,
    blocks: weekData.blocks,
    held: [...weekData.blocks, ...weekData.ahead],
    practices: weekData.records.practices,
    weekPlan: weekData.weekPlans.find((p) => p.week_start === lane.week) ?? null,
    clock,
  });
  const planned = numbers.days.find((d) => d.date === day)?.total ?? 0;
  const free = dayAvail(day, 'project', model.ctx) - planned;

  const offered: Offered[] = all.flatMap((x) => {
    const slot = times.get(x.id);
    return slot ? [{ key: x.id, title: x.title, kind: x.kind, slot }] : [];
  });

  return { items, listed, dayItems, held, times, startOf: (x: LaneItem) => startOf(x, times.get(x.id), day, clock), planned, free, offered, model, week: lane.week, ctx: model.ctx, day };
}

type PlanTodayModel = NonNullable<ReturnType<typeof usePlanToday>>;

/** The day's own tasks with no time yet: each to tick, to place at its open time, or to move to another day. */
function ForToday(props: { plan: PlanTodayModel; head: RefObject<HTMLElement | null>; onChoose(item: LaneItem, day?: LocalDate): void }) {
  const { listed, dayItems, times, day } = props.plan;
  const act = useWeekActions();
  const of = (row: DayListRow) => dayItems.find((x) => x.id === row.task.id);
  const rows = useWaitingRows({
    rows: listed.map((r) => ({ ...r, news: '', canHaveDay: !isRepeating(r.task) })),
    day,
    week: props.plan.week,
    today: day,
    label: 'Tasks for today',
    className: 'dltimes',
    head: props.head,
    given: true,
    times: {
      of: (row) => {
        const slot = times.get(row.task.id);
        return slot && timeSaid(slot, day, props.plan.week);
      },
      place: (row, undone) => void act.place(of(row)!, times.get(row.task.id)!, undone),
      choose: (row, to) => props.onChoose(of(row)!, to),
    },
  });
  return rows.any ? rows.list : null;
}

/** The day's open hours on one line, its blocks, events and offers on it. Only a picture: the rows say it all. */
function DayLine(props: { plan: PlanTodayModel }) {
  const { ctx, day, offered } = props.plan;
  let from: number = DRAWN_DAY.from;
  let to: number = DRAWN_DAY.to;
  const open: number[] = [];
  for (let m = DRAWN_DAY.from; m < DRAWN_DAY.to; m += GRID) if (isOpen(ctx.availability, day, m, 'project')) open.push(m);
  if (open.length) {
    from = Math.floor(open[0]! / 60) * 60;
    to = Math.ceil((open.at(-1)! + GRID) / 60) * 60;
  }
  const at = (m: number) => `${(Math.min(Math.max(m, from), to) - from) / (to - from || 1) * 100}%`;
  const span = (s: Slot, cls: string, key: string) =>
    s.end > from && s.start < to ? <span key={key} className={`ptspan ${cls}`} style={{ left: at(s.start), right: `calc(100% - ${at(s.end)})` }} /> : null;
  // Offers that touch are drawn as one, so the line holds one outline rather than a dash every quarter hour: in their
  // kind's look, or a project's where kinds meet.
  const runs: Offered[] = [];
  for (const o of [...offered].sort((a, b) => a.slot.start - b.slot.start)) {
    const last = runs.at(-1);
    if (last && o.slot.start <= last.slot.end) runs[runs.length - 1] = { ...last, kind: last.kind === o.kind ? last.kind : 'project', slot: { ...last.slot, end: Math.max(last.slot.end, o.slot.end) } };
    else runs.push(o);
  }
  const hours = [from, Math.round((from + (to - from) / 3) / 60) * 60, Math.round((from + ((to - from) * 2) / 3) / 60) * 60, to];
  return (
    <div className="ptline" aria-hidden="true">
      <div className="pttrack">
        {ctx.busy.filter((s) => s.date === day).map((s, i) => span(s, blockClass('event', 'planned'), `e${i}`))}
        {ctx.placed.filter((s) => s.date === day && s.kind !== 'planning').map((s, i) => span(s, blockClass(s.kind === 'practice' ? 'practice' : s.kind === 'one_off' ? 'oneoff' : 'project', 'planned'), `b${i}`))}
        {runs.map((o) => span(o.slot, blockClass(LOOK[o.kind], 'suggested'), o.key))}
      </div>
      <div className="pthours small quiet">
        {hours.map((h, i) => (
          <span key={i}>{formatTimeOfDay(h % 1440)}</span>
        ))}
      </div>
    </div>
  );
}

/** Plan today's contents, the same in the phone's sheet and desktop's panel. checkIn is the missed blocks' row. */
function Body(props: { head: RefObject<HTMLHeadingElement | null>; plan: PlanTodayModel; checkIn: ReactNode; onClose(): void; onWeek?(): void; onChoose(item: LaneItem, day?: LocalDate): void }) {
  const { plan } = props;
  const { layout } = useApp();
  const big = useLargeText();
  const openPractice = useOpenPractice();
  // Always here, so it takes focus once a list is empty.
  const { head } = props;
  const freeSaid = plan.free < 0 ? `${formatMinutes(-plan.free)} over` : `${formatMinutes(plan.free)} free`;
  const waiting = plan.items.length + plan.listed.length;
  return (
    <>
      {layout !== 'phone' && (
        <div className="between">
          <h2 ref={head} tabIndex={-1}>
            Plan today
          </h2>
          <Button variant="icon" icon="close" label="Close" type="button" onClick={props.onClose} />
        </div>
      )}
      {layout === 'phone' && !big && <DayLine plan={plan} />}
      <p className="ptfig">
        <span className="strong">Today</span>{' '}
        <span>
          {`${formatMinutes(plan.planned)} planned · ${freeSaid}`}
        </span>
      </p>
      {/* Said once for the lists, rather than on each row. */}
      {waiting > 0 && !plan.times.size && <p className="small quiet">No open time today</p>}
      {props.checkIn}
      <PlanList name="Unscheduled" items={plan.items}>
        <Unscheduled
          items={plan.items}
          blocks={plan.held}
          week={plan.week}
          day={plan.day}
          today={plan.day}
          times={plan.times}
          head={head}
          sub="h4"
          onChoose={props.onChoose}
          onSession={(x) => openPractice({ practice: x.practice!.id })}
        />
      </PlanList>
      <PlanList name="For today" items={plan.dayItems}>
        <ForToday plan={plan} head={head} onChoose={props.onChoose} />
      </PlanList>
      {waiting === 0 && <p className="quiet">Nothing is waiting for today.</p>}
      {props.onWeek && (
        <button className="link ptweek" type="button" onClick={props.onWeek}>
          Unscheduled this week
          <Icon name="chevron-right" size={16} />
        </button>
      )}
    </>
  );
}

/** One of its lists, under its name, count and time. It draws its rows with none left too, as the last ticked fades. */
function PlanList(props: { name: 'Unscheduled' | 'For today'; items: readonly LaneItem[]; children: ReactNode }) {
  const { name, items } = props;
  return (
    // Named only while it has something, so an empty one isn't a landmark.
    <section aria-label={items.length ? name : undefined}>
      {items.length > 0 && (
        <h3 className="tdsh">
          {name}{' '}
          <span className="quiet" aria-hidden="true">
            {laneCount(items)}
          </span>
          <span className="sr">{timesSaid(laneCount(items)).replace(' · ', ', ')}</span>
        </h3>
      )}
      {props.children}
    </section>
  );
}

/**
 * What changed since the week was planned, as the week's Unscheduled sheet starts: the missed blocks' row, so the footer's
 * check-in count leads somewhere from here too, and what's new in the Inbox.
 */
function Since(props: { data: TodayData; missed: Missed; onClose(): void }) {
  const { data, missed } = props;
  return <SinceGroup since={sincePlanned(data.planning.this.plan, missed?.count ?? 0, data.inboxIds)} missed={missed} onLeave={props.onClose} />;
}

type Missed = { title: string; count: number; review(): void } | null;

/** After one's placed by hand, whose row is going, focus goes to Plan today's name; called off, back to the row's calendar. */
const backTo = (around: string, id: string, placed: boolean) => () =>
  document.querySelector<HTMLElement>(placed ? `${around} h2` : `${around} [data-row="${CSS.escape(id)}"] .giveday button`);

/**
 * The phone's sheet; onWeek opens the week's Unscheduled in its place. While one is placed by hand, the sheet gives way
 * to the day, where Today's week (week/Phone.tsx) holds the block, and it comes back once it's placed or called off.
 */
export function PlanTodaySheet(props: Parameters<typeof PhoneSheet>[0]) {
  return (
    <SheetSays>
      <PhoneSheet {...props} />
    </SheetSays>
  );
}

function PhoneSheet(props: { data: TodayData; missed: Missed; place: HostWeek['place']; onClose(): void; onWeek(): void }) {
  const { onClose } = props;
  const plan = usePlanToday(props.data);
  const { clock } = useApp();
  const act = useWeekActions();
  const big = useLargeText();
  const [away, setAway] = useState(false);
  const land = useFocusLanding();
  const back = (item: LaneItem, placed: boolean) => {
    setAway(false);
    land(backTo('.ptsheet', item.id, placed));
  };
  const choose = (item: LaneItem, to?: LocalDate) => {
    if (!plan) return;
    setAway(true);
    props.place(item, item.length, startOn(plan.startOf(item), to, item, plan.ctx, clock), {
      place: async (at) => {
        const ok = !!(await act.place(item, at));
        if (ok) back(item, true);
        return ok;
      },
      cancel: () => back(item, false),
    });
  };
  // Kept through the time one's placed by hand, when the sheet gives way.
  const head = useRef<HTMLHeadingElement>(null);
  if (away) return null;
  return (
    <Sheet label="Plan today" headRef={head} onClose={onClose} tall className={`tdsheet ptsheet${big ? ' dlbig' : ''}`}>
      {plan && <Body head={head} plan={plan} checkIn={<Since data={props.data} missed={props.missed} onClose={onClose} />} onClose={onClose} onWeek={props.onWeek} onChoose={choose} />}
      <Said />
    </Sheet>
  );
}

/** One being placed by hand on desktop: where its block waits on the day beside Plan today, and what saves it there. */
export interface DayPlacing {
  item: LaneItem;
  at: Slot;
  place(at: Slot): void;
}

/**
 * Desktop's panel, beside the day: the times it offers go to onOffered, for the day to draw. While one is placed by
 * hand it says what's being placed, with Place here and Cancel, as Week does, and the day beside it is PlacingDay.
 */
export function PlanTodayPanel(props: {
  data: TodayData;
  missed: Missed;
  placing: DayPlacing | null;
  onPlacing(placing: DayPlacing | null): void;
  onClose(): void;
  onOffered(offered: readonly Offered[]): void;
}) {
  const { onClose, onOffered, onPlacing, placing } = props;
  const plan = usePlanToday(props.data);
  const nav = useNav();
  const act = useWeekActions();
  const land = useFocusLanding();
  // Let go on a block, it asks first, as Week does: keep both, replace it, or leave it.
  const { landing, takeOff, asking } = useLanding(plan?.model.blocks ?? [], plan?.week ?? weekStart(props.data.date));
  const offered = plan?.offered;
  const said = JSON.stringify(offered ?? []);
  useEffect(() => {
    onOffered(offered ?? []);
    // Told again only when what's offered changes, not on each draw.
  }, [said]);
  useEffect(() => () => onOffered([]), [onOffered]);
  useEffect(() => () => onPlacing(null), [onPlacing]);
  const back = (item: LaneItem, placed: boolean) => {
    onPlacing(null);
    land(backTo('.ptpanel', item.id, placed));
  };
  const choose = (item: LaneItem, to?: LocalDate) => {
    if (!plan) return;
    // The day beside is today, so another day is chosen on Week.
    if (to && to !== plan.day) return nav.go('week', { place: item.id, placeDay: to });
    const place = async (at: Slot) => {
      const { go, off } = await landing(item.title, at);
      if (!go || !(await act.place(item, at))) return;
      takeOff(off);
      back(item, true);
    };
    onPlacing({ item, at: plan.startOf(item), place: (at) => void place(at) });
  };
  const head = useRef<HTMLHeadingElement>(null);
  return (
    <section className="card dlcol ptpanel stack8" aria-label="Plan today">
      {plan && placing ? (
        <div className="panel wkpanel" role="group" aria-label={`Placing ${placing.item.title}`}>
          <Placing
            context={placing.item.title}
            draft={placing.at}
            work={placing.item.work}
            model={plan.model}
            hint="Hold the block, then drag it anywhere, or use the arrow keys and Enter. Hold its bottom edge and drag to change its length."
            onPlace={() => placing.place(placing.at)}
            onCancel={() => back(placing.item, false)}
          />
        </div>
      ) : (
        plan && <Body head={head} plan={plan} checkIn={<Since data={props.data} missed={props.missed} onClose={onClose} />} onClose={onClose} onChoose={choose} />
      )}
      {asking}
    </section>
  );
}

/**
 * Desktop's day while one is placed by hand: the day the block drags on, as the phone's Today and the Schedule step
 * draw it (DragDay), in place of the timeline. Focus goes to the block, so the arrow keys move it at once.
 */
export function PlacingDay(props: { date: LocalDate; placing: DayPlacing; onMoving(at: Slot): void }) {
  const { clock } = useApp();
  const lane = useToSchedule(props.date);
  const ref = useRef<HTMLDivElement>(null);
  const ready = !!lane;
  useEffect(() => ref.current?.querySelector<HTMLElement>('.dragblock.draft')?.focus(), [ready]);
  if (!lane) return null;
  const { item, at } = props.placing;
  // Time already gone is locked, as on Week.
  const floor = Math.min(DRAWN_DAY.to, Math.max(DRAWN_DAY.from, Math.ceil(localMinutes(clock.now(), clock.zone()) / GRID) * GRID));
  return (
    <div ref={ref} className="tl card ptday" role="region" aria-label="Today's timeline">
      <DragDay
        date={props.date}
        ctx={lane.model.ctx}
        info={lane.model.info}
        floor={floor}
        blocks={lane.model.blocks.filter((b) => b.date === props.date)}
        moving={{ title: item.title, kind: item.kind, slot: at }}
        editing={false}
        onMoving={props.onMoving}
        onDone={() => props.placing.place(at)}
        onChange={() => undefined}
        onOpen={() => undefined}
      />
    </div>
  );
}
