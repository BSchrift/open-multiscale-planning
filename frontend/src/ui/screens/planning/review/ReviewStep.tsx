// Review: the week by day, each opening Schedule on that day (last on phone); the aims, reached or not; what's picked
// and still to schedule, with Place now; and the next planning, which Finish plan makes. The week's time is Does it
// fit's, above.
// Aims are soft, so the plan can still finish short of them.

import { useEffect, useState } from 'react';
import { addWeeks, formatMinutes, formatTimeOfDay, formatWeekday, localDate, localMinutes, thisWeek } from '../../../../core/dates';
import { onDayList } from '../../../../core/dayList';
import { blockAhead, isPlanned, loadWeekPlanning, nextPlanningTime } from '../../../../core/planning';
import type { Slot } from '../../../../core/slots';
import { ONE_OFFS_BUCKET } from '../../../../core/types';
import type { Instant, LocalDate } from '../../../../core/types';
import { KIND_LABELS } from '../../../../core/weekNumbers';
import type { DayNumbers, WeekNumbers } from '../../../../core/weekNumbers';
import type { Layout } from '../../../app/registry';
import { useDrawn } from '../../../app/drawn';
import { useApp, useQuery } from '../../../app/store';
import type { PlanningData, WeekModel } from '../model';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';
import { PlanningTimes } from '../../../components/planning/PlanningTimes';
import { usePlanningTimes } from '../../../components/planning/usePlanning';
import { KIND_SEG } from '../../../components/week/TimeUse';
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
  // into next week counts only its part in this one. A task given a day waits on its day, as Week has it.
  const drawn = placedBlocks(m.slot.placed, data.blocks, clock.now());
  const placedFor = (taskId: string) => drawn.filter((b) => b.task_id === taskId).reduce((sum, b) => sum + b.end - b.start, 0);
  const taskOf = new Map(data.records.tasks.map((t) => [t.id, t]));
  const waiting = m.picks
    .map((p) => ({ task: taskOf.get(p.task_id), left: Math.max(0, p.minutes - placedFor(p.task_id)) }))
    .filter(({ task, left }) => task && left > 0 && !task.done_at && !task.cancelled_at && !onDayList(task, clock));
  const waitingMin = waiting.reduce((sum, x) => sum + x.left, 0);
  const nextName = next === addWeeks(thisWeek(clock), 1) ? 'next week' : 'the week after';

  // On phone the days come last, so the aims and the next planning are on the first screen.
  const days = <WeekByDay numbers={m.numbers} phone={phone} onDay={props.onSchedule} />;
  return (
    <div className={phone ? 'scroll' : 'wrap stack'}>
      {!phone && days}
      {aims.length > 0 && (
        <section className="card stack8 rvcard" aria-labelledby="rv-aims">
          <h3 id="rv-aims">Aims</h3>
          <ul className="rvaims">
            {aims.map((r) => (
              <li key={r.bucket}>
                <span className="rvname">{name(r.bucket)}</span>
                <span className="rvof">
                  {formatMinutes(r.got)} of {formatMinutes(r.aim)}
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
      {(waiting.length > 0 || (planning && ahead && shown)) && (
        <div className="card stack8 rvcard">
          {waiting.length > 0 && (
            <section className="rvrow" aria-labelledby="rv-waiting">
              <div>
                <h3 id="rv-waiting">To schedule</h3>
                <div className="quiet">
                  {waiting.map((x) => x.task!.title).join(', ')} · {formatMinutes(waitingMin)}
                </div>
              </div>
              <Button type="button" onClick={() => props.onSchedule()}>
                Place now
              </Button>
            </section>
          )}
          {planning && ahead && shown && (
            <section className="rvrow" aria-label="Next planning">
              <div>
                <div className="strong">Next planning</div>
                <div>{planningWhen(shown)}</div>
              </div>
              <Button variant="quiet" type="button" aria-label={`Change when to plan ${nextName}`} onClick={() => setChoosing(true)}>
                Change
              </Button>
            </section>
          )}
        </div>
      )}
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

/** Each day's planned time by kind and its day tasks: seven columns on desktop, seven rows on phone, each opening Schedule there. */
function WeekByDay(props: { numbers: WeekNumbers; phone: boolean; onDay(day: LocalDate): void }) {
  const n = props.numbers;
  const tallest = Math.max(1, ...n.days.map((d) => d.total));
  const said = (d: DayNumbers) => `${dayName(d.date)}: ${formatMinutes(d.total)} planned${d.dayTasks ? `, ${plural(d.dayTasks, 'day task')}` : ''}`;
  const short = (d: DayNumbers) => `${formatWeekday(d.date)} ${Number(d.date.slice(8))}`;
  return (
    <section className="card stack8 rvcard" aria-labelledby="rv-days">
      <div className="rvhead">
        <h3 id="rv-days">Week by day</h3>
        <div className="legend">
          {KIND_LABELS.map(({ kind, label }) => (
            <span key={kind}>
              <i className={KIND_SEG[kind]} />
              {label} {formatMinutes(n.planned[kind])}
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
