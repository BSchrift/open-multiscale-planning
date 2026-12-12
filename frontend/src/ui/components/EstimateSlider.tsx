// The one way to set a time estimate or an aim: 5-minute steps to 2h, coarser to 16h. All the way left is none. The
// value beside it is a button that opens a field for an exact time, such as 5h 20m, up to 99h 55m, or in the iPhone app
// the system's hours and minutes wheel in a popover.
//
// The thumb follows a drag step by step, but the value is passed on only once it's let go, and on each arrow key. Many
// callers save it, and every save re-reads each screen's data, so saving each step made a drag lag behind the mouse.

import { useEffect, useId, useRef, useState } from 'react';
import { formatMinutes, MAX_TYPED_MIN, parseMinutes } from '../../core/dates';
import type { Minutes } from '../../core/types';
import { useAppIfAny } from '../app/store';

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

const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };

export function EstimateSlider(props: {
  /** Minutes, with 0 or null for none. */
  value: Minutes | null | undefined;
  /** When a drag is let go, on each arrow key, and when a typed time is set. Not for a drag that ends where it started. */
  onChange(minutes: Minutes): void;
  /** Each step as the thumb moves, for what follows it on screen without saving, such as a draft block's length. */
  onMove?(minutes: Minutes): void;
  label: string;
  /** Hides the label visually, for when the row already says what it's for. */
  hideLabel?: boolean;
  /** What the leftmost position reads as. */
  noneLabel?: string;
  /** How a number typed on its own reads: an estimate's is hours up to 9 and minutes from 10, an aim's always hours. */
  kind?: 'estimate' | 'aim';
  /** The longest time that can be typed, 99h 55m unless given. */
  max?: Minutes;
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
  // The field's text while it's open. Nothing is saved while typing, but the thumb follows what the text reads as.
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  // What a screen reader hears when leaving the field changed nothing. Its live region is mounted, empty, once the field
  // first opens, so it's there before it has anything to say, and a slider never opened adds none to the page.
  const [said, setSaid] = useState<string | null>(null);
  const max = props.max ?? MAX_TYPED_MIN;
  const parse = (text: string) => {
    const minutes = parseMinutes(text, { bare: props.kind === 'aim' ? 'hours' : 'split' });
    return minutes === null ? null : Math.min(minutes, max);
  };
  const typed = draft === null ? null : parse(draft);
  const step = typed !== null ? estIndex(typed) : (held ?? estIndex(rest));
  // A value between steps, such as a block's length or a typed time, reads as it is until the thumb moves.
  const resting = held === null ? rest : (EST_STEPS[held] ?? 0);
  const read = (minutes: Minutes) => (minutes ? formatMinutes(minutes) : (props.noneLabel ?? 'No estimate'));
  const text = read(typed ?? resting);
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;
  // The step last passed on, or the resting value's own, so letting go and then losing focus passes it on once.
  const passed = useRef({ value: rest, step: estIndex(rest) });
  if (passed.current.value !== rest) passed.current = { value: rest, step: estIndex(rest) };
  // Whether the field is open, read by the ways it closes, so closing it twice, as Enter and then the blur of focus
  // going back to the slider would, sets the time once.
  const editing = useRef<{ select: boolean } | null>(null);
  const send = (minutes: Minutes) => {
    setSent((s) => ({ ...s, ahead: [...s.ahead, minutes] }));
    onChange.current(minutes);
  };
  // React's onChange comes at every step, as the input event does. The native change event comes when a drag is let
  // go and on each key; losing focus covers a drag whose change event never came.
  useEffect(() => {
    const el = input.current!;
    const pass = () => {
      // While the field is open, the thumb shows what's typed; that's set, or not, as the field closes.
      if (editing.current) return;
      const at = Number(el.value);
      // Back on the resting value's own step, it reads as that value again.
      if (at === estIndex(passed.current.value)) setMoving(null);
      if (at === passed.current.step) return;
      passed.current = { ...passed.current, step: at };
      send(EST_STEPS[at] ?? 0);
    };
    el.addEventListener('change', pass);
    el.addEventListener('blur', pass);
    return () => {
      el.removeEventListener('change', pass);
      el.removeEventListener('blur', pass);
    };
  }, []);

  const open = (start: string, select: boolean) => {
    editing.current = { select };
    setSaid('');
    setBad(false);
    setDraft(start);
  };
  const close = (how: 'enter' | 'leave' | 'cancel') => {
    if (!editing.current || !field.current) return;
    const minutes = how === 'cancel' ? null : parse(field.current.value);
    if (how === 'enter' && minutes === null) return setBad(true);
    editing.current = null;
    setDraft(null);
    setBad(false);
    if (minutes !== null && minutes !== rest) send(minutes);
    if (how === 'leave' && minutes === null) setSaid('Time not changed');
    // Focus goes back to the slider, which reads out the time; leaving the field took it somewhere already.
    if (how !== 'leave') input.current?.focus();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  const isOpen = draft !== null;
  useEffect(() => {
    const el = field.current;
    if (!isOpen || !el) return;
    el.focus();
    if (editing.current?.select) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
    // Esc and Enter stop at the field: on the field itself, so they're done before a popup, Capture or a form around
    // it sees them, as each listens further up.
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current(event.key === 'Enter' ? 'enter' : 'cancel');
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [isOpen]);

  // In the iPhone app the value opens the system's wheel, which sets the time at each stop, as a slider change does.
  const wheel = useAppIfAny()?.platform.pickDuration;
  const turn = async (button: HTMLButtonElement) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    await wheel!({ minutes: resting, max, anchor: { x, y, width, height } }, (minutes) => send(Math.min(minutes, max)));
    button.focus();
  };

  const name = props.label.charAt(0).toLowerCase() + props.label.slice(1);
  return (
    <div className="estslider">
      <label id={`${id}-label`} className={props.hideLabel ? 'sr' : 'small'} htmlFor={id}>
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
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          // On desktop, a digit typed on the slider starts the field with it.
          if (/^\d$/.test(event.key) && !input.current?.closest("[data-layout='phone']")) {
            event.preventDefault();
            return open(event.key, false);
          }
          // From a time between steps, the arrows go to the steps either side, so from 5h 20m left is 5h and right 6h.
          const by = ARROWS[event.key];
          if (!by || held !== null || EST_STEPS.includes(rest)) return;
          event.preventDefault();
          const to = by < 0 ? EST_STEPS.findLast((m) => m < rest) : EST_STEPS.find((m) => m > rest);
          if (to === undefined) return;
          props.onMove?.(to);
          send(to);
        }}
      />
      {/* One column of fixed width: the field opens over the button, which keeps its place, so nothing moves. */}
      <span className="small estval">
        <button
          type="button"
          className={isOpen ? 'estbtn under' : 'estbtn'}
          aria-label={`${read(resting)}, edit ${name}`}
          onClick={(event) => (wheel ? void turn(event.currentTarget) : open(resting ? formatMinutes(resting) : '', true))}
        >
          {/* While the field is open this keeps the time it opened on, so the column keeps its width as you type. */}
          <span>{read(resting)}</span>
        </button>
        {isOpen && (
          <input
            ref={field}
            className={bad ? 'estfield bad' : 'estfield'}
            type="text"
            value={draft}
            placeholder="5h 20m"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            aria-labelledby={`${id}-label`}
            aria-describedby={bad ? `${id}-hint ${id}-err` : `${id}-hint`}
            aria-invalid={bad || undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              setBad(false);
            }}
            onBlur={() => close('leave')}
          />
        )}
        {bad && (
          <span id={`${id}-err`} className="fielderr esterr" role="alert">
            Not a time
          </span>
        )}
      </span>
      <span id={`${id}-hint`} className="sr">
        Like 5h 20m
      </span>
      {/* Without the status role, so a screen's own status line stays the one by that name. */}
      {said !== null && (
        <span className="sr" aria-live="polite">
          {said}
        </span>
      )}
    </div>
  );
}
