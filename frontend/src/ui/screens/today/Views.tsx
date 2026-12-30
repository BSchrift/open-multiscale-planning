// Next up, Today's face when nothing is on the calendar.

import { startTaskNow } from '../../../core/blocks';
import type { Clock } from '../../../core/clock';
import { formatDate, formatMinutes, formatTime, today } from '../../../core/dates';
import { isLater } from '../../../core/later';
import { minutesLeft } from '../../../core/plan';
import { welcomeOptions } from '../../../core/queue';
import { dayWhen, isRepeating } from '../../../core/schedule';
import type { Task } from '../../../core/types';
import { useApp, useMutation } from '../../app/store';
import { TaskName } from '../../components/task/TaskName';
import type { TodayData } from './data';
import { Button } from '../../components/ds/Button';
import { TagPills } from '../../components/ds/TagPill';
import { nothingTagged } from '../../components/ds/TagFilter';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { matchesFilter, tagsOf, tagsShown } from '../../../core/tags';

const minutesLabel = (t: Task) => (minutesLeft(t) ? formatMinutes(minutesLeft(t)) : '');

/**
 * Tasks to offer for today, leaving out those set to Later (core/later.ts).
 * shortcut: read without the clocks laterData compares, as Week's offers are (screens/week/data.ts).
 */
const forNow = (tasks: readonly Task[], clock: Clock) => tasks.filter((t) => !isLater(t, today(clock)));

/** With nothing on the calendar: a few things to start, one from each project or One offs, soonest first. */
/** tags: the tag filter, which leaves only the tasks with its tags, and the rows' pills. */
export function NextUp(props: { data: TodayData; onStarted?(): void; tags?: CalendarTags }) {
  const { data } = props;
  const { clock, layout } = useApp();
  const start = useMutation((w, taskId: string) => startTaskNow(w, taskId, clock));
  const projects = new Map(data.projects.map((p) => [p.id, p]));
  const filter = props.tags?.filter ?? null;
  const rows = welcomeOptions(forNow(data.tasks, clock), data.milestones, data.projects, clock).filter((t) => matchesFilter(tagsOf(t.tags), filter));
  const pills = (t: Task) => {
    const shown = props.tags ? tagsShown(tagsOf(t.tags), filter) : [];
    return shown.length > 0 && <TagPills tags={shown} colourOf={props.tags!.colourOf} size="meta" />;
  };
  const sub = (t: Task) => {
    const when = isRepeating(t) ? t.next_due && `due ${formatDate(t.next_due)}` : dayWhen(t);
    const where = t.kind === 'one_off' ? ['One off', when || ''] : [projects.get(t.project_id ?? '')?.title ?? ''];
    return [...where, minutesLabel(t)].filter(Boolean).join(', ');
  };
  const busy = data.events;
  const phone = layout === 'phone';

  return (
    <section className="stack8" aria-label="Next up">
      <h3>Next up</h3>
      {rows.length === 0 && <p className="quiet">{filter ? nothingTagged('Next up', filter) : 'Nothing to start.'}</p>}
      <div className="card">
        {rows.map((t) => (
          <div key={t.id} className={phone ? 'rowline' : 'qrow'}>
            <div className={phone ? 'between' : undefined}>
              <div>
                <div>
                  <TaskName className="rowname" id={t.id} title={t.title} details={!!t.notes} />
                </div>
                <div className="small quiet rowmeta">
                  {sub(t)}
                  {pills(t)}
                </div>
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
          {`Busy ${formatTime(busy.reduce((a, e) => (e.start < a ? e.start : a), busy[0]!.start), clock.zone())} to ${formatTime(busy.reduce((a, e) => (e.end > a ? e.end : a), busy[0]!.end), clock.zone())}, from your calendars.`}
        </p>
      )}
    </section>
  );
}
