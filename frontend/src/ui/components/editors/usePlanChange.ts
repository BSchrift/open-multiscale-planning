import { useCallback } from 'react';
import { applyPlanChange } from '../../../core/plan';
import type { PlanChange, ScheduledWork } from '../../../core/plan';
import { scheduledWork } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import type { UndoStep } from '../../app/undoHistory';
import { useApp, useMutation } from '../../app/store';
import { useToast } from '../Toast';

/** A toast with Undo, and the step's name and subject for the undo history. `focusUndo` is for a control that goes with its change. */
type Said = { message?: undefined } | { message: string; name: string; subject: UndoStep['subject']; focusUndo?: boolean };

/**
 * Writes a plan change in one transaction and resolves to its exact reverse, with what it wrote. Pass the ids of tasks
 * the change closes, so their scheduled time is freed too. With a message, a toast offers Undo, from the undo history.
 */
export function usePlanChange() {
  const { clock } = useApp();
  const toast = useToast();
  const { run } = useMutation(async (w, make: (work: ScheduledWork) => PlanChange, closing: readonly string[]) =>
    recorded(w.sql, await applyPlanChange(w, make(closing.length ? await scheduledWork(w.sql, closing, clock) : {}))),
  );
  return useCallback(
    async (make: (work: ScheduledWork) => PlanChange, options: { closing?: readonly string[] } & Said = {}) => {
      const done = await run(make, options.closing ?? []);
      if (done && options.message) toast.show(options.message, { step: { name: options.name, subject: options.subject, ...done }, ...(options.focusUndo ? { focusUndo: true } : {}) });
      return done;
    },
    [run, toast],
  );
}
