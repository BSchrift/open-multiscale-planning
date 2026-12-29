// A one off with its tick and what's known about it, as on the One offs page: a past day shows Overdue. Its day and how it
// repeats are changed in its popup.

import { Fragment, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { applyPlanChange } from '../../../core/plan';
import type { PlanChange } from '../../../core/plan';
import { oneOffLine } from '../../../core/dayWords';
import { isRepeating } from '../../../core/schedule';
import type { OneOffRow as Row } from '../../../core/schedule';
import { tickOneOff, untickOneOff } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import { useShowCompleted } from '../../app/showCompleted';
import { useApp, useMutation, useToday } from '../../app/store';
import { Pill } from '../Pill';
import { useTickAway } from '../ShowCompleted';
import { useOpenTask } from '../task/TaskName';
import { Said, TaskRow } from '../TaskRow';

/**
 * Ticking and unticking rows. A tick keeps its exact reverse, so unticking in the same session also gives back the
 * blocks and picks it freed. `said` is a line for a live region. A one-time one ticked while completed tasks are
 * hidden goes out of view with a toast instead, so call this from the list rather than a row.
 */
export function useOneOffTick() {
  const { clock } = useApp();
  const reverses = useRef(new Map<string, PlanChange>());
  const [said, setSaid] = useState('');
  const showCompleted = useShowCompleted();
  const tickAway = useTickAway();
  const toggle = useMutation(async (w, row: Row) => {
    const { task } = row;
    if (!row.checked) {
      reverses.current.set(task.id, await tickOneOff(w, task.id, clock));
      return `${task.title} done`;
    }
    const reverse = reverses.current.get(task.id);
    reverses.current.delete(task.id);
    if (reverse) await applyPlanChange(w, reverse);
    else if (row.completion) await untickOneOff(w, row.completion.id, clock);
    else await w.set('task', task.id, { done_at: null });
    return `${task.title} not done`;
  });
  // A tick that takes its row out of view, with its change for the undo history.
  const tickOut = useMutation(async (w, row: Row) => {
    const reverse = await tickOneOff(w, row.task.id, clock);
    reverses.current.set(row.task.id, reverse);
    return { subject: { type: 'task' as const, id: row.task.id }, ...(await recorded(w.sql, reverse)) };
  });
  return {
    said,
    toggle: async (row: Row, box: HTMLInputElement) => {
      // A repeating one stays in view on its next date.
      if (!row.checked && !showCompleted && !isRepeating(row.task)) {
        return tickAway(box, row.task.title, () => tickOut.run(row));
      }
      const text = await toggle.run(row);
      if (text) setSaid(text);
    },
  };
}

/** A line's parts, 'Wed Oct 28,' then '15m', each kept whole on a line where it fits. */
const inParts = (line: string): ReactNode => {
  const parts = line.split(', ');
  if (parts.length < 2) return line;
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className="oopart">
        {part}
        {i < parts.length - 1 && <span className="oocomma">,</span>}
      </span>
    </Fragment>
  ));
};

/** pills: its tags, at the end of its line. line: in place of its usual one, such as Back's. under: more under that. */
export function OneOffRow(props: {
  row: Row;
  pills?: ReactNode;
  line?: ReactNode;
  under?: ReactNode;
  onToggle(row: Row, box: HTMLInputElement): void;
  onContextMenu?(event: MouseEvent<HTMLElement>): void;
}) {
  const { row } = props;
  const openTask = useOpenTask();
  const today = useToday();
  const words = oneOffLine(row, today);
  return (
    <TaskRow
      title={row.task.title}
      kind="one_off"
      data-task={row.task.id}
      checked={row.checked}
      line={props.line ?? (words.shown && <Said shown={inParts(words.shown)} said={words.said} />)}
      pills={
        words.overdue ? (
          <>
            <Pill>Overdue</Pill>
            {props.pills}
          </>
        ) : (
          props.pills
        )
      }
      details={!!row.task.notes}
      onOpen={() => openTask(row.task.id)}
      onToggle={(_, box) => props.onToggle(row, box)}
      onContextMenu={props.onContextMenu}
    >
      {props.under}
    </TaskRow>
  );
}
