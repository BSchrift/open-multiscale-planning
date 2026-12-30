// Taking a task out of the week it was added to, from its row (GiveDay): it asks first about its blocks still to come
// there, as Pick tasks does, and Undo puts back all of it.

import { localDate, weekStart } from '../../../core/dates';
import { weekSaid } from '../../../core/dayWords';
import { scheduledWork } from '../../../core/tasks';
import type { LocalDate, Task } from '../../../core/types';
import { useApp } from '../../app/store';
import { useUnpickAsk } from '../../screens/planning/pick/UnpickAsk';
import { useWeekActions } from '../../screens/week/useWeekActions';

export function useTakeOut(week: LocalDate, today: LocalDate) {
  const { db, clock } = useApp();
  const act = useWeekActions();
  const { ask, asking } = useUnpickAsk();
  /** onGo: as it goes, before its row does. undone: once Undo has put it back. */
  const takeOut = async (task: Task, onGo: () => void, undone: () => void) => {
    const ahead = (await scheduledWork(db, [task.id], clock)).blocks.filter((b) => weekStart(localDate(b.start, clock.zone())) === week);
    const n = ahead.length;
    const words = { label: `Remove ${task.title} from ${weekSaid(week, weekStart(today))}`, keep: n === 1 ? 'Keep its block' : `Keep its ${n} blocks` };
    const answer = n ? await ask(task.title, n, false, words) : 'keep';
    if (answer === 'cancel') return;
    onGo();
    void act.takeOut(task, week, undone, answer === 'take' ? ahead.map((b) => b.id) : []);
  };
  return { takeOut, asking };
}
