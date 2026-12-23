// A change written in one transaction, then said in a toast whose Undo undoes it from the undo history.
//
//   const { withUndo } = useUndoable();
//   await withUndo((w) => removeBlock(w, id), `Removed ${title}`, { name: 'Remove', subject: { type: 'time_block', id } }, { focusUndo: true });

import { useCallback } from 'react';
import type { PlanChange } from '../../core/plan';
import type { Writer } from '../../core/records';
import { recorded } from '../../core/undo';
import type { Recorded } from '../../core/undo';
import { useMutation } from '../app/store';
import { useToastOr } from './Toast';
import type { Say, ToastStep } from './Toast';

/**
 * `run` writes a change and resolves to its reverse with what it wrote, for the undo history, or undefined when it didn't
 * save. `withUndo` also says it, with Undo, in a message that can be made from the reverse, and resolves to the reverse.
 * say: where its messages go instead of the app's toast.
 */
export function useUndoable(say?: Say) {
  const toast = useToastOr(say);
  const { run, pending } = useMutation(async (w, fn: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await fn(w)));
  const withUndo = useCallback(
    async <C extends PlanChange>(
      fn: (w: Writer) => Promise<C>,
      message: string | ((reverse: C) => string),
      step: Omit<ToastStep, keyof Recorded>,
      options: { focusUndo?: boolean } = {},
    ) => {
      const done = await run(fn);
      if (!done) return undefined;
      const reverse = done.reverse as C;
      toast.show(typeof message === 'function' ? message(reverse) : message, { ...options, step: { ...step, ...done } });
      return reverse;
    },
    [run, toast],
  );
  return { run, pending, withUndo };
}
