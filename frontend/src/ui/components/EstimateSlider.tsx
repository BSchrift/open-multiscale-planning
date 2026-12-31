// The one way to set a time estimate or an aim, in 5-minute steps from none, all the way left, to 16h. Short times take
// most of the track, so past 2h a quick drag goes stop to stop and a slow one goes in fives (estimateDrag.ts). The arrow
// keys go in fives and Page Up and Page Down by half an hour. The value beside it is a button that opens a field for an
// exact time, such as 5h 20m, up to 99h 55m, or in the iPhone app the system's hours and minutes wheel in a popover.
//
// The thumb follows a drag step by step, but the value is passed on only once it's let go, and on each arrow key. Many
// callers save it, and every save re-reads each screen's data, so saving each step made a drag lag behind the mouse.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { formatMinutes, MAX_TYPED_MIN, parseMinutes } from '../../core/dates';
import type { Minutes } from '../../core/types';
import { useAppIfAny } from '../app/store';
import { inFives, nextStop, nudged, placeOf, press, pull } from './estimateDrag';
import type { Drag } from './estimateDrag';
import { EST_STEPS } from './estimateSteps';

export { EST_STEPS, SLIDER_STEP } from './estimateSteps';

const LAST = EST_STEPS.length - 1;
/** The input's step, in stops: finer than a pixel, so the thumb can rest between two stops, and exact in binary. */
const STEP = 1 / 64;
/**
 * How far a screen reader moves the thumb each time: by the input's step in WebKit, as VoiceOver on iPhone does, or by 1,
 * or a twentieth of the track, in Chromium, where a slider has more steps than it counts. Each goes to the next stop,
 * wherever the thumb is, so a long time isn't a hundred swipes away; the value beside it sets an exact one.
 */
const SPOKEN = [STEP, 1, LAST / 20];
/** The thumb's width, as shell.css draws it. */
const THUMB_PX = 24;
/** How long after a press a phone's browser can still press the slider for it. */
const TAP_MS = 700;

const KEYS: Record<string, number> = {
  ArrowLeft: -5,
  ArrowDown: -5,
  ArrowRight: 5,
  ArrowUp: 5,
  PageDown: -30,
  PageUp: 30,
  Home: -Infinity,
  End: Infinity,
};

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
  'data-tour'?: string;
  /** What the leftmost position reads as. */
  noneLabel?: string;
  /** How a number typed on its own reads: an estimate's is hours under 10 and minutes from 10, an aim's always hours. */
  kind?: 'estimate' | 'aim';
  /** The longest time that can be typed, 99h 55m unless given. */
  max?: Minutes;
  /** The least it goes to, such as what's already on the calendar: the thumb stops there. */
  min?: Minutes;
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
  // The time shown while the thumb moves. It holds until where the thumb rests changes, as it does once the time is
  // passed on, or when a value from elsewhere comes.
  const [moving, setMoving] = useState<{ minutes: Minutes; from: Minutes } | null>(null);
  // Once the value moves on, the drag is over, so a later return to the old value, as an Undo does, shows that value.
  if (moving && moving.from !== rest) setMoving(null);
  const held = moving && moving.from === rest ? moving.minutes : null;
  // The field's text while it's open. Nothing is saved while typing, but the thumb follows what the text reads as.
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  // What a screen reader hears when leaving the field changed nothing. Its live region is mounted, empty, once the field
  // first opens, so it's there before it has anything to say, and a slider never opened adds none to the page.
  const [said, setSaid] = useState<string | null>(null);
  const max = props.max ?? MAX_TYPED_MIN;
  const least = (minutes: Minutes) => Math.max(minutes, props.min ?? 0);
  const parse = (text: string) => {
    const minutes = parseMinutes(text, { bare: props.kind === 'aim' ? 'hours' : 'split' });
    return minutes === null ? null : least(Math.min(minutes, max));
  };
  const typed = draft === null ? null : parse(draft);
  // A value between steps, such as a block's length, reads as it is until the thumb moves.
  const resting = held ?? rest;
  const read = (minutes: Minutes) => (minutes ? formatMinutes(minutes) : (props.noneLabel ?? 'No estimate'));
  const text = read(typed ?? resting);
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;
  // Read by the input's own events, which can come before a draw: the time shown, the drag under way, the place the thumb
  // was last drawn at, and the last one read since.
  const on = useRef({ rest, now: resting, drag: null as Drag | null, drawn: 0, read: null as number | null, pressed: -Infinity, followed: false });
  if (on.current.rest !== rest) on.current.drag = null;
  on.current.rest = rest;
  on.current.now = resting;
  useLayoutEffect(() => {
    on.current.drawn = Number(input.current!.value);
    on.current.read = null;
  });
  // Whether the field is open, read by the ways it closes, so closing it twice, as Enter and then the blur of focus
  // going back to the slider would, sets the time once.
  const editing = useRef<{ select: boolean } | null>(null);
  const send = (minutes: Minutes) => {
    setSent((s) => ({ ...s, ahead: [...s.ahead, minutes] }));
    onChange.current(minutes);
  };
  /** Shows the time the thumb has moved to, and tells what follows it. */
  const show = (to: Minutes) => {
    const minutes = least(to);
    if (minutes === on.current.now) return;
    on.current.now = minutes;
    setMoving({ minutes, from: on.current.rest });
    props.onMove?.(minutes);
  };
  const stopPxOf = (el: HTMLElement) => Math.max(el.clientWidth - THUMB_PX, 0) / LAST;
  /** Moves the drag under way on to a place, at the time the finger was there rather than when a busy page hears of it. */
  const go = (place: number, at = performance.now()) => {
    const drag = on.current.drag!;
    on.current.drag = pull(drag, place, Math.max(at, drag.seen.at(-1)!.at), stopPxOf(input.current!));
    show(on.current.drag.shown);
  };
  /** Reads where the browser has put the thumb: where it's pressed, or a screen reader's step from where it was. */
  const take = (el: HTMLInputElement) => {
    const to = Number(el.value);
    const { now, drag, drawn, pressed, followed } = on.current;
    if (to === drawn || to === on.current.read) return;
    on.current.read = to;
    if (drag?.seen.length) return followed ? undefined : go(to);
    const by = to - drawn;
    const at = drag ? pressed : performance.now();
    // A phone's browser can press the slider for a tap a moment after the finger has gone.
    const finger = !!drag || at - pressed < TAP_MS;
    if (!finger && SPOKEN.some((far) => Math.abs(Math.abs(by) - far) < STEP / 2)) return show(nextStop(now, by));
    const stopPx = stopPxOf(el);
    const next = press(to, now, at, finger && stopPx ? THUMB_PX / 2 / stopPx : 0);
    if (drag) on.current.drag = next;
    show(next.shown);
  };
  /**
   * Follows the finger once the browser has put the thumb where it pressed, by its own place rather than the thumb's,
   * which stops at the track's ends. A press the browser takes for something else, such as a scroll, moves nothing.
   */
  const follow = (event: PointerEvent) => {
    if (!on.current.drag?.seen.length) return;
    on.current.followed = true;
    const el = input.current!;
    go((event.clientX - el.getBoundingClientRect().left - THUMB_PX / 2) / stopPxOf(el), event.timeStamp);
  };
  const latest = useRef({ take, follow });
  latest.current = { take, follow };
  // React's onChange comes at every move, as the input event does. The native change event comes when a drag is let go or
  // a screen reader moves the thumb; the finger going, or losing focus, covers a drag whose change event never came.
  useEffect(() => {
    const el = input.current!;
    const pass = () => {
      // While the field is open, the thumb shows what's typed; that's set, or not, as the field closes.
      if (editing.current) return;
      latest.current.take(el);
      const { rest, drag } = on.current;
      const now = least(drag?.seen.length ? drag.shown : on.current.now);
      on.current.drag = null;
      if (now === rest) return;
      // Back on the resting value's own step, it reads as that value again.
      if (now === inFives(rest)) return setMoving(null);
      on.current.rest = now;
      send(now);
    };
    let finger: number | undefined;
    const move = (event: PointerEvent) => event.pointerId === finger && latest.current.follow(event);
    const letGo = (event?: PointerEvent) => {
      if (event && event.pointerId !== finger) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', letGo);
      window.removeEventListener('pointercancel', letGo);
      // A press not read yet is read by what the browser sends after it.
      if (on.current.drag?.seen.length) pass();
      on.current.drag = null;
    };
    const down = (event: PointerEvent) => {
      letGo();
      finger = event.pointerId;
      Object.assign(on.current, { pressed: event.timeStamp, followed: false, drag: { minutes: 0, shown: 0, raw: 0, slow: false, seen: [] } satisfies Drag });
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', letGo);
      window.addEventListener('pointercancel', letGo);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('change', pass);
    el.addEventListener('blur', pass);
    return () => {
      letGo();
      el.removeEventListener('pointerdown', down);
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
    await wheel!({ minutes: resting, max, anchor: { x, y, width, height } }, (minutes) => send(least(Math.min(minutes, max))));
    button.focus();
  };

  const name = props.label.charAt(0).toLowerCase() + props.label.slice(1);
  return (
    <div className="estslider" data-tour={props['data-tour']}>
      <label id={`${id}-label`} className={props.hideLabel ? 'sr' : 'small'} htmlFor={id}>
        {props.label}
      </label>
      <input
        ref={input}
        id={id}
        type="range"
        min={0}
        max={LAST}
        step={STEP}
        value={placeOf(typed ?? resting)}
        aria-valuetext={text}
        onChange={(event) => take(event.target)}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          // On desktop, a digit typed on the slider starts the field with it.
          if (/^\d$/.test(event.key) && !input.current?.closest("[data-layout='phone']")) {
            event.preventDefault();
            return open(event.key, false);
          }
          // From a time between steps, the arrows go to the steps either side, so from 22m left is 20m and right 25m.
          const by = KEYS[event.key];
          if (by === undefined) return;
          event.preventDefault();
          const to = least(nudged(resting, by));
          if (to === resting) return;
          props.onMove?.(to);
          send(to);
        }}
      />
      {/* One column of fixed width: the field opens over the button, which keeps its place, so nothing moves. The
          button holds the room "No estimate" takes (data-none, shell.css), so the slider's track keeps its length and
          place whatever the value reads. */}
      <span className="small estval">
        <button
          type="button"
          className={isOpen ? 'estbtn under' : 'estbtn'}
          data-none={read(0)}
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
