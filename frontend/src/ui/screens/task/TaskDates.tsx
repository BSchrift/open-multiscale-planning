// A task's dates in its popup, for wherever Belongs to has it going, with the rules One offs and Process use: a one off
// repeats or has a day or a run of days, as the add form sets them; a project's task or an Inbox item has a day or a run
// and never repeats; and a goal's backlog has none, as Belongs to's note says. One day can have a time range, and a one
// off's a set time, which ends where the popup's Time estimate does. Apart from all of that, each can have a deadline.
// They save with the rest of the popup, on Save.

import type { ReactNode } from 'react';
import { deadlineOf, isRepeating, planOf, samePlan, sameSchedule, scheduledDue, whenSet } from '../../../core/schedule';
import type { Fields, LocalDate, Minutes, Task } from '../../../core/types';
import { draftPlan, draftSchedule, repeatWhen, scheduleError } from '../../components/oneoff/draft';
import type { OneOffDraft } from '../../components/oneoff/draft';
import { RepeatFields } from '../../components/oneoff/OneOffForm';

/** What a task's dates can be where it's going. */
export type DatesFor = 'one_off' | 'project' | 'inbox' | 'backlog';

/** A project's task takes only the draft's date or range. */
const onceOf = (d: OneOffDraft): OneOffDraft => ({ ...d, type: 'once' });

/** Why the dates can't be saved yet, or null. */
export function datesError(kind: DatesFor, d: OneOffDraft): string | null {
  return kind === 'one_off' ? scheduleError(d) : kind === 'backlog' ? null : scheduleError(onceOf(d));
}

/**
 * The fields the dates write: none while they're as the popup opened them, so a schedule the form can't show, such as
 * every 2 weeks, is never rewritten by saving something else, and none when they say what the task has. Moved, it
 * always takes them, since the move's own fields leave dates to these. A backlog's are cleared by
 * the move itself.
 */
export function datesFields(
  kind: DatesFor,
  d: OneOffDraft,
  opened: OneOffDraft,
  task: Task,
  lastDone: LocalDate | null,
  today: LocalDate,
  moved: boolean,
): Fields<'task'> {
  if (kind === 'backlog' || (!moved && JSON.stringify(d) === JSON.stringify(opened))) return {};
  if (kind === 'one_off' && d.type !== 'once') {
    const schedule = draftSchedule(d);
    const when = Object.entries(repeatWhen(d, schedule)).filter(([k, v]) => v !== ((task as unknown as Record<string, unknown>)[k] ?? null));
    return {
      ...(moved || !sameSchedule(schedule, task.schedule) ? { schedule, next_due: scheduledDue(schedule, task, lastDone, today) } : {}),
      ...Object.fromEntries(when),
      ...(task.planned_for ? { planned_for: null } : {}),
    };
  }
  // A set time is only a one off's.
  const plan = draftPlan(kind === 'one_off' ? d : { ...onceOf(d), tod: d.tod === 'at' ? 'none' : d.tod });
  const due = d.due || null;
  if (!moved && !isRepeating(task) && samePlan(plan, planOf(task)) && due === deadlineOf(task)) return {};
  return { ...whenSet(task, plan, due), ...(kind !== 'one_off' && !plan && !due ? { schedule: null } : {}) };
}

/** Where none apply, why. A backlog's is left to Belongs to's note while that says it, as a task moves in with dates. */
const NONE: Partial<Record<DatesFor, string>> = {
  backlog: 'Tasks with no project have no date.',
};

export function TaskDates(props: {
  kind: DatesFor;
  draft: OneOffDraft;
  put(patch: Partial<OneOffDraft>): void;
  said?: boolean;
  /** Its week, beside Add day. */
  week?: ReactNode;
  /** The popup's Time estimate, which a set time's end shows and sets. */
  estimate: Minutes;
  onEstimate(minutes: Minutes): void;
}) {
  const { kind, draft, put } = props;
  const none = NONE[kind];
  if (none && props.said && !props.week) return null;
  return (
    <div className="stack8 taskpopdates">
      {none ? (props.week || <p className="small quiet">{none}</p>) : (
        <RepeatFields week={props.week} draft={kind === 'one_off' ? draft : onceOf(draft)} put={put} onceOnly={kind !== 'one_off'} estimate={props.estimate} onEstimate={props.onEstimate} />
      )}
    </div>
  );
}
