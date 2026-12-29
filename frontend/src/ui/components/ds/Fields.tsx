// The fields whose value is picked rather than typed (docs/design.md): a choice from a short list, a day from the
// platform's date picker, and the button both are drawn with. Each is a field button named label then value ('Repeats, Every
// week'), the whole value shown and wrapping. No native select stands in for one.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentPropsWithRef, KeyboardEvent, ReactNode, Ref } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../app/store';
import { Sheet } from '../Sheet';
import { Icon } from './Icon';
import type { IconName } from './Icon';

/** Room kept between a list and its field, and the window's edge. */
const GAP = 4;
const EDGE = 8;

type FieldButtonProps = Omit<ComponentPropsWithRef<'button'>, 'type' | 'children' | 'value'> & {
  label: string;
  /** The value as shown, whole. */
  value: ReactNode;
  /** The value in words, when what's shown isn't text or is short for something. */
  said?: string;
  /** A mark before the value, such as a place's KindMark. */
  lead?: ReactNode;
  /** What it opens: a list says so, with whether it's open; the platform's date picker is neither. */
  popup?: 'listbox' | 'dialog' | null;
  open?: boolean;
  icon?: IconName;
  /** Its label is already on the screen beside it, so only its name says it. */
  labelled?: boolean;
};

/** A field whose value is picked: a button in the field's box, its label above, its icon at the end. */
export function FieldButton(props: FieldButtonProps) {
  const { label, value, said, lead, popup = 'listbox', open = false, icon = 'chevron-down', labelled, className, ...rest } = props;
  const id = useId();
  return (
    <div className={`textfield${className ? ` ${className}` : ''}`}>
      {!labelled && (
        <label className="fieldlabel" htmlFor={id}>
          {label}
        </label>
      )}
      <button
        {...rest}
        id={id}
        type="button"
        className="field fieldbtn"
        aria-label={`${label}, ${said ?? (typeof value === 'string' ? value : '')}`}
        {...(popup ? { 'aria-haspopup': popup, 'aria-expanded': open } : {})}
      >
        {lead}
        <span className="fieldvalue">{value}</span>
        <Icon name={icon} size="text" />
      </button>
    </div>
  );
}

/**
 * One of a short list, such as Repeats: a sheet of 44pt rows on phone, a listbox under the field on desktop. The arrows,
 * Home and End move, typing goes to the next option that starts with what's typed, Enter or Space takes the lit one, and
 * Esc closes the list first, focus back on the field.
 */
export function ChoiceField<T extends string>(props: {
  label: string;
  value: T;
  options: readonly (readonly [value: NoInfer<T>, label: string])[];
  onChange(value: T): void;
  /** Shown while nothing is chosen. */
  placeholder?: string;
  labelled?: boolean;
  fieldRef?: Ref<HTMLButtonElement>;
  className?: string;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: true | undefined;
}) {
  const { label, value, options, onChange, placeholder, fieldRef, ...rest } = props;
  const { layout } = useApp();
  const phone = layout === 'phone';
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLButtonElement | null>(null);
  const shown = options.find(([v]) => v === value)?.[1] ?? placeholder ?? '';
  const close = () => {
    setOpen(false);
    own.current?.focus();
  };
  const choose = (to: T) => {
    close();
    if (to !== value) onChange(to);
  };
  const list = open && <Options label={label} value={value} options={options} onChoose={choose} onClose={close} />;
  return (
    <>
      <FieldButton
        {...rest}
        ref={(el) => {
          own.current = el;
          if (typeof fieldRef === 'function') fieldRef(el);
          else if (fieldRef) fieldRef.current = el;
        }}
        label={label}
        value={shown}
        open={open}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          // As a native one opens: the arrows, as well as the button's own Enter and Space.
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          setOpen(true);
        }}
      />
      {list && phone && (
        <Sheet title={label} onClose={close}>
          {list}
        </Sheet>
      )}
      {list && !phone && (
        <Hung anchor={own} onClose={close}>
          {list}
        </Hung>
      )}
    </>
  );
}

function Options<T extends string>(props: { label: string; value: T; options: readonly (readonly [T, string])[]; onChoose(value: T): void; onClose(): void }) {
  const { options, value } = props;
  const [at, setAt] = useState(() => Math.max(0, options.findIndex(([v]) => v === value)));
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  useEffect(() => list.current?.focus({ preventScroll: true }), []);
  // In braces: a browser whose scrollIntoView returns a promise would have the effect return it.
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView?.({ block: 'nearest' });
  }, [at]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const last = options.length - 1;
    const to = { ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: last }[event.key];
    if (to !== undefined) setAt(to);
    else if (event.key === 'Enter' || (event.key === ' ' && !typed.current.text)) props.onChoose(options[at]![0]);
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.stopPropagation();
      props.onClose();
    } else if (event.key.length === 1) {
      // Letters typed close together are one word, and the same letter again goes on to the next that starts with it.
      const now = event.timeStamp;
      const text = now - typed.current.at < 700 ? typed.current.text + event.key.toLowerCase() : event.key.toLowerCase();
      typed.current = { text, at: now };
      const from = text.length === 1 ? at + 1 : at;
      const next = options.findIndex((_, i) => options[(from + i) % options.length]![1].toLowerCase().startsWith(text));
      if (next >= 0) setAt((from + next) % options.length);
      setTimeout(() => (typed.current = typed.current.at === now ? { text: '', at: 0 } : typed.current), 700);
    } else return;
    event.preventDefault();
  };
  return (
    <div ref={list} className="choices" role="listbox" aria-label={props.label} tabIndex={-1} aria-activedescendant={`${id}-${at}`} onKeyDown={onKeyDown}>
      {options.map(([v, text], i) => (
        <div
          key={v}
          id={`${id}-${i}`}
          role="option"
          aria-selected={v === value}
          className={`choice${i === at ? ' lit' : ''}`}
          onPointerMove={() => setAt(i)}
          onClick={() => props.onChoose(v)}
        >
          <span>{text}</span>
          {v === value && <Icon name="done" size="text" />}
        </div>
      ))}
    </div>
  );
}

/** Hung under its field, or over it where there's more room, capped to that room and at least the field's width. */
function Hung(props: { anchor: { current: HTMLElement | null }; onClose(): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [root] = useState(() => props.anchor.current?.closest<HTMLElement>('[data-layout]') ?? document.body);
  const { anchor, onClose } = props;
  useLayoutEffect(() => {
    const el = box.current;
    const a = anchor.current?.getBoundingClientRect();
    if (!el || !a) return;
    const below = window.innerHeight - a.bottom - GAP - EDGE;
    const above = a.top - GAP - EDGE;
    const up = el.scrollHeight > below && above > below;
    el.style.minWidth = `${a.width}px`;
    el.style.maxHeight = `${Math.max(0, up ? above : below)}px`;
    el.style.left = `${Math.max(EDGE, Math.min(a.left, window.innerWidth - Math.max(a.width, el.offsetWidth) - EDGE))}px`;
    if (up) el.style.bottom = `${window.innerHeight - a.top + GAP}px`;
    else el.style.top = `${a.bottom + GAP}px`;
  }, [anchor]);
  useEffect(() => {
    window.addEventListener('resize', onClose);
    return () => window.removeEventListener('resize', onClose);
  }, [onClose]);
  return createPortal(
    <>
      <div className="menucatch" aria-hidden="true" onPointerDown={onClose} />
      <div ref={box} className="cmenu choicelist">
        {props.children}
      </div>
    </>,
    root,
  );
}

/**
 * A day, from the platform's own date picker: a field button that shows the day in the app's form and the calendar icon,
 * named 'Day, Sat Nov 7'. It opens no list, so it says neither that it has one nor that it's open.
 */
export function DateField(props: {
  label: string;
  value: string;
  onChange(value: string): void;
  /** The day in the app's form, as dates.ts gives it. */
  shown(value: string): string;
  placeholder?: string;
  min?: string | undefined;
  max?: string | undefined;
  labelled?: boolean;
  fieldRef?: Ref<HTMLButtonElement>;
  className?: string;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: true | undefined;
}) {
  const { value, onChange, shown, placeholder = 'No date', min, max, fieldRef, className, ...rest } = props;
  const input = useRef<HTMLInputElement>(null);
  const open = () => {
    const el = input.current;
    if (!el) return;
    try {
      el.showPicker();
    } catch {
      // An engine from before showPicker opens its own from a press on the field.
      el.focus();
      el.click();
    }
  };
  return (
    <div className={`datepick${className ? ` ${className}` : ''}`}>
      <FieldButton {...rest} ref={fieldRef} popup={null} icon="calendar" value={value ? shown(value) : placeholder} onClick={open} />
      <input ref={input} type="date" className="datepicker" tabIndex={-1} aria-hidden="true" value={value} min={min} max={max} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}
