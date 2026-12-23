// Needs a new time: one group above the projects, on every plan, for work missed or partly done that still needs a
// time, oldest first. Each task is in it once, not in its project as well. A row is answered in place, with one tap: a
// week pill puts it in the week planned or the week after at its time left, and Drop drops it. Rows hold still until
// the step is left: one added shows its week chosen, one ticked done is struck through, and one dropped is struck
// through with its own Undo. A task leaves the group once its missed block is 4 weeks old (core/queue.ts), and is an
// ordinary task in its project.

import { Button } from '../../../components/ds/Button';
import { KindMark } from '../../../components/ds/Parts';
import { formatMinutes } from '../../../../core/dates';
import { useOpenTask } from '../../../components/task/TaskName';
import { CheckCircle } from '../../../components/TaskRow';
import { WeekPills } from '../../../components/ds/WeekPills';
import type { WeekChoice } from '../../../components/ds/WeekPills';
import type { ListProps } from './Cards';
import type { PickTask } from './model';

function NewTimeRow(props: ListProps & { row: PickTask }) {
  const { row: r } = props;
  const openTask = useOpenTask();
  const done = props.isDone(r);
  const dropped = props.isDropped(r);
  const week: WeekChoice = r.c.picked ? 'this' : props.view.inNext.has(r.c.task.id) ? 'next' : null;
  return (
    <li className={`tk ntrow${done || dropped ? ' done' : ''}`} data-task={r.c.task.id} tabIndex={-1}>
      <span className="ckt">{!dropped && <CheckCircle checked={done} label={`Mark done: ${r.title}`} onChange={(on) => (on ? props.markDone(r) : props.undoDone(r))} />}</span>
      <span className="tkw">
        <button
          className="tt"
          type="button"
          aria-haspopup="dialog"
          aria-label={`${r.title}${done ? ', done' : dropped ? ', dropped' : ''}`}
          onClick={() => openTask(r.c.task.id, r.note)}
        >
          {r.title}
        </button>
        <span className="tm">
          <KindMark kind={r.where === 'One offs' ? 'oneoff' : 'project'} />
          {r.where} · {r.missed}
        </span>
      </span>
      {dropped ? (
        <span className="ntacts">
          <span>Dropped</span>
          <Button variant="link" type="button" aria-label={`Undo drop: ${r.title}`} onClick={() => props.undoDrop(r)}>
            Undo
          </Button>
        </span>
      ) : done ? (
        <span />
      ) : (
        <span className="ntacts">
          <WeekPills names={props.weekNames} value={week} letterKeys onChange={(to) => props.carriedWeek(r, to)} />
          <Button variant="destructive" size="compact" className="ntdrop" type="button" aria-label={`Drop ${r.where === 'One offs' ? 'one off' : 'task'}: ${r.title}`} onClick={() => props.dropTask(r)}>
            Drop
          </Button>
        </span>
      )}
    </li>
  );
}

export function NewTimeGroup(props: ListProps) {
  const { rows, minutes } = props.view.newTime;
  if (!rows.length) return null;
  return (
    <section className="card plist ntgroup" aria-label="Needs a new time">
      <div className="pproj">
        <h3 className="pph">
          <span className="pn">Needs a new time</span>
          <span className="ppr small">
            {rows.length} · {formatMinutes(minutes)}
          </span>
        </h3>
        <ul className="picklist">
          {rows.map((r) => (
            <NewTimeRow key={r.c.task.id} {...props} row={r} />
          ))}
        </ul>
      </div>
    </section>
  );
}
