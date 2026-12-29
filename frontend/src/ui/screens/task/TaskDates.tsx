// A task's dates in its popup, for wherever Belongs to has it going, with the rules One offs and Process use: a one off
// repeats or has a day or a run of days, as the add form sets them; a project's task or an Inbox item has a day or a run
// and never repeats; and a goal's backlog has none, as Belongs to's note says. One day can be a deadline, or have a time
// range, and a one off's a set time. They save with the rest of the popup, on Save.

import { useEffect, useId, useRef } from 'react';
import { sameSchedule, scheduledDue, setOnceDates } from '../../../core/schedule';
import type { Fields, LocalDate, Task } from '../../../core/types';
import { draftSchedule, scheduleError, whenFields } from '../../components/oneoff/draft';
import type { OneOffDraft } from '../../components/oneoff/draft';
import { Icon } from '../../components/ds/Icon';
import { RepeatFields } from '../../components/oneoff/OneOffForm';

/** What a task's dates can be where it's going. */
export type DatesFor = 'one_off' | 'project' | 'inbox' | 'backlog';

/** A project's task takes only the draft's date or range. */
const onceOf = (d: OneOffDraft): OneOffDraft => ({ ...d, type: 'once' });

/** Why the dates can't be saved yet, or null. */
export function datesError(kind: DatesFor, d: OneOffDraft): string | null {
  return kind === 'one_off' ? scheduleError(d) : kind === 'backlog' ? null : scheduleError(onceOf(d));
}

/** Of the deadline and time of day fields, those that change what the task has. */
function whenChanges(d: OneOffDraft, task: Task): Fields<'task'> {
  const when = whenFields(d, draftSchedule(d));
  return Object.fromEntries(Object.entries(when).filter(([k, v]) => v !== ((task as unknown as Record<string, unknown>)[k] ?? null)));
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
  if (!moved && JSON.stringify(d) === JSON.stringify(opened)) return {};
  if (kind === 'one_off') {
    const schedule = draftSchedule(d);
    return {
      ...(moved || !sameSchedule(schedule, task.schedule) ? { schedule, next_due: scheduledDue(schedule, task, lastDone, today) } : {}),
      ...whenChanges(d, task),
    };
  }
  if (kind === 'backlog') return {};
  const once = onceOf(d);
  const fields = d.from ? setOnceDates(d.from, d.ranged ? d.to || null : null) : { schedule: null, next_due: null };
  return { ...(moved || !sameSchedule(fields.schedule, task.schedule) ? fields : {}), ...whenChanges({ ...once, tod: once.tod === 'at' ? 'none' : once.tod }, task) };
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
  /** Why they can't be saved yet, said under them and brought into view. */
  error?: string;
}) {
  const { kind, draft, put } = props;
  const none = NONE[kind];
  const wrong = useRef<HTMLDivElement>(null);
  const wrongId = useId();
  useEffect(() => {
    if (props.error) wrong.current?.scrollIntoView?.({ block: 'nearest' });
  }, [props.error]);
  if (none && props.said) return null;
  return (
    <div className="stack8 taskpopdates" role="group" aria-label="When" aria-describedby={props.error ? wrongId : undefined}>
      {none ? <p className="small quiet">{none}</p> : <RepeatFields draft={kind === 'one_off' ? draft : onceOf(draft)} put={put} onceOnly={kind !== 'one_off'} />}
      {props.error && (
        <div ref={wrong} id={wrongId} className="fielderr" role="alert">
          <Icon name="warning" size="text" />
          {props.error}
        </div>
      )}
    </div>
  );
}
