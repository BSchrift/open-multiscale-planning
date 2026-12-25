// Unmarking a finish from Done: its circle takes it back, with Undo, and its row stays where it is, unticked, so a slip
// is easy to see and to mark again. So it does unmarked from its popup, as the list's own read says what it showed that
// isn't done any more (done.unmarkedOf). The rows go once the list is left or shows something else.

import { useContext, useEffect, useRef, useState } from 'react';
import type { Sql } from '../../../core/db';
import { unmarkedOf } from '../../../core/done';
import type { DoneFinish, FinishDay, SeenFinish } from '../../../core/done';
import { remarkFinish, unmarkFinish } from '../../../core/tasks';
import { PaneShown } from '../../app/nav';
import { useApp, useMutation } from '../../app/store';
import { MilestoneDiamond } from '../../components/MilestoneDiamond';
import { CheckCircle } from '../../components/TaskRow';
import { useToast } from '../../components/Toast';
import { useFocusLanding } from '../../components/useFocusLanding';
import { useUndoable } from '../../components/useUndoable';

/** A finish as its row shows it: still done, or unmarked since the list was opened. */
export interface FinishRow {
  finish: DoneFinish;
  done: boolean;
}

/**
 * What a list has shown since it was opened, for its read to say which of it was unmarked. `showing` is what it shows,
 * such as its day or its search: another starts with nothing, as coming back to the screen does. `key` goes in the
 * read's deps.
 */
export function useSeenFinishes(showing: string) {
  const shown = useContext(PaneShown);
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    if (shown === false) setVisit((v) => v + 1);
  }, [shown]);
  const key = `${visit} ${showing}`;
  const seen = useRef({ key, finishes: new Map<string, SeenFinish>() });
  return {
    key,
    unmarked: async (sql: Sql, days: readonly FinishDay[]): Promise<SeenFinish[]> => {
      if (seen.current.key !== key) seen.current = { key, finishes: new Map() };
      const { finishes } = seen.current;
      const here = new Set(days.flatMap((d) => d.finished.map((f) => f.id)));
      const gone = await unmarkedOf(sql, [...finishes.values()].filter((s) => !here.has(s.finish.id)));
      for (const { date, finished } of days) for (const finish of finished) finishes.set(finish.id, { date, finish });
      return gone;
    },
  };
}

/** A day's finishes with those unmarked in their places, the oldest first. */
export function finishRows(day: FinishDay, unmarked: readonly SeenFinish[]): FinishRow[] {
  const rows = [
    ...day.finished.map((finish) => ({ finish, done: true })),
    ...unmarked.flatMap((u) => (u.date === day.date ? [{ finish: u.finish, done: false }] : [])),
  ];
  // A milestone comes after the task that reached it.
  const rank = (f: DoneFinish) => (f.type === 'task' ? 0 : 1);
  return rows.sort((a, b) => a.finish.at.localeCompare(b.finish.at) || rank(a.finish) - rank(b.finish));
}

/** Unmarks a finish, saying so with Undo, or marks one just unmarked done again, on its own day. */
export function useFinishMark(): (finish: DoneFinish, done: boolean, box: HTMLInputElement) => Promise<void> {
  const { clock, history } = useApp();
  const toast = useToast();
  const land = useFocusLanding();
  const { withUndo } = useUndoable();
  const remark = useMutation(async (w, finish: { id: string; task_id: string; at: string }) => {
    await remarkFinish(w, finish, clock);
    return true;
  });
  return async ({ id, task_id, at, title }, done, box) => {
    if (!task_id) return;
    if (done) {
      if (await remark.run({ id, task_id, at })) toast.show(`Marked ${title} done.`);
      return;
    }
    await withUndo((w) => unmarkFinish(w, { id, task_id }, clock, history.marked({ id: task_id, done_at: at })), `Unmarked ${title}`, {
      name: 'Unmark done',
      subject: { type: 'task', id: task_id },
      after: () => land(() => (box.isConnected ? box : null)),
    });
  };
}

/** A finish's mark: a task's circle, which unmarks it, or a milestone's diamond. */
export function FinishMark(props: { row: FinishRow; onMark: ReturnType<typeof useFinishMark> }) {
  const { finish, done } = props.row;
  if (finish.type === 'milestone') {
    return (
      <span className="donedia" aria-hidden="true">
        <MilestoneDiamond state={{ met: done }} />
      </span>
    );
  }
  return <CheckCircle checked={done} disabled={finish.deleted} label={`${finish.title} done`} onChange={(on, box) => void props.onMark(finish, on, box)} />;
}
