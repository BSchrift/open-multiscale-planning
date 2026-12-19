// The design system's smaller controls (docs/design.md): a toggle chip, a switch, a segmented control, a field button
// and a labelled text field. Each keeps the native element and its keyboard behaviour; the look is in ds.css.

import { useId } from 'react';
import { Icon } from './Icon';
import type { ComponentPropsWithRef, KeyboardEvent, ReactNode } from 'react';

/** A toggle chip, such as a day or a filter: a button that says whether it's on. */
export function Chip(props: Omit<ComponentPropsWithRef<'button'>, 'type'> & { pressed: boolean }) {
  const { pressed, className, ...rest } = props;
  return <button {...rest} type="button" className={`chip${className ? ` ${className}` : ''}`} aria-pressed={pressed} />;
}

/** An on-off setting, such as Add to this week: a switch named by its label, the track and thumb drawn beside it. */
export function Switch(props: {
  checked: boolean;
  onChange(next: boolean): void;
  label: ReactNode;
  className?: string;
  /** A key that flips it, as aria-keyshortcuts names it. */
  keys?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-keyshortcuts={props.keys}
      className={`switch${props.className ? ` ${props.className}` : ''}`}
      onClick={() => props.onChange(!props.checked)}
    >
      <span className="switchlabel">{props.label}</span>
      {props.children}
      <span className="switchtrack" aria-hidden="true">
        <span className="switchthumb" />
      </span>
    </button>
  );
}

/**
 * One choice of two or three values, such as Calendar | List, or of options longer than a few words in its stacked form,
 * one option a line: a radio group with one tab stop, the arrow keys moving the choice. At the large text sizes every
 * Segmented stacks (the large-text stylesheet), still one radio group.
 * Wide, it is as wide as the fields around it, its choices sharing the width.
 */
export function Segmented<T extends string>(props: {
  label: string;
  options: readonly (readonly [NoInfer<T>, string])[];
  value: T;
  onChange(value: T): void;
  /** One option a line, for options longer than a few words, at every text size. */
  stacked?: boolean;
  /** As wide as the fields around it, its choices sharing the width. */
  wide?: boolean;
}) {
  const { options, value, onChange } = props;
  const at = options.findIndex(([v]) => v === value);
  const move = (event: KeyboardEvent<HTMLButtonElement>, from: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : step === undefined ? -1 : (from + step + options.length) % options.length;
    if (to < 0) return;
    event.preventDefault();
    onChange(options[to]![0]);
    (event.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className={`seg${props.stacked ? ' stacked' : ''}${props.wide ? ' segwide' : ''}`} role="radiogroup" aria-label={props.label}>
      {options.map(([v, text], i) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          tabIndex={i === (at < 0 ? 0 : at) ? 0 : -1}
          onClick={() => onChange(v)}
          onKeyDown={(event) => move(event, i)}
        >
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

/**
 * A field whose value is chosen from a list: a button named by its label, then its value ('Day Tomorrow'), drawn as the
 * label above and the value in the field's box. It opens a sheet of 44pt rows on phone and a popover on desktop, which
 * the caller draws; aria-haspopup says so.
 */
export function FieldButton(props: Omit<ComponentPropsWithRef<'button'>, 'type' | 'children' | 'value'> & { label: string; value: ReactNode; open?: boolean; popup?: 'dialog' | 'listbox' | 'menu' }) {
  const { label, value, open, popup = 'dialog', className, ...rest } = props;
  const id = useId();
  return (
    <div className={`textfield${className ? ` ${className}` : ''}`}>
      <span className="fieldlabel" id={`${id}-label`} aria-hidden="true">
        {label}
      </span>
      <button {...rest} type="button" className="field fieldbtn" aria-haspopup={popup} aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`}>
        <span id={`${id}-value`}>{value}</span>
        <Icon name="chevron-down" size="text" />
      </button>
    </div>
  );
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
          <Icon name="warning" size="text" />
          {error}
        </span>
      )}
    </div>
  );
}
