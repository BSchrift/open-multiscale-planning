// The design system's smaller controls (docs/design.md): a toggle chip, which grows with its words and leads with a done
// icon when it's on, a switch, a segmented control and a labelled
// text field. Each keeps the native element and its keyboard behaviour; the look is in ds.css.

import { useId } from 'react';
import type { ComponentPropsWithRef, ReactNode, Ref } from 'react';
import { Icon } from './Icon';

/** A toggle chip, such as a filter: a button that says whether it's on, and shows it in the chosen look. */
export function Chip(props: Omit<ComponentPropsWithRef<'button'>, 'type'> & { pressed: boolean }) {
  const { pressed, className, children, ...rest } = props;
  return (
    <button {...rest} type="button" className={`chip${className ? ` ${className}` : ''}`} aria-pressed={pressed}>
      {pressed && <Icon name="done" size={16} />}
      {children}
    </button>
  );
}

/** An on-off setting, such as Add to this week: a switch named by its label, the track and thumb drawn beside it. */
export function Switch(props: {
  checked: boolean;
  onChange(next: boolean): void;
  label?: ReactNode;
  /** Its name, where a row beside it shows the words. */
  'aria-label'?: string;
  className?: string;
  /** A key that flips it, as aria-keyshortcuts names it. */
  keys?: string | undefined;
  /** The id of a line about it, read with it. */
  describedBy?: string | undefined;
  ref?: Ref<HTMLButtonElement> | undefined;
  children?: ReactNode;
}) {
  return (
    <button
      ref={props.ref}
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props['aria-label']}
      aria-keyshortcuts={props.keys}
      aria-describedby={props.describedBy}
      className={`switch${props.className ? ` ${props.className}` : ''}`}
      onClick={() => props.onChange(!props.checked)}
    >
      {props.label && <span className="switchlabel">{props.label}</span>}
      {props.children}
      <span className="switchtrack" aria-hidden="true">
        <span className="switchthumb" />
      </span>
    </button>
  );
}

/** Two or three views of one thing, such as Calendar and List: a group of buttons with the chosen one pressed. */
export function Segmented<T extends string>(props: { label: string; options: readonly (readonly [NoInfer<T>, string])[]; value: T; onChange(value: T): void }) {
  return (
    <div className="seg" role="group" aria-label={props.label}>
      {props.options.map(([value, text]) => (
        <button key={value} type="button" aria-pressed={props.value === value} onClick={() => props.onChange(value)}>
          {props.value === value && <Icon name="done" size={16} />}
          {text}
        </button>
      ))}
    </div>
  );
}

/**
 * Ties an error shown by a form to the field it's about, for screen readers: `field()` goes on the field and `message`
 * on the error. The field then says it's invalid and reads the error with its name, coming back to it later too. A form
 * whose error can be about one of several fields says which with `field(on)`.
 */
export function useFieldError(error: unknown) {
  const id = useId();
  const field = (on = true) => (error && on ? { 'aria-invalid': true as const, 'aria-describedby': id } : {});
  return { field, message: { id } };
}

/** A text field with its label above, and help and error text tied to it for screen readers. */
export function TextField(props: Omit<ComponentPropsWithRef<'input'>, 'onChange'> & { label: string; onChange(value: string): void; help?: string; error?: string }) {
  const { label, onChange, help, error, className, ...rest } = props;
  const id = useId();
  const described = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`textfield${className ? ` ${className}` : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input {...rest} id={id} className="field" aria-describedby={described} aria-invalid={error ? true : undefined} onChange={(e) => onChange(e.target.value)} />
      {help && (
        <span id={`${id}-help`} className="fieldhelp">
          {help}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="fielderr">
          {error}
        </span>
      )}
    </div>
  );
}
