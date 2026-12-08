// The one way to set a time estimate or an aim: 5-minute steps to 2h, coarser to 16h. All the way left is none.
//
// The thumb follows a drag step by step, but the value is passed on only once it's let go, and on each arrow key. Many
// callers save it, and every save re-reads each screen's data, so saving each step made a drag lag behind the mouse.

import { useEffect, useId, useRef, useState } from 'react';
import { formatMinutes } from '../../core/dates';
import type { Minutes } from '../../core/types';

/**
 * Every time and length slider moves in steps of this many minutes, finer than a drag's GRID. Here rather than in
 * core/slots, so what imports the slider's steps, such as an e2e spec run in Node, doesn't load the whole of core.
 */
export const SLIDER_STEP = 5;

export const EST_STEPS: readonly Minutes[] = [
  ...Array.from({ length: 120 / SLIDER_STEP + 1 }, (_, i) => i * SLIDER_STEP),
  ...[150, 180, 210, 240, 300, 360, 420, 480, 600, 720, 960],
];

/** The nearest step to a value that may have come from elsewhere, such as a block's length. */
export function estIndex(minutes: Minutes): number {
  return EST_STEPS.reduce((best, step, i) => (Math.abs(step - minutes) < Math.abs(EST_STEPS[best]! - minutes) ? i : best), 0);
}

export function EstimateSlider(props: {
  /** Minutes, with 0 or null for none. */
  value: Minutes | null | undefined;
  /** When a drag is let go, and on each arrow key. Not for a drag that ends where it started. */
  onChange(minutes: Minutes): void;
  /** Each step as the thumb moves, for what follows it on screen without saving, such as a draft block's length. */
  onMove?(minutes: Minutes): void;
  label: string;
  /** Hides the label visually, for when the row already says what it's for. */
  hideLabel?: boolean;
  /** What the leftmost position reads as. */
  noneLabel?: string;
}) {
  const id = useId();
  const value = props.value ?? 0;
  // Each value passed on whose save hasn't read back yet, oldest first. Saves read back in turn, so until the last one
  // does, the thumb rests where it was let go: back on an earlier value, the next arrow key would step on from there and
  // a step would be lost. A value that isn't one of them, such as a sync or an Undo, shows at once.
  const [sent, setSent] = useState<{ value: Minutes; ahead: readonly Minutes[] }>({ value, ahead: [] });
  let { ahead } = sent;
  if (sent.value !== value) {
    const at = ahead.indexOf(value);
    ahead = at < 0 ? [] : ahead.slice(at + 1);
    setSent({ value, ahead });
  }
  const rest = ahead.at(-1) ?? value;
  // The step under the thumb while it moves. It holds until where the thumb rests changes, as it does once the step is
  // passed on, or when a value from elsewhere comes.
  const [moving, setMoving] = useState<{ step: number; from: Minutes } | null>(null);
  // Once the value moves on, the drag is over, so a later return to the old value, as an Undo does, shows that value.
  if (moving && moving.from !== rest) setMoving(null);
  const held = moving && moving.from === rest ? moving.step : null;
  const step = held ?? estIndex(rest);
  // A value between steps, such as a block's length, reads as it is until the thumb moves.
  const shown = held === null ? rest : (EST_STEPS[held] ?? 0);
  const text = shown ? formatMinutes(shown) : (props.noneLabel ?? 'No estimate');
  const input = useRef<HTMLInputElement>(null);
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;
  // The step last passed on, or the resting value's own, so letting go and then losing focus passes it on once.
  const passed = useRef({ value: rest, step: estIndex(rest) });
  if (passed.current.value !== rest) passed.current = { value: rest, step: estIndex(rest) };
  // React's onChange comes at every step, as the input event does. The native change event comes when a drag is let
  // go and on each key; losing focus covers a drag whose change event never came.
  useEffect(() => {
    const el = input.current!;
    const pass = () => {
      const at = Number(el.value);
      // Back on the resting value's own step, it reads as that value again.
      if (at === estIndex(passed.current.value)) setMoving(null);
      if (at === passed.current.step) return;
      passed.current = { ...passed.current, step: at };
      const minutes = EST_STEPS[at] ?? 0;
      setSent((s) => ({ ...s, ahead: [...s.ahead, minutes] }));
      onChange.current(minutes);
    };
    el.addEventListener('change', pass);
    el.addEventListener('blur', pass);
    return () => {
      el.removeEventListener('change', pass);
      el.removeEventListener('blur', pass);
    };
  }, []);
  return (
    <div className="estslider">
      <label className={props.hideLabel ? 'sr' : 'small'} htmlFor={id}>
        {props.label}
      </label>
      <input
        ref={input}
        id={id}
        type="range"
        min={0}
        max={EST_STEPS.length - 1}
        step={1}
        value={step}
        aria-valuetext={text}
        onChange={(event) => {
          setMoving({ step: Number(event.target.value), from: rest });
          props.onMove?.(EST_STEPS[Number(event.target.value)] ?? 0);
        }}
      />
      <span className="small estval">{text}</span>
    </div>
  );
}
