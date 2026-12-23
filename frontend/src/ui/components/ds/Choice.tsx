// Choosing (docs/design.md): ChoiceField, the one way to choose one of several values, and Toggle, a toggle that grows
// with its words. Every native select becomes a ChoiceField. What's chosen looks the same everywhere: a 2px ink edge,
// strong words and a leading done icon on the card, with no tint.

import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useLargeText } from '../../app/largeText';
import { Popover } from '../Popover';
import { FieldButton } from './Form';
import { Icon } from './Icon';
import './parts.css';

/** A value, its words, and a line of detail under them where the choice needs one. */
type Options<T extends string> = readonly (readonly [value: T, words: string, detail?: string])[];

/** Options this long read as sentences, so they stack one to a line. */
const SENTENCE = 24;

/**
 * A radio group with one tab stop: the arrows move and choose, as a native radio group does. In a list that closes on a
 * choice (`closes`), the arrows only move, and Enter, Space or a press chooses.
 */
function Radios<T extends string>(props: { label?: string; labelledBy?: string; options: Options<T>; value: T; onChange(value: T): void; className: string; closes?: boolean }) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const at = Math.max(0, props.options.findIndex(([v]) => v === props.value));
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const from = props.closes ? Math.max(0, refs.current.indexOf(document.activeElement as HTMLButtonElement)) : at;
    const next = (from + step + props.options.length) % props.options.length;
    if (!props.closes) props.onChange(props.options[next]![0]);
    refs.current[next]?.focus();
  };
  return (
    <div className={props.className} role="radiogroup" aria-label={props.label} aria-labelledby={props.labelledBy} onKeyDown={onKey}>
      {props.options.map(([value, text, detail], i) => {
        const on = value === props.value;
        return (
          <button
            key={value}
            ref={(el) => void (refs.current[i] = el)}
            type="button"
            role="radio"
            aria-checked={on}
            aria-labelledby={detail ? `${id}-${i}` : undefined}
            aria-describedby={detail ? `${id}-${i}d` : undefined}
            tabIndex={i === at ? 0 : -1}
            autoFocus={props.closes && i === at}
            onClick={() => props.onChange(value)}
          >
            {on && <Icon name="done" size={16} />}
            {detail ? (
              <span className="choicewords">
                <span id={`${id}-${i}`}>{text}</span>
                <span id={`${id}-${i}d`} className="choicedetail">
                  {detail}
                </span>
              </span>
            ) : (
              text
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One of several values. Up to three short ones are an inline Segmented on its --wash track; options that read as
 * sentences or carry a line of detail, and every Segmented at an accessibility text size, take the stacked form, one 44pt
 * option per line; more than three are a FieldButton, named by its label then its value ("Repeats, Every week"), that
 * opens a list: a sheet of 44pt rows on phone and a popover on desktop. Every form is one radio group with the arrows
 * choosing, named by its label alone.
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
  const long = props.options.some(([, text, detail]) => detail || text.length > SENTENCE);
  const form = props.form ?? (props.options.length > 3 ? 'list' : long || large ? 'stacked' : 'segmented');
  const chosen = props.options.find(([v]) => v === props.value)?.[1];
  const label = props.showLabel ? (
    <span className="choicelabel" id={id}>
      {props.label}
    </span>
  ) : null;
  if (form === 'list') {
    return (
      <div className={`choicefield${props.className ? ` ${props.className}` : ''}`}>
        {label}
        <FieldButton label={props.label} value={chosen ?? 'Choose'} empty={!chosen} opens="dialog" open={open} onOpen={() => setOpen(true)} />
        {open && (
          <Popover label={props.label} titled onClose={() => setOpen(false)}>
            <Radios
              className="choicelist"
              label={props.label}
              options={props.options}
              value={props.value}
              closes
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
 * A toggle that grows with its words, such as a filter, a month or one of Search's chips: a capsule at control height.
 * On, it takes the chosen look with a leading done icon; off, the 3:1 line on the card. A state is a squared tag, so an
 * on toggle never reads as Done.
 */
export function Toggle(props: {
  pressed: boolean;
  onChange(next: boolean): void;
  children: ReactNode;
  className?: string;
  /** Its name in full, where its words are short: 'April' for Apr. */
  label?: string;
  /** Where focus goes when its group has an error. */
  invalid?: boolean;
}) {
  return (
    <button type="button" className={`toggle${props.className ? ` ${props.className}` : ''}`} aria-label={props.label} aria-pressed={props.pressed} data-invalid={props.invalid || undefined} onClick={() => props.onChange(!props.pressed)}>
      {props.pressed && <Icon name="done" size={16} />}
      <span>{props.children}</span>
    </button>
  );
}
