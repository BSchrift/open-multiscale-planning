// Ticking a day's list: a one off finishes as Mark done does on One offs, logging its finish; a project task or an
// Inbox item finishes as Mark done does on its project, which takes an Inbox item out of the Inbox. Each says so with
// Undo, and unticking a done row puts it back.

import { useRef } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { applyPlanChange } from '../../../core/plan';
import type { PlanChange } from '../../../core/plan';
import { closeTask, tickOneOff, untickOneOff } from '../../../core/tasks';
import { useApp, useMutation } from '../../app/store';
import { useToast } from '../Toast';

export function useDayTick() {
  const { clock } = useApp();
  const toast = useToast();
  // What each tick changed, for its untick and its Undo.
  const reverses = useRef(new Map<string, PlanChange>());
  const tick = useMutation(async (w, row: DayListRow) => {
    const { task } = row;
    reverses.current.set(task.id, task.kind === 'one_off' ? await tickOneOff(w, task.id, clock) : await closeTask(w, task.id, 'done', clock));
    return true;
  });
  const untick = useMutation(async (w, row: DayListRow) => {
    const { task } = row;
    // Forgotten once it's saved, not here: the web's database can run this again (SqlDriver.reopened).
    const reverse = reverses.current.get(task.id);
    if (reverse) await applyPlanChange(w, reverse);
    else if (row.completion) await untickOneOff(w, row.completion.id, clock);
    else await w.set('task', task.id, { done_at: null });
    return true;
  });
  const back = async (row: DayListRow) => {
    const done = await untick.run(row);
    if (done) reverses.current.delete(row.task.id);
    return done;
  };
  return {
    /** Ticks an open row, saying so with Undo, which calls onUndo once it's back. */
    tick: async (row: DayListRow, onUndo?: () => void) => {
      if (!(await tick.run(row))) return false;
      toast.show(`Marked ${row.task.title} done.`, {
        undo: async () => {
          await back(row);
          onUndo?.();
        },
      });
      return true;
    },
    untick: back,
  };
}
