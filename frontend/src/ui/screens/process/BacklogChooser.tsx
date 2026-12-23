// A goal's backlog as the item's place, from B on desktop: it swaps the picker for "Which goal?", where a goal's number,
// or a click, adds the item there, and Back or Esc puts the picker back. (In the place list, each goal's No project adds
// it at once, on both layouts.) The button says where the item goes, never just "Send". An item with a date says, before
// a goal is picked, that the date comes off, since backlog tasks have none.

import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../../components/ds/Button';

export interface BacklogGoal {
  id: string;
  title: string;
  /** Open tasks in its backlog. */
  open: number;
}

const tasksLine = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'} with no project`;

/** What filing it there changes: the date it has comes off. */
export const DateOff = (props: { id: string; when: string | null }) =>
  props.when && (
    <p id={props.id} className="pxdateoff">
      {`Its date, ${props.when}, comes off.`}
    </p>
  );

/** Desktop: the goals in place of the picker, numbered for their keys. */
export function BacklogChooser(props: {
  goals: readonly BacklogGoal[];
  /** The item's date, which filing it in a backlog takes off, or null. */
  dateOff: string | null;
  /** Number keys need what every single key needs: the device setting, or Option or Alt held. */
  keysOn: boolean;
  cap(k: string): ReactNode;
  onAdd(goalId: string): void;
  onBack(): void;
}) {
  const { goals, keysOn, cap, onAdd, onBack } = props;
  const head = useId();
  // Said with each goal, since focus goes straight to the first.
  const off = useId();
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({ goals, keysOn, onAdd, onBack });
  latest.current = { goals, keysOn, onAdd, onBack };

  useEffect(() => ref.current?.querySelector<HTMLButtonElement>('button[data-goal]')?.focus(), []);
  // Its own listener, as the picker has, since the card catches Esc before React would.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onKey = (event: KeyboardEvent) => {
      const now = latest.current;
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        now.onBack();
        return;
      }
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      if (!digit || event.metaKey || event.ctrlKey || !(now.keysOn || event.altKey)) return;
      const goal = now.goals[Number(digit) - 1];
      if (!goal) return;
      event.stopPropagation();
      event.preventDefault();
      now.onAdd(goal.id);
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div ref={ref} className="pxbacklogs" role="group" aria-labelledby={head}>
      <div className="between">
        <span id={head} className="strong">
          Which goal?
        </span>
        <Button size="compact" type="button" onClick={onBack}>
          Back
          {/* Esc needs nothing held. */}
          <kbd className="keycap" aria-hidden="true">
            Esc
          </kbd>
        </Button>
      </div>
      <DateOff id={off} when={props.dateOff} />
      <div className="pxbacklogrows">
        {goals.map((g, i) => (
          <Button
            key={g.id}
            className="pxbacklogrow"
            type="button"
            data-goal={g.id}
            aria-label={`Add to ${g.title}, ${tasksLine(g.open)}`}
            aria-describedby={props.dateOff ? off : undefined}
            {...(i < 9 ? { 'aria-keyshortcuts': `${i + 1} Alt+${i + 1}` } : {})}
            onClick={() => onAdd(g.id)}
          >
            {i < 9 && cap(String(i + 1))}
            <span className="grow">
              <span className="strong lineblock">{g.title}</span>
              <span className="small quiet lineblock">{tasksLine(g.open)}</span>
            </span>
          </Button>
        ))}
      </div>
    </div>
  );
}
