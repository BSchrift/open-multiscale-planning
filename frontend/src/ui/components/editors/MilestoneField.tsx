// A new task's milestone, in the forms that add one to a project. Without one the task goes to Project end, so it starts
// as Add to milestone, which shows the choice; the choice's × takes it away again.

import { useId, useRef } from 'react';
import type { Milestone } from '../../../core/types';
import { Button } from '../ds/Button';

export function MilestoneField(props: {
  /** The project's, in order. With none there's nothing to add to, so nothing shows. */
  milestones: readonly Milestone[];
  /** The milestone's id, '' while the choice shows with none chosen, or null for Add to milestone. */
  value: string | null;
  onChange(value: string | null): void;
  /** The label over its field, as the fields around it have theirs. */
  className?: string;
  labelClass?: string;
}) {
  const { value, onChange } = props;
  const id = useId();
  // Add to milestone hands focus on to the choice, and × back to it, so a keyboard carries on from what it pressed.
  const moved = useRef(false);
  const land = (el: HTMLElement | null) => {
    if (!el || !moved.current) return;
    moved.current = false;
    el.focus();
  };
  const show = (next: '' | null) => {
    moved.current = true;
    onChange(next);
  };
  if (!props.milestones.length) return null;
  if (value === null) {
    return (
      <div className="whenadd">
        <Button ref={land} variant="quiet" size="compact" icon="plus" type="button" onClick={() => show('')}>
          Add to milestone
        </Button>
      </div>
    );
  }
  return (
    <div className={`${props.className ?? 'popfield'} whenfield`}>
      <label className={props.labelClass} htmlFor={id}>
        Milestone
      </label>
      <div className="whenline">
        <select
          ref={land}
          id={id}
          className="field"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          // On a Mac, Enter on a closed select sends its form, so one meant to open a choice just shown would add the task.
          onKeyDown={(event) => event.key === 'Enter' && !value && event.preventDefault()}
        >
          <option value="">Choose a milestone</option>
          {props.milestones.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>
        <Button variant="icon" size="compact" icon="close" label="Remove from milestone" type="button" onClick={() => show(null)} />
      </div>
    </div>
  );
}
