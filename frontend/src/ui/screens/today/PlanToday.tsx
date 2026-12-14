// Plan today: one sheet on phone, and on desktop a panel beside the day, for what's waiting that can go today and the
// day's tasks with no time yet. Each row offers an open time today in one tap, and To schedule's rows For today too,
// which gives the task today with no time. A lit time or For today, tapped again, is taken back. The rows hold still
// while it's open, as they were when it opened. One line in its footer counts what was done, with Undo for the last
// tap, and each tap is a step in the undo history. Today's numbers come from weekNumbers(), as every screen's do.

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { placeBlock, placeSession } from '../../../core/blocks';
import { formatMinutes, formatTimeOfDay } from '../../../core/dates';
import { betweenOf, dayFields, dayList } from '../../../core/dayList';
import { applyPlanChange, FIRST_BLOCK_MIN, minutesLeft, NO_ESTIMATE_MIN } from '../../../core/plan';
import type { PlanChange } from '../../../core/plan';
import type { Writer } from '../../../core/records';
import { dayAvail, dayOffer, DRAWN_DAY, fits, GRID, isOpen, slotInstants } from '../../../core/slots';
import type { Slot, SlotContext, Span } from '../../../core/slots';
import type { LocalDate, Task } from '../../../core/types';
import { sincePlanned } from '../../../core/queue';
import { recorded } from '../../../core/undo';
import { weekNumbers } from '../../../core/weekNumbers';
import { useLargeText } from '../../app/largeText';
import { useApp, useMutation } from '../../app/store';
import { undoMessage, useUndoHistory } from '../../app/undoHistory';
import { useOpenPractice } from '../../components/blocks/BlockName';
import type { BlockKind } from '../../components/blocks/describe';
import { Button } from '../../components/ds/Button';
import { blockClass, LOOK } from '../../components/ds/Block';
import { Icon } from '../../components/ds/Icon';
import { SinceGroup } from '../../components/planning/SincePlanned';
import { Sheet } from '../../components/Sheet';
import { TaskName } from '../../components/task/TaskName';
import { useToast } from '../../components/Toast';
import type { LaneItem } from '../week/data';
import { useWeekActions } from '../week/useWeekActions';
import type { TodayData } from './data';
import { useToSchedule } from './ToSchedule';

/** A row as it was when the sheet opened: To schedule's, or one of the day's tasks with no time. */
interface Row {
  key: string;
  list: 'schedule' | 'day';
  item: LaneItem;
  where: string;
}

/** What a tap did to a row, with the reverse that takes it back. */
interface Done {
  placed?: { slot: Slot; reverse: PlanChange };
  given?: PlanChange;
}

/** A time offered on the day, which desktop's timeline and the phone's day line draw dashed. */
export interface Offered {
  key: string;
  title: string;
  kind: BlockKind;
  slot: Slot;
}

const KIND_CLASS = { project: 'k-project', practice: 'k-practice', one_off: 'k-maint', planning: 'k-planning' } as const;

/** Each row's time: its offer, or where it was placed. Offers are given in order, each kept clear of the ones before. */
function timesFor(rows: readonly Row[], done: Readonly<Record<string, Done>>, ctx: SlotContext, day: LocalDate): Map<string, Slot> {
  const held: Span[] = [...ctx.placed];
  const out = new Map<string, Slot>();
  for (const row of rows) {
    const placed = done[row.key]?.placed;
    if (placed) {
      out.set(row.key, placed.slot);
      continue;
    }
    const x = row.item;
    const c = { ...ctx, placed: held };
    // A practice's own time first, as Week offers it, while it's still free.
    const own = x.practice && x.offers.find((o) => o.date === day && fits(day, o.start, o.end - o.start, 'project', c));
    const start = own ? own.start : dayOffer(day, x.length, x.work, c);
    if (start === null) continue;
    const slot = { date: day, start, end: start + (own ? own.end - own.start : x.length) };
    out.set(row.key, slot);
    held.push({ ...slot, kind: x.practice ? 'practice' : x.kind === 'one_off' ? 'one_off' : 'project' });
  }
  return out;
}

/**
 * Plan today's rows, times and actions, from when it opens: it's used only by the sheet and the panel, so the week is
 * read only while one is open. Null while loading.
 */
function usePlanToday(data: TodayData) {
  const { clock } = useApp();
  const lane = useToSchedule(data.date);
  const history = useUndoHistory();
  const toast = useToast();
  const act = useWeekActions();
  const record = useMutation(async (w, fn: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await fn(w)));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [done, setDone] = useState<Record<string, Done>>({});
  const set = (key: string, change: Partial<Done>) => setDone((d) => ({ ...d, [key]: { ...d[key], ...change } }));

  if (!lane) return null;
  const { model } = lane;
  const day = data.date;
  const projects = new Map(lane.data.records.projects.map((p) => [p.id, p.title]));
  const where = (x: Pick<LaneItem, 'kind' | 'task'>) =>
    x.kind === 'practice' ? 'Practices' : x.kind === 'one_off' ? 'One offs' : ((x.task?.project_id && projects.get(x.task.project_id)) ?? 'Projects');
  if (!rows) {
    // The rows as they are now, held while it's open: placed or given today, a row stays where it is.
    const waiting = lane.items.filter((x) => x.kind !== 'planning');
    const listed = dayList(data.tasks, [...data.recent, ...data.ahead], data.completions, day, clock).filter((r) => !r.done && !waiting.some((x) => x.id === r.task.id));
    const dayItem = (t: Task): LaneItem => {
      const left = minutesLeft(t) || NO_ESTIMATE_MIN;
      return { ...model.itemFor(t), left, length: Math.min(left, FIRST_BLOCK_MIN) };
    };
    const next = [
      ...waiting.map((item): Row => ({ key: `s:${item.id}`, list: 'schedule', item, where: where(item) })),
      ...listed.map((r): Row => {
        const item = dayItem(r.task);
        return { key: `d:${r.task.id}`, list: 'day', item, where: where(item) };
      }),
    ];
    setRows(next);
    return null;
  }

  // Each row as it is now, for its time and whether it still asks Still want this?; one placed or gone keeps its own.
  const live = (row: Row) => model.unscheduled.find((x) => x.id === row.item.id) ?? row.item;
  const times = timesFor(
    rows.map((row) => ({ ...row, item: live(row) })),
    done,
    model.ctx,
    day,
  );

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

  const subject = (row: Row) => (row.item.practice ? { type: 'practice' as const, id: row.item.practice.id } : { type: 'task' as const, id: row.item.id });
  const place = async (row: Row, slot: Slot) => {
    const x = row.item;
    const at = slotInstants(slot, clock.zone());
    const made = await record.run((w) => (x.practice ? placeSession(w, x.practice.id, at, clock, x.dates?.from) : placeBlock(w, x.id, at, clock)));
    if (!made?.reverse.writes.length) return;
    const placed = { slot, reverse: made.reverse };
    set(row.key, { placed });
    history?.push({ name: 'Place', words: `Placed ${x.title}, ${formatTimeOfDay(slot.start)}.`, subject: subject(row), ...made, after: () => set(row.key, { placed: undefined }) });
  };
  const takeBack = async (row: Row, placed: NonNullable<Done['placed']>) => {
    const made = await record.run((w) => applyPlanChange(w, placed.reverse));
    if (!made) return;
    set(row.key, { placed: undefined });
    history?.push({ name: 'Remove', words: `Took back ${row.item.title}.`, subject: subject(row), ...made, after: () => set(row.key, { placed }) });
  };
  // As giving a task a day on Week does: a deadline or a time range keeps to the new day.
  const give = async (row: Row, task: Task) => {
    const fields = dayFields(day, null, { deadline: task.deadline === true, between: betweenOf(task) });
    const made = await record.run(async (w) => ({ writes: [{ type: 'task' as const, id: task.id, fields: await w.set('task', task.id, fields) }] }));
    if (!made?.reverse.writes.length) return;
    set(row.key, { given: made.reverse });
    history?.push({ name: 'Move', words: `Moved ${task.title} to today.`, subject: subject(row), ...made, after: () => set(row.key, { given: undefined }) });
  };
  const takeBackDay = async (row: Row, given: PlanChange) => {
    const made = await record.run((w) => applyPlanChange(w, given));
    if (!made) return;
    set(row.key, { given: undefined });
    history?.push({ name: 'Move', words: `Took back ${row.item.title} for today.`, subject: subject(row), ...made, after: () => set(row.key, { given }) });
  };
  const undo = async () => {
    const outcome = await history?.undo({ showing: true });
    if (outcome && outcome.kind !== 'done') toast.show(undoMessage(outcome));
  };

  const placedCount = rows.filter((r) => done[r.key]?.placed).length;
  const givenCount = rows.filter((r) => done[r.key]?.given).length;
  const said = [placedCount ? `Placed ${placedCount}` : '', givenCount ? `${givenCount} for today` : ''].filter(Boolean).join(' · ');
  const offered: Offered[] = rows.flatMap((row) => {
    const slot = times.get(row.key);
    return slot && !done[row.key]?.placed ? [{ key: row.key, title: row.item.title, kind: row.item.kind, slot }] : [];
  });

  return { rows, done, live, times, planned, free, said, offered, ctx: model.ctx, day, pending: record.pending, place, takeBack, give, takeBackDay, undo, act };
}

type PlanTodayModel = NonNullable<ReturnType<typeof usePlanToday>>;

const count = (rows: readonly Row[]) => `${rows.length} · ${formatMinutes(rows.reduce((sum, r) => sum + r.item.left, 0))}`;

function PlanRow(props: { plan: PlanTodayModel; row: Row }) {
  const { plan, row } = props;
  const openPractice = useOpenPractice();
  const x = plan.live(row);
  const done = plan.done[row.key] ?? {};
  const slot = plan.times.get(row.key);
  const asking = !!x.carried?.stale && !done.placed;
  const task = x.task;
  const meta = done.placed
    ? `${formatTimeOfDay(done.placed.slot.start)} to ${formatTimeOfDay(done.placed.slot.end)} · ${row.where}`
    : `${row.where} · ${row.list === 'day' ? formatMinutes(x.left) : x.line}`;
  const time = slot && formatTimeOfDay(slot.start);
  return (
    <li className={`ptrow ${KIND_CLASS[x.kind]}`}>
      <div className="ptname">
        {task ? (
          <TaskName className="rowname" id={task.id} title={x.title} details={!!task.notes} />
        ) : x.practice ? (
          <button className="taskname rowname" type="button" onClick={() => openPractice({ practice: x.practice!.id })}>
            {x.title}
          </button>
        ) : (
          x.title
        )}
        <div className="small quiet">{meta}</div>
      </div>
      <div className="ptacts">
        {asking ? (
          <>
            <span className="small">Still want this?</span>
            <Button size="compact" type="button" onClick={() => void plan.act.keep(x.carried!)}>
              Keep
            </Button>
            <Button size="compact" type="button" onClick={() => void plan.act.drop(x.carried!, task)}>
              Drop
            </Button>
          </>
        ) : (
          <>
            {slot ? (
              <Button
                size="compact"
                className={`pttime${done.placed ? ' on' : ''}`}
                type="button"
                aria-pressed={!!done.placed}
                label={`Place ${x.title} at ${time}`}
                disabled={plan.pending}
                onClick={() => void (done.placed ? plan.takeBack(row, done.placed) : plan.place(row, slot))}
              >
                <Icon name={done.placed ? 'done' : 'clock'} size={16} />
                {time}
              </Button>
            ) : (
              <span className="small quiet">No open time today</span>
            )}
            {row.list === 'schedule' && task && !done.placed && (
              <Button
                size="compact"
                className={`pttime${done.given ? ' on' : ''}`}
                type="button"
                aria-pressed={!!done.given}
                label={`${x.title} for today`}
                disabled={plan.pending}
                onClick={() => void (done.given ? plan.takeBackDay(row, done.given) : plan.give(row, task))}
              >
                {done.given && <Icon name="done" size={16} />}
                For today
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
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
  const hours = [from, Math.round((from + (to - from) / 3) / 60) * 60, Math.round((from + ((to - from) * 2) / 3) / 60) * 60, to];
  return (
    <div className="ptline" aria-hidden="true">
      <div className="pttrack">
        {ctx.busy.filter((s) => s.date === day).map((s, i) => span(s, blockClass('event', 'planned'), `e${i}`))}
        {ctx.placed.filter((s) => s.date === day && s.kind !== 'planning').map((s, i) => span(s, blockClass(s.kind === 'practice' ? 'practice' : s.kind === 'one_off' ? 'oneoff' : 'project', 'planned'), `b${i}`))}
        {offered.map((o) => span(o.slot, blockClass(LOOK[o.kind], 'suggested'), o.key))}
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
function Body(props: { plan: PlanTodayModel; checkIn: ReactNode; onClose(): void; onWeek?(): void }) {
  const { plan } = props;
  const { layout } = useApp();
  const big = useLargeText();
  const schedule = plan.rows.filter((r) => r.list === 'schedule');
  const day = plan.rows.filter((r) => r.list === 'day');
  const freeSaid = plan.free < 0 ? `${formatMinutes(-plan.free)} over` : `${formatMinutes(plan.free)} free`;
  const group = (name: 'To schedule' | 'For today', rows: Row[]) =>
    rows.length > 0 && (
      <section className="stack8" aria-label={name}>
        <h3 className="tdsh">
          {name} <span className="quiet">{count(rows)}</span>
        </h3>
        <ul className="card ptlist">
          {rows.map((row) => (
            <PlanRow key={row.key} plan={plan} row={row} />
          ))}
        </ul>
      </section>
    );
  return (
    <>
      <div className="between">
        <h2>Plan today</h2>
        <Button variant="icon" icon="close" label="Close" type="button" onClick={props.onClose} />
      </div>
      {layout === 'phone' && !big && <DayLine plan={plan} />}
      <p className="ptfig">
        <span className="strong">Today</span>{' '}
        <span>
          {formatMinutes(plan.planned)} planned · {freeSaid}
        </span>
      </p>
      {props.checkIn}
      {group('To schedule', schedule)}
      {group('For today', day)}
      {schedule.length + day.length === 0 && <p className="quiet">Nothing is waiting for today.</p>}
      {props.onWeek && (
        <button className="link ptweek" type="button" onClick={props.onWeek}>
          To schedule this week
          <Icon name="chevron-right" size={16} />
        </button>
      )}
      <div className="ptfoot" role="status">
        {plan.said && (
          <div className="toast withaction">
            <span>{plan.said}</span>
            <button className="toastact" type="button" onClick={() => void plan.undo()}>
              Undo
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/**
 * What changed since the week was planned, as the To schedule sheet starts: the missed blocks' row, so the footer's
 * check-in count leads somewhere from here too, and what's new in the Inbox.
 */
function Since(props: { data: TodayData; missed: Missed; onClose(): void }) {
  const { data, missed } = props;
  return <SinceGroup since={sincePlanned(data.planning.this.plan, missed?.count ?? 0, data.inboxIds)} missed={missed} onLeave={props.onClose} />;
}

type Missed = { title: string; count: number; review(): void } | null;

/** The phone's sheet; onWeek opens the week's To schedule in its place. */
export function PlanTodaySheet(props: { data: TodayData; missed: Missed; onClose(): void; onWeek(): void }) {
  const { onClose } = props;
  const plan = usePlanToday(props.data);
  return (
    <Sheet label="Plan today" onClose={onClose} tall className="tdsheet ptsheet">
      {plan && <Body plan={plan} checkIn={<Since data={props.data} missed={props.missed} onClose={onClose} />} onClose={onClose} onWeek={props.onWeek} />}
    </Sheet>
  );
}

/** Desktop's panel, beside the day: the times it offers go to onOffered, for the day to draw. */
export function PlanTodayPanel(props: { data: TodayData; missed: Missed; onClose(): void; onOffered(offered: readonly Offered[]): void }) {
  const { onClose, onOffered } = props;
  const plan = usePlanToday(props.data);
  const offered = plan?.offered;
  const said = JSON.stringify(offered ?? []);
  useEffect(() => {
    onOffered(offered ?? []);
    // Told again only when what's offered changes, not on each draw.
  }, [said]);
  useEffect(() => () => onOffered([]), [onOffered]);
  return (
    <section className="card dlcol ptpanel stack8" aria-label="Plan today">
      {plan && <Body plan={plan} checkIn={<Since data={props.data} missed={props.missed} onClose={onClose} />} onClose={onClose} />}
    </section>
  );
}

