// How the time slider moves (EstimateSlider.tsx). Its track keeps EST_STEPS evenly apart, so a short time is as wide as
// ever: a place on it is counted in stops, 0 for none to 35 for 16h, and a finger can go past either end. Five minutes
// past 2h is far less than a finger, or a pixel, so a drag there reads its speed. Quick, it goes stop to stop, with the
// thumb under the finger. Slow, it goes in fives from the time it reached, each at least FIVE_PX of the finger's travel,
// and the thumb falls behind the finger until the drag is quick again.

import type { Minutes } from '../../core/types';
import { EST_STEPS, SLIDER_STEP } from './estimateSteps';

const LAST = EST_STEPS.length - 1;
/** The longest time on the slider, 16h. A longer one is typed. */
export const LONGEST = EST_STEPS[LAST]!;
/** 2h, the last of the stops that are five minutes apart, whose place is its time in fives. */
const FIVES = EST_STEPS.findIndex((m, i) => EST_STEPS[i + 1] !== m + SLIDER_STEP);

/** A finger's speed, in pixels a second, under which a drag goes in fives, and over which it goes stop to stop again. */
const SLOW = 60;
const QUICK = 110;
/** How far back its speed is read over, in milliseconds. */
const SPAN = 100;
/**
 * The most a move counts as taking. A finger tells of itself only as it moves, so after a rest the time since is the
 * rest's, and a flick would read as slow.
 */
const STEP_MS = 50;
/** How far a slow finger goes for five minutes past 2h, in pixels, or a stop's width where that's wider. */
const FIVE_PX = 8;

/** Where a time sits on the track: its stop, or as far between two as it is between their times. */
export function placeOf(minutes: Minutes): number {
  if (!(minutes > 0)) return 0;
  if (minutes >= LONGEST) return LAST;
  const i = EST_STEPS.findLastIndex((m) => m <= minutes);
  return i + (minutes - EST_STEPS[i]!) / (EST_STEPS[i + 1]! - EST_STEPS[i]!);
}

/** The time under a place: any up to 2h, then the nearest stop's. */
const timeAt = (place: number) => (place <= FIVES ? Math.max(place, 0) * SLIDER_STEP : EST_STEPS[Math.min(Math.round(place), LAST)]!);
/** The nearest time the slider goes to, which for a longer one, typed, is its end. */
export const inFives = (minutes: number): Minutes => Math.min(Math.max(Math.round(minutes / SLIDER_STEP) * SLIDER_STEP, 0), LONGEST);

export interface Drag {
  /** The time it has reached, between fives too, so a slow drag adds up. */
  minutes: number;
  /** The same in fives, as the slider shows it. */
  shown: Minutes;
  /** The finger's place. */
  raw: number;
  slow: boolean;
  /** Where the finger was lately, to read its speed. None until the press's own place is known. */
  seen: readonly { at: number; raw: number }[];
}

/**
 * A press at a place, with the slider at `minutes`. Within `grab` stops of the thumb, past 2h, it takes hold of the thumb
 * where it is, so a time set in fives isn't lost to a press off its centre. Anywhere else, the thumb goes there.
 */
export function press(raw: number, minutes: Minutes, at: number, grab: number): Drag {
  const held = minutes > EST_STEPS[FIVES]! && Math.abs(raw - placeOf(minutes)) <= grab;
  const to = held ? Math.min(minutes, LONGEST) : timeAt(raw);
  return { minutes: to, shown: inFives(to), raw, slow: held, seen: [{ at, raw }] };
}

/** The drag moved on to a place at a time, in milliseconds, with `stopPx` pixels from stop to stop. */
export function pull(drag: Drag, raw: number, at: number, stopPx: number): Drag {
  // Back over the moves of the last moment, as far as a rest.
  let [from, next, took] = [drag.seen.at(-1)!, at, 0];
  for (const s of drag.seen.toReversed()) {
    [from, took] = [s, took + Math.min(next - s.at, STEP_MS)];
    if (took >= SPAN || next - s.at >= SPAN) break;
    next = s.at;
  }
  const speed = (Math.abs(raw - from.raw) * stopPx * 1000) / Math.max(took, Number.EPSILON);
  const slow = speed < SLOW || (drag.slow && speed <= QUICK);
  const by = raw - drag.raw;
  const there = timeAt(raw);
  // Up to 2h the thumb keeps under the finger at any speed.
  const five = drag.minutes > EST_STEPS[FIVES]! ? Math.max(FIVE_PX / stopPx, 1) : 1;
  const to = slow ? Math.min(Math.max(drag.minutes + (by / five) * SLIDER_STEP, 0), LONGEST) : by > 0 ? Math.max(drag.minutes, there) : by < 0 ? Math.min(drag.minutes, there) : drag.minutes;
  return { minutes: to, shown: inFives(to), raw, slow, seen: [...drag.seen.filter((s) => s.at >= from.at), { at, raw }] };
}

/** A screen reader's own move, on to the next stop, or none past the ends. */
export function nextStop(minutes: Minutes, way: number): Minutes {
  return (way > 0 ? EST_STEPS.find((m) => m > minutes) : EST_STEPS.findLast((m) => m < minutes)) ?? minutes;
}

/** A key's move, on to the next five or by more, up to 16h. A longer time, typed, comes back to 16h and goes no further. */
export function nudged(minutes: Minutes, by: number): Minutes {
  if (by > 0 && minutes >= LONGEST) return minutes;
  const five = (by > 0 ? Math.floor : Math.ceil)(minutes / SLIDER_STEP) * SLIDER_STEP;
  return Math.min(Math.max(five + by, 0), LONGEST);
}
