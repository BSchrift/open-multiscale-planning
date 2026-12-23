// Measured amounts (docs/design.md): Meter, a bar of how much of a whole is used, and BarColumns, a fixed row of
// columns compared side by side, such as a week's days or weeks' totals.

import type { ReactNode } from 'react';
import { formatMinutes } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import { Icon } from './Icon';
import './parts.css';

/** A kind of work, or the accent for an amount that isn't one kind's. */
type MeterKind = 'project' | 'practice' | 'oneoff' | 'accent';
const KIND_WORD: Record<MeterKind, string> = { project: 'projects', practice: 'practices', oneoff: 'one offs', accent: '' };

/**
 * An amount against its whole in words, naming its first number: "4h planned of 17h", "2h 50m worked of 5h planned".
 * `count` is for things rather than minutes: "3 done of 8 tasks".
 */
export function meterWords(m: { value: number; total: number; valueWord: string; totalWord?: string; count?: boolean }): { shown: string; said: string } {
  const line = (n: (v: number) => string) => `${n(m.value)} ${m.valueWord} of ${n(m.total)}${m.totalWord ? ` ${m.totalWord}` : ''}`;
  return m.count ? { shown: line(String), said: line(String) } : { shown: line(formatMinutes), said: line(minutesSaid) };
}

/**
 * One --wash track and the fill at full strength in its kind's colour, at one height with pill ends. A stacked bar keeps
 * projects, practices and one offs in that order with a 2px gap in the surface's colour between them, and says each
 * one's amount. It's one role=meter, named by what it measures, valued 0 to its total (past full, the value for both, so
 * it reads full), with its words, valueWord after the first number and totalWord after the second, spoken in full. The
 * line under the bar shows them short, with `note` after it, such as what's free. `bare` leaves the line out, for a bar
 * beside words that say the same, and gives the track a 1px line. `current` marks the one on view in a set.
 */
export function Meter(props: {
  /** What it measures: "This week". */
  label: string;
  value: number;
  total: number;
  /** After the value: planned, worked, done. */
  valueWord: string;
  /** After the total, where it needs one: "of 5h planned". */
  totalWord?: string;
  /** Things rather than minutes. */
  count?: boolean;
  parts?: readonly { kind: MeterKind; value: number }[];
  kind?: MeterKind;
  /** More about it after its line, short and in full: what's left free. */
  note?: { shown: string; said: string };
  bare?: boolean;
  current?: boolean;
  className?: string;
}) {
  const max = Math.max(props.total, props.value, 1);
  const parts = (props.parts ?? [{ kind: props.kind ?? 'accent', value: props.value }]).filter((p) => p.value > 0);
  const words = meterWords(props);
  const amount = props.count ? String : minutesSaid;
  const said = [words.said, ...(props.parts ? parts.filter((p) => KIND_WORD[p.kind]).map((p) => `${KIND_WORD[p.kind]} ${amount(p.value)}`) : []), ...(props.note ? [props.note.said] : [])].join(', ');
  return (
    <div
      className={`meter${props.bare ? ' bare' : ''}${props.current ? ' current' : ''}${props.className ? ` ${props.className}` : ''}`}
      role="meter"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(props.value, max)}
      aria-valuetext={said}
      aria-current={props.current || undefined}
    >
      {!props.bare && (
        <span className="meterline" aria-hidden="true">
          {words.shown}
          {props.note && <> · {props.note.shown}</>}
        </span>
      )}
      <span className="metertrack" aria-hidden="true">
        {parts.map((p, i) => (
          <span key={i} className={`meterfill ${p.kind}`} style={{ flexBasis: `${(p.value / max) * 100}%` }} />
        ))}
      </span>
    </div>
  );
}

export interface BarColumn {
  /** The column's name in full, as read out: "Thursday, 3 hours 20 minutes". */
  name: string;
  /** The day it stands for, over its bar: its letter and date. */
  day?: { letter: string; date: number; today?: boolean };
  /** A mark under the day, such as how many tasks it has: hidden, as the name says it. */
  mark?: ReactNode;
  /** Work waits for it: a clock beside the mark. */
  waiting?: boolean;
  /** Drawn in place of the bar, such as a day's hours. */
  shape?: ReactNode;
  value?: number;
  /** The column's label, under it: Caption, capped at its 23pt size. */
  label: ReactNode;
  /** A second line under the label, such as a total in short form. */
  second?: ReactNode;
  /** The one on view, in the current-place look: strong words over a 2px rule. */
  current?: boolean;
  className?: string;
}

/**
 * N equal fixed columns that never wrap: each named in full, its visible words capped so they can't run together. With
 * `onPick` each is a button and the one on view is pressed; today, if it's among them, is its date on the ink disc.
 */
export function BarColumns(props: { label: string; columns: readonly BarColumn[]; max?: number; kind?: MeterKind; onPick?(index: number): void; className?: string }) {
  const max = Math.max(props.max ?? 0, ...props.columns.map((c) => c.value ?? 0), 1);
  const grid = { className: `barcols${props.className ? ` ${props.className}` : ''}`, 'aria-label': props.label, style: { gridTemplateColumns: `repeat(${props.columns.length}, minmax(0, 1fr))` } };
  const drawn = (c: BarColumn) => (
    <>
      {c.day && (
        <span aria-hidden="true">
          {c.day.letter} <span className={c.day.today ? 'todayfigure' : undefined}>{c.day.date}</span>
        </span>
      )}
      {(c.mark || c.waiting) && (
        <span className="barcolmarks" aria-hidden="true">
          {c.mark}
          {c.waiting && <Icon name="clock" size={16} />}
        </span>
      )}
      {c.shape ?? (
        <span className="barcoltrack" aria-hidden="true">
          <span className={`barcolfill ${props.kind ?? 'accent'}`} style={{ height: `${((c.value ?? 0) / max) * 100}%` }} />
        </span>
      )}
      <span className="barcollabel" aria-hidden="true">
        {c.label}
      </span>
      {c.second !== undefined && (
        <span className="barcolsecond" aria-hidden="true">
          {c.second}
        </span>
      )}
    </>
  );
  const { onPick } = props;
  if (onPick) {
    return (
      <div {...grid} role="group">
        {props.columns.map((c, i) => (
          <button key={c.name} type="button" className={`barcol${c.className ? ` ${c.className}` : ''}`} aria-label={c.name} aria-pressed={!!c.current} aria-current={c.day?.today ? 'date' : undefined} onClick={() => onPick(i)}>
            {drawn(c)}
          </button>
        ))}
      </div>
    );
  }
  return (
    <ul {...grid}>
      {props.columns.map((c) => (
        <li key={c.name} className={c.className} aria-current={c.current || undefined} aria-label={c.name}>
          {drawn(c)}
        </li>
      ))}
    </ul>
  );
}
