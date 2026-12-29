// Unscheduled, first in the popup of work that waits for a time this week, wherever it opens from, drawn as a block's
// section is: how much waits, the times suggested for it, Choose a time to place it by hand on Week, and the ways out of
// the week. Skip takes one set day of a practice, Remove from this week the rest, and Drop gives up work that didn't get
// done. Each saves at once with Undo. Placed, or out of the week, the section goes and focus lands on the popup's name.

import { useContext, useId, useRef } from 'react';
import type { Clock } from '../../../core/clock';
import { addDays, formatDay, formatTimeOfDay, formatWeekdayLong, thisWeek, today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { needsNewTime, weekPicks } from '../../../core/queries';
import { isOpenTask } from '../../../core/tasks';
import type { Practice, Task } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { LeavePopup } from '../../components/blocks/BlockSection';
import { dayWord } from '../../components/blocks/describe';
import { Button } from '../../components/ds/Button';
import { useFocusLanding } from '../../components/useFocusLanding';
import type { LaneItem } from '../week/data';
import { useWeekActions } from '../week/useWeekActions';

/**
 * What waits for a time this week of a task or a practice, whose set days wait one by one. The week is read only for a
 * task picked for it or whose time didn't get done, since only those can wait; and work passed over at the last
 * planning is out of the week.
 */
export async function unscheduledItems(sql: Sql, clock: Clock, of: { task: Task } | { practice: Practice }): Promise<LaneItem[]> {
  const week = thisWeek(clock);
  if ('task' in of) {
    const { id, kind } = of.task;
    if (!isOpenTask(of.task) || kind === 'inbox' || kind === 'planning') return [];
    const [picks, queue] = await Promise.all([weekPicks(sql, week), needsNewTime(sql)]);
    if (!picks.some((p) => p.task_id === id) && !queue.some((q) => q.id === id)) return [];
  } else if (of.practice.state !== 'active') return [];
  // Its code loads with the read, as Schedule…'s does, rather than with the popup.
  const { loadWeek, weekModel } = await import('../week/data');
  const { waiting } = weekModel(await loadWeek(sql, clock, week), clock);
  return waiting.filter((x) => !x.carried?.stale && ('task' in of ? x.task?.id === of.task.id : x.practice?.id === of.practice.id));
}

/** Drawn even with nothing waiting, when it shows nothing, so it's still there to land focus once its last item goes. */
export function UnscheduledSection(props: { items: readonly LaneItem[] }) {
  const item = props.items[0];
  const { clock } = useApp();
  const nav = useNav();
  const act = useWeekActions();
  const leave = useContext(LeavePopup);
  const land = useFocusLanding();
  const ref = useRef<HTMLElement>(null);
  const headId = useId();
  if (!item) return null;
  const on = today(clock);
  const week = thisWeek(clock);
  // A practice's set day.
  const set = item.practice && item.dates ? item.dates.from : null;
  const landHere = () => {
    const name = ref.current?.closest('.taskpop')?.querySelector<HTMLElement>('h2') ?? null;
    land(() => ref.current ?? name);
  };
  const run = (change: () => unknown) => () => {
    landHere();
    void change();
  };
  // Next week's time, offered when nothing fits this one, says its date.
  const dayOf = (date: string) => (date > addDays(week, 6) ? formatDay(date) : dayWord(date, on));
  return (
    <section ref={ref} className="blocksec stack8" aria-labelledby={headId} tabIndex={-1}>
      <div>
        <h3 id={headId}>Unscheduled</h3>
        <p className="small">{set ? `${dayWord(set, on)}, ${item.line.replace(' · ', ', ')}` : item.line.replace(' · ', ', ')}</p>
      </div>
      {item.offers.length === 0 && <p className="small">{set ? `No open time on ${formatWeekdayLong(set)}.` : 'No open time this week.'}</p>}
      <div className="row blocksecacts" role="group" aria-label="Suggested times">
        {item.offers.map((o) => (
          <Button key={`${o.date}${o.start}`} size="compact" type="button" onClick={run(() => act.place(item, o))}>
            {`${dayOf(o.date)}, ${formatTimeOfDay(o.start)}`}
          </Button>
        ))}
        {/* Week would close a flow it opened over, such as planning's, so there only the suggested times are offered. */}
        {!nav.flow && (
          <div className="whenadd">
            <Button variant="quiet" size="compact" type="button" onClick={() => (leave?.() ?? true) && nav.go('week', { place: item.id })}>
              Choose a time
            </Button>
          </div>
        )}
      </div>
      {item.note && <p className="small">{item.note}</p>}
      <div className="row blocksecacts">
        {set && (
          <Button size="compact" type="button" onClick={run(() => act.skipDay(item, week))}>
            Skip {formatWeekdayLong(set)}
          </Button>
        )}
        {(item.practice || item.picked) && (
          <Button size="compact" type="button" onClick={run(() => act.takeOut(item, week))}>
            Remove from this week
          </Button>
        )}
        {item.carried && (
          <Button variant="destructive" size="compact" type="button" onClick={run(() => act.drop(item.carried!, item.task))}>
            Drop
          </Button>
        )}
      </div>
    </section>
  );
}
