// Review: the week by day, each opening Schedule on that day (last on phone); the aims, reached or not; what's picked
// and unscheduled, to tick off, give a day or Place now; and the next planning, which Finish plan makes. The week's time
// is Does it fit's, above.
// Aims are soft, so the plan can still finish short of them.

import { useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { addDays, addWeeks, formatMinutes, formatTimeOfDay, formatWeekday, localDate, localMinutes, thisWeek, today } from '../../../../core/dates';
import { onDayList } from '../../../../core/dayList';
import type { DayListRow } from '../../../../core/dayList';
import { blockAhead, isPlanned, loadWeekPlanning, nextPlanningTime } from '../../../../core/planning';
import { deadlineOf, onceOverlaps, planOf } from '../../../../core/schedule';
import type { Slot } from '../../../../core/slots';
import { ONE_OFFS_BUCKET } from '../../../../core/types';
import type { Instant, LocalDate, Task } from '../../../../core/types';
import { KIND_LABELS } from '../../../../core/weekNumbers';
import type { DayNumbers, WeekNumbers } from '../../../../core/weekNumbers';
import type { Layout } from '../../../app/registry';
import { useDrawn } from '../../../app/drawn';
import { useLargeText } from '../../../app/largeText';
import { useApp, useQuery } from '../../../app/store';
import type { PlanningData, WeekModel } from '../model';
import { KindMark } from '../pick/Planned';
import { GiveDay } from '../../../components/day/GiveDay';
import { useTakeOut } from '../../../components/day/useTakeOut';
import { useDayRows } from '../../../components/day/useDayRows';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';
import { PlanningTimes } from '../../../components/planning/PlanningTimes';
import { usePlanningTimes } from '../../../components/planning/usePlanning';
import { KIND_SEG } from '../../../components/week/TimeUse';
import { useFocusLanding } from '../../../components/useFocusLanding';
import { dayName, placedBlocks } from '../../../components/weekgrid';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "Sun Nov 22, 4pm", as the row and Finish's toast say it. */
export const planningWhen = (slot: Slot) => `${dayName(slot.date)}, ${formatTimeOfDay(slot.start)}`;

/** data and model: the week as planning read it for every step. */
export function ReviewStep(props: {
  week: LocalDate;
  data: PlanningData | undefined;
  model: WeekModel | undefined;
  began: Instant;
  layout: Layout;
  onFinish(): void;
  /** The next planning Finish plan makes, or null when it makes none. */
  onNextPlanning(slot: Slot | null): void;
  /** Opens Schedule, on a day when one is given. */
  onSchedule(day?: LocalDate): void;
}) {
  const { week, layout, data } = props;
  const phone = layout === 'phone';
  const { clock } = useApp();
  // Next planning's row sits above Finish plan and has reads of its own, which can come after the rest. Both wait for
  // them, so Finish plan never moves down from under the pointer.
  const next = addWeeks(week, 1);
  const planning = usePlanningTimes(next);
  const ahead = useQuery((sql) => loadWeekPlanning(sql, next), [next]).data;
  const [choosing, setChoosing] = useState(false);
  const daysHead = useRef<HTMLHeadingElement>(null);

  // The next planning: the time it already has, else the one Finish plan makes. With the reminder off in Settings,
  // there's no row and Finish makes nothing.
  const on = data?.settings.reminders?.planning !== false;
  const set = ahead ? blockAhead(ahead, clock) : undefined;
  const zone = clock.zone();
  const found =
    on && ahead && planning && !set && !isPlanned(ahead) ? nextPlanningTime(week, props.began, planning.estimate.minutes, planning.input, planning.usual) : null;
  const makes = found?.slot ?? null;
  const shown: Slot | null = !on ? null : set ? { date: localDate(set.start, zone), start: localMinutes(set.start, zone), end: localMinutes(set.end, zone) } : makes;
  const { onNextPlanning } = props;
  useEffect(() => onNextPlanning(makes), [onNextPlanning, makes?.date, makes?.start, makes?.end]);

  const m = props.model;
  useDrawn('plan.step', !!data && !!m, m);
  if (!data || !m) return null;
  const aims = m.aimRows(m.placedBy).filter((r) => r.aim > 0 && !r.skipped);
  const name = (bucket: string) => (bucket === ONE_OFFS_BUCKET ? 'One offs' : (data.records.projects.find((p) => p.id === bucket)?.title ?? ''));
  // What's picked and not yet placed, from the blocks as drawn on the week, as Week and Schedule count them: one running
  // into next week counts only its part in this one. A task given a day in the week stays, showing it, after those with
  // none; one whose day is in another week waits on that day.
  const drawn = placedBlocks(m.slot.placed, data.blocks, clock.now());
  const placedFor = (taskId: string) => drawn.filter((b) => b.task_id === taskId).reduce((sum, b) => sum + b.end - b.start, 0);
  const taskOf = new Map(data.records.tasks.map((t) => [t.id, t]));
  const dayIn = (task: Task) => (onceOverlaps(task, week, addDays(week, 6)) ? planOf(task)!.from : '');
  const waiting: DayListRow[] = m.picks
    .flatMap((p) => {
      const task = taskOf.get(p.task_id);
      const left = p.minutes - placedFor(p.task_id);
      if (!task || left <= 0 || task.done_at || task.cancelled_at) return [];
      const day = dayIn(task);
      if (!day && onDayList(task, clock)) return [];
      // Its row says what's left to place, never a set time that was taken, and when it's due.
      const due = deadlineOf(task);
      return [{ task: { ...task, remaining_min: left }, reason: 'own' as const, day, done: false, news: formatMinutes(left), ...(due ? { due } : {}) }];
    })
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const nextName = next === addWeeks(thisWeek(clock), 1) ? 'next week' : 'the week after';

  // On phone the days come last, so the aims and the next planning are on the first screen.
  const days = <WeekByDay numbers={m.numbers} phone={phone} head={daysHead} onDay={props.onSchedule} />;
  const unscheduled = <Unscheduled rows={waiting} week={week} after={daysHead} onPlace={() => props.onSchedule()} />;
  return (
    <div className={phone ? 'scroll' : 'wrap stack'}>
      {!phone && days}
      {aims.length > 0 && (
        <section className="card stack8 rvcard" aria-labelledby="rv-aims">
          <h3 id="rv-aims">Aims</h3>
          <ul className="rvaims">
            {aims.map((r) => (
              <li key={r.bucket}>
                <span className="rvname">
                  <KindMark {...(r.bucket === ONE_OFFS_BUCKET ? { kind: 'oo' as const } : {})} />
                  {name(r.bucket)}
                </span>
                <span className="rvof">
                  {`${formatMinutes(r.got)} of ${formatMinutes(r.aim)}`}
                </span>
                <span className="rvmet">
                  <Icon name={r.met ? 'done' : 'minus'} size={16} />
                  {r.met ? 'Reached' : 'Not reached'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!phone && unscheduled}
      {planning && ahead && shown && (
        <div className="card stack8 rvcard">
          <section className="rvrow" aria-label="Next planning">
            <div>
              <h3>Next planning</h3>
              <div>{planningWhen(shown)}</div>
            </div>
            <Button variant="quiet" type="button" aria-label={`Change when to plan ${nextName}`} onClick={() => setChoosing(true)}>
              Change
            </Button>
          </section>
        </div>
      )}
      {phone && unscheduled}
      {phone && days}
      {data.calendar?.connected && <p className="small quiet">Finishing pushes these blocks to the Time blocks calendar.</p>}
      {!phone && planning && ahead && (
        <div className="row">
          <Button variant="primary" type="button" onClick={props.onFinish}>
            Finish plan
          </Button>
        </div>
      )}
      {choosing && <PlanningTimes for={next} name={nextName} flow={week} onClose={() => setChoosing(false)} />}
    </div>
  );
}

/** How many rows show before Show more, so Finish plan stays in reach under a long list. */
const SHOWN_ROWS = 12;

/** What's picked with no time yet, a task a row as on a day's list, each with its day. after: where focus goes once the last is ticked. */
function Unscheduled(props: { rows: DayListRow[]; week: LocalDate; after: RefObject<HTMLElement | null>; onPlace(): void }) {
  const { rows: open, week } = props;
  const { clock, layout } = useApp();
  const todayDate = today(clock);
  const phone = layout === 'phone';
  const big = useLargeText();
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const [all, setAll] = useState(false);
  const land = useFocusLanding();
  const { takeOut, asking } = useTakeOut(week, todayDate);
  // Those given a day here, which stay in view under the rows that show, to see and change.
  const [given, setGiven] = useState<ReadonlySet<string>>(new Set());
  // A task leaves the week's picks as it's ticked, so its row is kept from before, for it to fade.
  const seen = useRef(new Map<string, DayListRow>());
  for (const r of open) seen.current.set(r.task.id, r);
  const rows = [...open, ...[...seen.current.values()].filter((r) => !open.some((o) => o.task.id === r.task.id)).map((r) => ({ ...r, done: true }))];
  const control = (row: DayListRow | undefined) => row && box.current?.querySelector<HTMLElement>(`[data-giveday="${CSS.escape(row.task.id)}"]`);
  const { listed, fading, focus, draw } = useDayRows(rows, todayDate, box, props.after, {
    end: (row) => (
      <GiveDay
        task={row.task}
        week={week}
        today={todayDate}
        onGive={(day) => {
          if (!day) return;
          // Given its first day it moves below those with none, so focus goes on to the next of them, now, before the
          // calendar gives it back to a row on its way down.
          const undated = shown.filter((r) => !r.done && (r === row || !r.day));
          const at = undated.indexOf(row);
          const next = row.day ? undefined : (undated[at + 1] ?? undated[at - 1]);
          control(next)?.focus();
          setGiven((was) => new Set(was).add(row.task.id));
        }}
        onTakeOut={() =>
          void takeOut(
            row.task,
            () => {
              // Its row goes at once, not ticked.
              seen.current.delete(row.task.id);
              const at = shown.indexOf(row);
              land(() => control(shown[at + 1] ?? shown[at - 1]) ?? props.after.current);
            },
            () => land(() => control(row)),
          )
        }
      />
    ),
  });
  if (!listed.length) return null;
  const shown = listed.filter((r, i) => all || i < SHOWN_ROWS + fading || given.has(r.task.id));
  const more = listed.length - shown.length;
  return (
    <section ref={box} className={`card stack8 rvcard${big ? ' dlbig' : ''}`} data-tour="review-unscheduled" aria-labelledby={id}>
      {asking}
      <div className="rvhead rvwait">
        <div>
          <h3 id={id}>Unscheduled</h3>
          <div className="small quiet">
            {plural(open.length, 'task')} · {formatMinutes(open.reduce((sum, r) => sum + r.task.remaining_min!, 0))}
          </div>
        </div>
        <Button type="button" onClick={props.onPlace}>
          Place now
        </Button>
      </div>
      <ul className={`dllist ${phone || big ? 'dlwaiting' : 'rvtasks'}`}>{shown.map(draw)}</ul>
      {more > 0 && (
        <div>
          <Button
            size="compact"
            type="button"
            onClick={() => {
              setAll(true);
              focus(listed.find((r) => !shown.includes(r))!.task.id);
            }}
          >
            {`Show ${more} more`}
          </Button>
        </div>
      )}
    </section>
  );
}

/** Each day's planned time by kind and its day tasks: seven columns on desktop, seven rows on phone, each opening Schedule there. */
function WeekByDay(props: { numbers: WeekNumbers; phone: boolean; head: RefObject<HTMLHeadingElement | null>; onDay(day: LocalDate): void }) {
  const n = props.numbers;
  const tallest = Math.max(1, ...n.days.map((d) => d.total));
  const said = (d: DayNumbers) => `${dayName(d.date)}: ${formatMinutes(d.total)} planned${d.dayTasks ? `, ${plural(d.dayTasks, 'day task')}` : ''}`;
  const short = (d: DayNumbers) => `${formatWeekday(d.date)} ${Number(d.date.slice(8))}`;
  return (
    <section className="card stack8 rvcard" data-tour="review-week" aria-labelledby="rv-days">
      <div className="rvhead">
        <h3 ref={props.head} id="rv-days" tabIndex={-1}>
          Week by day
        </h3>
        <div className="legend">
          {KIND_LABELS.map(({ kind, label }) => (
            <span key={kind}>
              <i className={KIND_SEG[kind]} />
              {`${label} ${formatMinutes(n.planned[kind])}`}
            </span>
          ))}
        </div>
      </div>
      <div className={props.phone ? 'rvdayrows' : 'rvdays'}>
        {n.days.map((d) => (
          <button key={d.date} type="button" className="rvday" aria-label={said(d)} onClick={() => props.onDay(d.date)}>
            <span className="rvdn">{short(d)}</span>
            {!props.phone && (
              <span className="rvbar" aria-hidden="true">
                {KIND_LABELS.map(({ kind }) => (
                  <span key={kind} className={KIND_SEG[kind]} style={{ height: `${Math.round((d[kind] / tallest) * 100)}%` }} />
                ))}
              </span>
            )}
            <span className="rvdt">
              <span>{formatMinutes(d.total)}</span>
              {d.dayTasks > 0 && <span className="small quiet">{plural(d.dayTasks, 'day task')}</span>}
            </span>
            {props.phone && <Icon name="chevron-right" size={16} className="rvchev" />}
          </button>
        ))}
      </div>
    </section>
  );
}
