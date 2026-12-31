// A task's deadline, a field of its own beside its day: the day it must be done by, which never says when it's planned
// for. The same in Capture, the task popup, One offs' add form and Process. A plan after it is allowed, with a warning.

import { useId } from 'react';
import type { Ref } from 'react';
import { isDay } from '../../core/dates';
import type { LocalDate } from '../../core/types';
import { Button } from './ds/Button';
import { LateStatus, plannedLateText } from './LateWarning';

export function DeadlineField(props: {
  /** As an <input type="date"> value: '' while none is chosen. */
  value: string;
  /** The last day it's planned for, or '' with none. */
  planned: LocalDate | '';
  onChange(value: string): void;
  onClear(): void;
  inputRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
  /** Its Clear button beside Capture's smaller fields. */
  compact?: boolean;
}) {
  const id = useId();
  const late = isDay(props.value) && props.planned > props.value;
  return (
    <div className="stack8 whenfield whendue">
      <label className="small quiet" htmlFor={id}>
        Deadline
      </label>
      <div className="whenline">
        <input
          id={id}
          ref={props.inputRef}
          className="field"
          type="date"
          value={props.value}
          autoFocus={props.autoFocus}
          {...(late ? { 'aria-describedby': `${id}-late` } : {})}
          onChange={(e) => props.onChange(e.target.value)}
        />
        <Button variant="icon" {...(props.compact ? { size: 'compact' as const } : {})} icon="close" label="Clear deadline" type="button" onClick={props.onClear} />
      </div>
      <LateStatus id={`${id}-late`} text={late ? plannedLateText(props.value as LocalDate) : null} />
    </div>
  );
}

/** What brings it: + Add deadline. */
export function AddDeadline(props: { buttonRef?: Ref<HTMLButtonElement>; onClick(): void }) {
  return (
    <div className="whenadd whendue">
      <Button ref={props.buttonRef} variant="quiet" size="compact" type="button" icon="plus" onClick={props.onClick}>
        Add deadline
      </Button>
    </div>
  );
}
