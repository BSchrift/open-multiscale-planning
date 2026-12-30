// How long a practice takes, a day or a week, as Process's quick form and Capture set it. Apart from the practice's own
// editor, so Capture loads without it.

import { useId } from 'react';
import { formatMinutes } from '../../../core/dates';
import type { Practice } from '../../../core/types';

export const targetMax = (per: Practice['per']) => (per === 'day' ? 240 : 1200);

export function TargetSlider(props: { per: Practice['per']; value: number; onChange(minutes: number): void }) {
  const id = useId();
  return (
    <div className="stack8">
      <div className="between">
        <label className="small quiet" htmlFor={id}>
          Target
        </label>
        <span className="strong">{formatMinutes(props.value)}</span>
      </div>
      <input
        id={id}
        type="range"
        className="wideslider"
        min={5}
        max={targetMax(props.per)}
        step={5}
        value={props.value}
        aria-valuetext={formatMinutes(props.value)}
        onChange={(event) => props.onChange(Number(event.target.value))}
      />
    </div>
  );
}
