// Choosing (docs/design.md): ChoiceField, the one way to choose one of several values, and Toggle, a toggle that grows
// with its words. Every native select becomes a ChoiceField.

import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useLargeText } from '../../app/largeText';
import { Popover } from '../Popover';
import { Icon } from './Icon';

type Options<T extends string> = readonly (readonly [T, string])[];

/** Options this long read as sentences, so they stack one to a line. */
const SENTENCE = 24;

/** A radio group with one tab stop: the arrows move and choose, as a native radio group does. */
function Radios<T extends string>(props: { label?: string; labelledBy?: string; options: Options<T>; value: T; onChange(value: T): void; className: string; autoFocus?: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = Math.max(0, props.options.findIndex(([v]) => v === props.value));
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (at + step + props.options.length) % props.options.length;
    props.onChange(props.options[next]![0]);
    refs.current[next]?.focus();
  };
  return (
    <div className={props.className} role="radiogroup" aria-label={props.label} aria-labelledby={props.labelledBy} onKeyDown={onKey}>
      {props.options.map(([value, text], i) => (
        <button
          key={value}
          ref={(el) => void (refs.current[i] = el)}
          type="button"
          role="radio"
          aria-checked={value === props.value}
          tabIndex={i === at ? 0 : -1}
          autoFocus={props.autoFocus && i === at}
          onClick={() => props.onChange(value)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/**
 * One of several values. Up to three short ones are an inline Segmented on its --wash track; options that read as
 * sentences, and every Segmented at an accessibility text size, take the stacked form, one 44pt option per line; more
 * than three are a field button, named by its label then its value ("Day Tomorrow"), that opens a list: a sheet of 44pt
 * rows on phone and a popover on desktop. Every form is one radio group with the arrows choosing.
 */
export function ChoiceField<T extends string>(props: {
  label: string;
  options: Options<T>;
  value: T;
  onChange(value: T): void;
  /** The label shown above, as in a form; otherwise it's only the group's name. */
  showLabel?: boolean;
  form?: 'segmented' | 'stacked' | 'list';
  className?: string;
}) {
  const large = useLargeText();
  const id = useId();
  const [open, setOpen] = useState(false);
  const long = props.options.some(([, text]) => text.length > SENTENCE);
  const form = props.form ?? (props.options.length > 3 ? 'list' : long || large ? 'stacked' : 'segmented');
  const chosen = props.options.find(([v]) => v === props.value)?.[1] ?? '';
  const label = props.showLabel ? (
    <span className="choicelabel" id={id}>
      {props.label}
    </span>
  ) : null;
  if (form === 'list') {
    return (
      <div className={`choicefield${props.className ? ` ${props.className}` : ''}`}>
        {label}
        <button type="button" className="fieldbtn" aria-haspopup="dialog" aria-expanded={open} aria-label={`${props.label} ${chosen}`} onClick={() => setOpen(true)}>
          <span>{chosen}</span>
          <Icon name="chevron-down" size={16} />
        </button>
        {open && (
          <Popover label={props.label} onClose={() => setOpen(false)}>
            <Radios
              className="choicelist"
              label={props.label}
              options={props.options}
              value={props.value}
              autoFocus
              onChange={(v) => {
                props.onChange(v);
                setOpen(false);
              }}
            />
          </Popover>
        )}
      </div>
    );
  }
  return (
    <div className={`choicefield${props.className ? ` ${props.className}` : ''}`}>
      {label}
      <Radios
        className={form === 'stacked' ? 'seg stacked' : 'seg'}
        label={props.showLabel ? undefined : props.label}
        labelledBy={props.showLabel ? id : undefined}
        options={props.options}
        value={props.value}
        onChange={props.onChange}
      />
    </div>
  );
}

/**
 * A toggle that grows with its words, such as a filter: a control-height button on the control's radius. On, it takes
 * the chosen look, the accent's tint, an accent edge and a leading tick; off, the 3:1 line on the card. So an on toggle
 * never reads as a small --wash state pill.
 */
export function Toggle(props: { pressed: boolean; onChange(next: boolean): void; children: ReactNode; className?: string }) {
  return (
    <button type="button" className={`toggle${props.className ? ` ${props.className}` : ''}`} aria-pressed={props.pressed} onClick={() => props.onChange(!props.pressed)}>
      {props.pressed && <Icon name="done" size={16} />}
      <span>{props.children}</span>
    </button>
  );
}
