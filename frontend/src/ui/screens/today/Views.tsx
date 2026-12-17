// Next up, Today's face when nothing is on the calendar.

import { startTaskNow } from '../../../core/blocks';
import type { Clock } from '../../../core/clock';
import { formatDate, formatMinutes, formatTime, today } from '../../../core/dates';
import { isLater } from '../../../core/later';
import { minutesLeft } from '../../../core/plan';
import { welcomeOptions } from '../../../core/queue';
import type { Task } from '../../../core/types';
import { useApp, useMutation } from '../../app/store';
import { TaskName } from '../../components/task/TaskName';
import type { TodayData } from './data';
import { Button } from '../../components/ds/Button';

const minutesLabel = (t: Task) => (minutesLeft(t) ? formatMinutes(minutesLeft(t)) : '');

/**
 * Tasks to offer for today, leaving out those set to Later (core/later.ts).
 * shortcut: read without the clocks laterData compares, as Week's offers are (screens/week/data.ts).
 */
const forNow = (tasks: readonly Task[], clock: Clock) => tasks.filter((t) => !isLater(t, today(clock)));

/** With nothing on the calendar: a few things to start, one from each project or One offs, soonest first. */
export function NextUp(props: { data: TodayData; onStarted?(): void }) {
  const { data } = props;
  const { clock, layout } = useApp();
  const start = useMutation((w, taskId: string) => startTaskNow(w, taskId, clock));
  const projects = new Map(data.projects.map((p) => [p.id, p]));
  const rows = welcomeOptions(forNow(data.tasks, clock), data.milestones, data.projects, clock);
  const sub = (t: Task) => {
    const due = t.next_due ?? (t.schedule?.type === 'once' ? t.schedule.from : null);
    const where = t.kind === 'one_off' ? ['One off', due ? `due ${formatDate(due)}` : ''] : [projects.get(t.project_id ?? '')?.title ?? ''];
    return [...where, minutesLabel(t)].filter(Boolean).join(', ');
  };
  const busy = data.events;
  const phone = layout === 'phone';

  return (
    <section className="stack8" aria-label="Next up">
      <h3>Next up</h3>
      {rows.length === 0 && <p className="quiet">Nothing to start.</p>}
      <div className="card">
        {rows.map((t) => (
          <div key={t.id} className={phone ? 'rowline' : 'qrow'}>
            <div className={phone ? 'between' : undefined}>
              <div>
                <div>
                  <TaskName className="rowname" id={t.id} title={t.title} details={!!t.notes} />
                </div>
                <div className="small quiet">{sub(t)}</div>
              </div>
              {phone && (
                <Button type="button" aria-label={`Start ${t.title}`} disabled={start.pending} onClick={() => void start.run(t.id).then(props.onStarted)}>
                  Start
                </Button>
              )}
            </div>
            {!phone && (
              <Button size="compact" type="button" aria-label={`Start ${t.title}`} disabled={start.pending} onClick={() => void start.run(t.id)}>
                Start
              </Button>
            )}
          </div>
        ))}
      </div>
      {busy.length > 0 && (
        <p className="small quiet">
          Busy {formatTime(busy.reduce((a, e) => (e.start < a ? e.start : a), busy[0]!.start), clock.zone())} to{' '}
          {formatTime(busy.reduce((a, e) => (e.end > a ? e.end : a), busy[0]!.end), clock.zone())}, from your calendars.
        </p>
      )}
    </section>
  );
}
