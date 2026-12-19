// Measured amounts (docs/design.md): Meter, a bar of how much of a whole is used, and BarColumns, a fixed row of
// columns compared side by side, such as a week's days or weeks' totals.

import type { ReactNode } from 'react';

type MeterKind = 'project' | 'practice' | 'oneoff' | 'accent';

/**
 * One --wash track and the fill at full strength, at one height with pill ends. A kind-stacked bar keeps projects,
 * practices and one offs in that order with a 2px gap in the surface's colour between them. It's one role=meter, named by
 * what it measures, valued 0 to `max` (planned of planned plus free on Week; past full, `value` for both, so it reads
 * full), with `valueText` its line in full words. The line beside it shows short forms, hidden from screen readers.
 * A bar with no words beside it gives its track a 1px line.
 */
export function Meter(props: {
  label: string;
  value: number;
  max: number;
  valueText: string;
  parts?: readonly { kind: MeterKind; value: number }[];
  kind?: MeterKind;
  /** The words beside the bar, as shown. */
  line?: ReactNode;
  className?: string;
}) {
  const max = Math.max(props.max, props.value, 1);
  const parts = props.parts ?? [{ kind: props.kind ?? 'accent', value: props.value }];
  return (
    <div
      className={`meter${props.line ? '' : ' bare'}${props.className ? ` ${props.className}` : ''}`}
      role="meter"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(props.value, max)}
      aria-valuetext={props.valueText}
    >
      {props.line && (
        <span className="meterline" aria-hidden="true">
          {props.line}
        </span>
      )}
      <span className="metertrack" aria-hidden="true">
        {parts
          .filter((p) => p.value > 0)
          .map((p, i) => (
            <span key={i} className={`meterfill ${p.kind}`} style={{ flexBasis: `${(p.value / max) * 100}%` }} />
          ))}
      </span>
    </div>
  );
}

export interface BarColumn {
  /** The column's name in full, as read out: "Thursday, 3 hours 20 minutes". */
  name: string;
  /** The column's label, under it: Caption, capped at its 23pt size. */
  label: string;
  /** A second line under the label, such as a total in short form. */
  second?: string;
  value: number;
  /** Drawn as chosen: a 2px ink rule and strong words. Its name says so too. */
  chosen?: boolean;
}

/** N equal fixed columns that never wrap: each named in full, its visible words capped so they can't run together. */
export function BarColumns(props: { label: string; columns: readonly BarColumn[]; max?: number; kind?: MeterKind }) {
  const max = Math.max(props.max ?? 0, ...props.columns.map((c) => c.value), 1);
  return (
    <ul className="barcols" aria-label={props.label} style={{ gridTemplateColumns: `repeat(${props.columns.length}, minmax(0, 1fr))` }}>
      {props.columns.map((c) => (
        <li key={c.name} className={c.chosen ? 'chosen' : undefined} aria-label={c.chosen ? `${c.name}, selected` : c.name}>
          <span className="barcoltrack" aria-hidden="true">
            <span className={`barcolfill ${props.kind ?? 'accent'}`} style={{ height: `${(c.value / max) * 100}%` }} />
          </span>
          <span className="barcollabel" aria-hidden="true">
            {c.label}
          </span>
          {c.second && (
            <span className="barcolsecond" aria-hidden="true">
              {c.second}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
