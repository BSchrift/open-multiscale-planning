// The design system's composed parts (docs/design.md): the question an ellipsis control asks before it acts, the
// stepper, the fold header, the meter, the kind mark and the calendar key.

import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ActionBar } from './ActionBar';
import { Button } from './Button';
import { Segmented } from './Controls';
import { Icon } from './Icon';

/**
 * The question an ellipsis control asks before it acts (Delete…, Drop…, Reset this week's plan…), in place: the question
 * as its heading, one line of what goes, Yes by its verb and a secondary Cancel. Yes is destructive filled for Drop,
 * Delete and Switch accounts, primary for every other question. Focus starts on Cancel and Esc backs out, so Enter after
 * Delete… cancels. Its keys show only esc, on Cancel; nothing shows on Yes.
 */
export function ConfirmQuestion<T extends string = never>(props: {
  question: string;
  line: string;
  yes: string;
  /** The verb's kind: destructive for Drop, Delete and Switch accounts, primary for the rest. */
  verb: 'destructive' | 'primary';
  onYes(): void;
  onCancel(): void;
  busy?: boolean;
  /** The one optional choice, as Drop milestone… asks of its open tasks: stacked Segmented. */
  choice?: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange(value: T): void };
}) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  return (
    <div
      className="confirmq"
      role="alertdialog"
      aria-labelledby={`${id}-q`}
      aria-describedby={`${id}-line`}
      // In capture, so a sheet or popover around it doesn't hear Esc first and close with it.
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        props.onCancel();
      }}
    >
      <h2 id={`${id}-q`} className="confirmqhead">
        {props.question}
      </h2>
      <p id={`${id}-line`}>{props.line}</p>
      {props.choice && <Segmented<T> stacked label={props.choice.label} options={props.choice.options} value={props.choice.value} onChange={props.choice.onChange} />}
      <ActionBar
        primary={
          <Button variant={props.verb === 'destructive' ? 'destructive' : 'primary'} filled={props.verb === 'destructive'} type="button" busy={props.busy} onClick={props.onYes}>
            {props.yes}
          </Button>
        }
      >
        <Button ref={cancel} type="button" keys="esc" onClick={props.onCancel}>
          Cancel
        </Button>
      </ActionBar>
    </div>
  );
}

/**
 * A count, or an answer's minutes: minus and plus named in full ('5 minutes less', with the row's name after a colon in
 * a list of several), at least a tap and growing with the text, aria-disabled at the ends. Between them the value in full
 * words is a polite status, so reading in order finds it and a press is said; the short value shown is hidden from
 * screen readers. The group is named by the step's heading and takes focus when the step opens.
 */
export const Stepper = forwardRef<
  HTMLDivElement,
  {
    /** The heading that names it, or its name. */
    labelledBy?: string;
    label?: string;
    value: number;
    /** Every value it can take, in order. */
    steps: readonly number[];
    onChange(value: number): void;
    /** The short value shown, such as '45m left'. */
    shown(value: number): string;
    /** The value in full words, such as '45 minutes left'. */
    said(value: number): string;
    less: string;
    more: string;
    /** The row's name, for a list of several steppers. */
    row?: string;
    /** Said when a button is pressed at its end, the least then the most: '1 time a week is the least.' */
    limits?: readonly [least: string, most: string];
  }
>(function Stepper(props, ref) {
  const { value, steps } = props;
  const named = (words: string) => (props.row ? `${words}: ${props.row}` : words);
  // From between steps, as a value read back can be, each goes to the next one its way.
  const less = steps.filter((s) => s < value).at(-1);
  const more = steps.find((s) => s > value);
  // At its end a button keeps focus, and says why where there are words for it.
  const [limit, setLimit] = useState('');
  const go = (to: number | undefined, end: 0 | 1) => {
    setLimit(to === undefined ? (props.limits?.[end] ?? '') : '');
    if (to !== undefined) props.onChange(to);
  };
  return (
    <div ref={ref} className="stepper" role="group" aria-labelledby={props.labelledBy} aria-label={props.label} tabIndex={-1}>
      <Button type="button" icon="minus" label={named(props.less)} aria-disabled={less === undefined || undefined} onClick={() => go(less, 0)} />
      <span className="stepval">
        <span aria-hidden="true">{props.shown(value)}</span>
        <span className="sr" role="status">
          {limit || props.said(value)}
        </span>
      </span>
      <Button type="button" icon="plus" label={named(props.more)} aria-disabled={more === undefined || undefined} onClick={() => go(more, 1)} />
    </div>
  );
});

/**
 * The header of a fold that opens in place, such as a list's Done: its label, its count as Meta, then chevron-down or
 * chevron-up straight after in --ink-3, with no box. A button with aria-expanded, named by label and count, with the list
 * it belongs to after a colon where a page shows several ('Done, 3: Kitchen renovation').
 */
export function FoldHeader(props: {
  label: string;
  count: number;
  open: boolean;
  onToggle(): void;
  list?: string;
  className?: string;
  /** The id of what it opens, there while it's open. */
  controls?: string;
}) {
  return (
    <button
      type="button"
      className={`foldhead${props.className ? ` ${props.className}` : ''}`}
      aria-expanded={props.open}
      aria-controls={props.open ? props.controls : undefined}
      aria-label={`${props.label}, ${props.count}${props.list ? `: ${props.list}` : ''}`}
      onClick={props.onToggle}
    >
      <span className="foldlabel">{props.label}</span>
      <span className="foldcount">{props.count}</span>
      <Icon name={props.open ? 'chevron-up' : 'chevron-down'} size="text" />
    </button>
  );
}

export type Kind = 'project' | 'practice' | 'oneoff';

/**
 * A meter: one --wash track and fills at full strength in the kind's colour, one height, pill ends. A stacked bar keeps
 * the kinds in one fixed order with a 2px gap in the colour of the surface it sits on. As in its (a) form, one role=meter
 * wraps the bar and its line, named by what it measures, its aria-valuetext the line in full words and the shown words
 * hidden; `apart` draws only the bar, hidden, for a line elsewhere that carries the meter (b) or a control (c).
 */
export function Meter(props: {
  /** What it measures. */
  label?: string;
  /** The fill, and the bar's whole; past full, pass the fill for both. */
  now: number;
  max: number;
  /** The kinds' parts, for a stacked bar, in any order. */
  parts?: Partial<Record<Kind, number>>;
  kind?: Kind | 'accent';
  /** The line in full words. */
  said?: string;
  /** The line as shown. */
  children?: ReactNode;
  /** The bar alone, hidden: its words and role are elsewhere. */
  apart?: boolean;
  /** More after the parts, drawn pale: a change shown before it's made. */
  extra?: number;
  /** No figures in words beside it: the track takes a 1px --line outline. */
  bare?: boolean;
  /** Where a mark such as expected-by-now sits, in percent of the whole: a 2px --ink line past the bar, edged in the
   *  surface's colour so it reads against fill and track alike. */
  tick?: number;
}) {
  const whole = props.max > 0 ? props.max : 1;
  const order: Kind[] = ['project', 'practice', 'oneoff'];
  const bar = (
    <span className={`meter${props.bare ? ' bare' : ''}`} aria-hidden="true">
      {props.parts ? (
        <>
          {order
            .filter((k) => (props.parts?.[k] ?? 0) > 0)
            .map((k) => <span key={k} className={`meterfill k-${k}`} style={{ width: `${(100 * (props.parts![k] ?? 0)) / whole}%` }} />)}
          {!!props.extra && <span className="meterfill extra" style={{ width: `${Math.min(100 - (100 * props.now) / whole, (100 * props.extra) / whole)}%` }} />}
        </>
      ) : (
        <span className={`meterfill k-${props.kind ?? 'accent'}`} style={{ width: `${Math.min(100, (100 * props.now) / whole)}%` }} />
      )}
    </span>
  );
  const drawn =
    props.tick == null ? (
      bar
    ) : (
      <span className="metertrack" aria-hidden="true">
        {bar}
        <i className="metertick" style={{ left: `${Math.max(0, Math.min(100, props.tick))}%` }} />
      </span>
    );
  if (props.apart) return drawn;
  return (
    <div className="meterwrap" role="meter" aria-label={props.label} aria-valuemin={0} aria-valuenow={props.now} aria-valuemax={props.max} aria-valuetext={props.said}>
      {drawn}
      {props.children && <span aria-hidden="true">{props.children}</span>}
    </div>
  );
}

/** A project's or practice's own mark: a short bar in its kind's edge pattern, solid or double. */
export function KindMark(props: { kind: Kind | 'inbox' }) {
  return <span className={`kindmark k-${props.kind}`} aria-hidden="true" />;
}

const KIND_WORDS: [Kind | 'event' | 'info', string][] = [
  ['project', 'Project'],
  ['practice', 'Practice'],
  ['oneoff', 'One off'],
  ['event', 'Event'],
  ['info', 'Information'],
];
const STRIP_WORDS = [
  ['free', 'Free'],
  ['planned', 'Planned'],
  ['busy', 'Busy'],
  ['unavailable', 'Unavailable'],
  ['this', 'This task'],
  ['suggested', 'Suggested'],
] as const;

/**
 * Every key a calendar needs, in one part (week-10 A): the kinds first, each a mini block in its kind's tint with its
 * edge pattern, events striped and information dashed, named in the singular; then, on a view with a day strip or
 * placing, the strip's states in their swatches. Opened from the calendar's Key button, never inline.
 */
export function CalendarKey(props: { strip?: boolean }) {
  return (
    <div className="calkey">
      <ul aria-label="Kinds">
        {KIND_WORDS.map(([k, words]) => (
          <li key={k}>
            <span className={`keyblock k-${k}`} aria-hidden="true" />
            {words}
          </li>
        ))}
      </ul>
      {props.strip && (
        <ul aria-label="Day strip">
          {STRIP_WORDS.map(([k, words]) => (
            <li key={k}>
              <span className={`keyswatch s-${k}`} aria-hidden="true" />
              {words}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
