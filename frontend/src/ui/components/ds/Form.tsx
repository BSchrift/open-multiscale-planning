// A form's row (docs/design.md): its label above the field, help under it, and the field's error, tied to the field
// so a screen reader reads it with the field's name. Invalid, the field draws a 2px --danger edge.

import { useId } from 'react';
import type { ReactNode, Ref } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import './parts.css';

/** What a field takes from its row: its id, and the description and invalid state its help and error give it. */
export interface FieldProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

/** An error under its field, with the warning icon. The id is what the field's aria-describedby names. */
export function FieldError(props: { id: string; children: ReactNode }) {
  return (
    <p id={props.id} className="fielderr">
      <Icon name="warning" size={16} />
      {props.children}
    </p>
  );
}

/**
 * A field that opens something to choose from: ChoiceField's list, PlacePicker's places, or the platform's own date
 * picker. One look and one name for all three, its label then its value: "Repeats, Every week". The value shows whole
 * and wraps, after `lead`, such as a place's KindMark. `opens` says what it opens, but for a date, whose picker is the
 * platform's.
 */
export function FieldButton(props: {
  label: string;
  /** The value shown, or what to do with none chosen, such as Choose. */
  value: string;
  /** No value yet, so the words are muted. */
  empty?: boolean;
  onOpen(): void;
  /** What opens, and whether it's open. */
  opens?: 'dialog' | 'listbox';
  open?: boolean;
  lead?: ReactNode;
  icon?: IconName;
  buttonRef?: Ref<HTMLButtonElement>;
  field?: Partial<FieldProps>;
}) {
  return (
    <button
      ref={props.buttonRef}
      type="button"
      className={`fieldbtn${props.empty ? ' empty' : ''}`}
      {...props.field}
      aria-label={`${props.label}, ${props.value}`}
      aria-haspopup={props.opens}
      aria-expanded={props.opens ? !!props.open : undefined}
      onClick={props.onOpen}
    >
      {props.lead}
      <span className="fieldvalue">{props.value}</span>
      <Icon name={props.icon ?? 'chevron-down'} size={16} />
    </button>
  );
}

export function FormRow(props: { label: string; help?: string; error?: string | undefined; className?: string; children(field: FieldProps): ReactNode }) {
  const id = useId();
  const described = [props.help && `${id}-help`, props.error && `${id}-error`].filter(Boolean).join(' ');
  const field: FieldProps = { id, ...(described ? { 'aria-describedby': described } : {}), ...(props.error ? { 'aria-invalid': true as const } : {}) };
  return (
    <div className={`formrow${props.className ? ` ${props.className}` : ''}`}>
      <label htmlFor={id}>{props.label}</label>
      {props.children(field)}
      {props.help && (
        <span id={`${id}-help`} className="fieldhelp">
          {props.help}
        </span>
      )}
      {props.error && (
        // Said as it appears, and read with the field from then on.
        <div role="alert">
          <FieldError id={`${id}-error`}>{props.error}</FieldError>
        </div>
      )}
    </div>
  );
}
