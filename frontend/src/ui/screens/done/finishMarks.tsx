// Unmarking a finish from Done: its circle takes it back, with Undo, and its row stays where it is, unticked, so a slip
// is easy to see and to mark again. The row goes once the list is left or shows something else.

import { useContext, useEffect, useState } from 'react';
import type { DoneFinish } from '../../../core/done';
import { remarkFinish, unmarkFinish } from '../../../core/tasks';
import type { LocalDate } from '../../../core/types';
import { PaneShown } from '../../app/nav';
import { useApp, useMutation } from '../../app/store';
import { MilestoneDiamond } from '../../components/MilestoneDiamond';
import { CheckCircle } from '../../components/TaskRow';
import { useToast } from '../../components/Toast';
import { useUndoable } from '../../components/useUndoable';

/** One day's finishes, as a list draws them. */
export interface FinishDay {
  date: LocalDate;
  finished: DoneFinish[];
}

export interface ShownFinish {
  finish: DoneFinish;
  /** Still done: not so once unmarked here. */
  done: boolean;
}

/** showing: what the list shows, such as its day or its search. A new one starts with nothing kept. */
export function useFinishMarks(showing: string) {
  const { clock, history } = useApp();
  const toast = useToast();
  const { withUndo } = useUndoable();
  const [kept, setKept] = useState<readonly { date: LocalDate; finish: DoneFinish }[]>([]);
  const [seen, setSeen] = useState(showing);
  if (seen !== showing) {
    setSeen(showing);
    setKept([]);
  }
  const shown = useContext(PaneShown);
  useEffect(() => {
    if (shown === false) setKept([]);
  }, [shown]);
  const remark = useMutation(async (w, finish: { id: string; task_id: string; at: string }) => {
    await remarkFinish(w, finish, clock);
    return true;
  });

  return {
    kept,
    /** A day's finishes with those unmarked here in their places. order: 1 with the oldest first, -1 with the newest. */
    rows: (day: FinishDay, order: 1 | -1): ShownFinish[] => {
      const here = new Set(day.finished.map((f) => f.id));
      const gone = kept.filter((k) => k.date === day.date && !here.has(k.finish.id));
      const all = [...day.finished.map((finish) => ({ finish, done: true })), ...gone.map(({ finish }) => ({ finish, done: false }))];
      // A milestone comes after the task that reached it.
      const rank = (f: DoneFinish) => (f.type === 'task' ? 0 : 1);
      return all.sort((a, b) => order * (a.finish.at.localeCompare(b.finish.at) || rank(a.finish) - rank(b.finish)));
    },
    flip: async (day: FinishDay, finish: DoneFinish, done: boolean) => {
      const { id, task_id, at, title } = finish;
      if (!task_id) return;
      if (done) {
        if (await remark.run({ id, task_id, at })) toast.show(`Marked ${title} done.`);
        return;
      }
      // A milestone it reached goes back with it, so its row stays too. Kept before the save, whose read takes them away.
      const with_ = day.finished.filter((f) => f === finish || (f.type === 'milestone' && f.at === at && f.project === finish.project));
      setKept((k) => [...k.filter((x) => !with_.some((f) => f.id === x.finish.id)), ...with_.map((f) => ({ date: day.date, finish: f }))]);
      await withUndo((w) => unmarkFinish(w, { id, task_id }, clock, history.marked({ id: task_id, done_at: at })), `Unmarked ${title}`, {
        name: 'Unmark done',
        subject: { type: 'task', id: task_id },
      });
    },
  };
}

export type FinishMarks = ReturnType<typeof useFinishMarks>;

/** A finish's mark: a task's circle, which unmarks it, or a milestone's diamond. */
export function FinishMark(props: { row: ShownFinish; onFlip(done: boolean): void }) {
  const { finish, done } = props.row;
  if (finish.type === 'milestone') {
    return (
      <span className="donedia" aria-hidden="true">
        <MilestoneDiamond state={{ met: done }} />
      </span>
    );
  }
  return <CheckCircle checked={done} disabled={finish.deleted} label={`${finish.title} done`} onChange={props.onFlip} />;
}
