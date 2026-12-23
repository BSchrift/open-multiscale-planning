// A phone sheet dragged down by its top, as people expect of a sheet on iPhone: it follows the finger, and the page
// behind lightens as it goes. Let go far enough down, or flicked down, it carries on out of sight and closes as a tap
// outside it does. Let go short of that, or while pushing it back up, it springs back. Either way it goes on the day
// swipe's spring (swipePhysics.ts), starting at the finger's speed, so a flick never slows as the finger lifts. With
// reduced motion it closes or settles at once. Its top takes touch-action: none, so the phone doesn't scroll the sheet
// instead. Moves and the release are read from the window, since a finger soon leaves the strip it started on.

import type { PointerEvent as ReactPointerEvent } from 'react';
import { spring, SWIPE, velocity } from './week/swipePhysics';
import type { Sample } from './week/swipePhysics';

/** Let go at least this far down and the sheet closes. */
const CLOSE_PX = 80;
/** A flick down closes it from at least this far, past iOS's 10pt touch slop, so a twitch never throws away what was typed. */
const FLICK_MIN_PX = 16;
/** The springs are drawn as keyframes this far apart, in ms, and run by the browser off the page's own thread. */
const FRAME_MS = 1000 / 60;

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof Element.prototype.animate !== 'function';

/**
 * Where the sheet is, frame by frame, from `from` px down to `to`, leaving at `v` px per ms: the day swipe's spring,
 * stopped as it first reaches `to`, so it never overshoots above where it rests.
 */
function springPath(from: number, to: number, v: number) {
  const at = spring(from - to, v * 1000, SWIPE.response, SWIPE.damping);
  const path = [from];
  for (let t = FRAME_MS; t < 1000; t += FRAME_MS) {
    const y = to + at(t / 1000)[0];
    if ((y - to) * (from - to) <= 0) break;
    path.push(y);
  }
  return [...path, to];
}

/** For the sheet top's onPointerDown. With `stays`, closing asks first, so a drag springs back rather than taking the sheet off the screen. */
export function dragToClose(event: ReactPointerEvent<HTMLElement>, onClose: () => void, stays = false) {
  if (event.button !== 0) return;
  const sheet = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
  if (!sheet) return;
  // A mouse or trackpad pressed here would take focus from the field. A click on the heading still gives it back.
  if (event.pointerType === 'mouse') event.preventDefault();
  const before = sheet.previousElementSibling;
  const scrim = before instanceof HTMLElement && before.matches('.scrim') ? before : null;
  // Read once: a layout read on each move would hold up the frame.
  const height = sheet.offsetHeight || 1;
  const shade = (y: number) => Math.max(0, 1 - y / height);
  const place = (y: number) => {
    sheet.style.transform = y ? `translateY(${y}px)` : '';
    if (scrim) scrim.style.opacity = y ? String(shade(y)) : '';
  };
  // Each on a layer of its own while it's dragged, so a move shifts the one and fades the other without painting
  // anything. Painting the page again on each move, as before, left the sheet far behind the finger on an iPhone.
  const layers = (on: boolean) => {
    sheet.style.willChange = on ? 'transform' : '';
    if (scrim) scrim.style.willChange = on ? 'opacity' : '';
  };
  layers(true);
  // Caught while it springs back, it's held where it is.
  const springing = sheet.getAnimations?.() ?? [];
  let down = springing.length ? Math.max(0, new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42) : 0;
  for (const a of [...springing, ...(scrim?.getAnimations?.() ?? [])]) a.cancel();
  place(down);
  const { pointerId } = event;
  const from = event.clientY - down;
  const samples: Sample[] = [{ t: event.timeStamp, x: down }];
  let moved = false;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    down = Math.max(0, e.clientY - from);
    moved ||= down > 0;
    samples.push({ t: e.timeStamp, x: e.clientY - from });
    place(down);
  };
  // A drag short enough for the phone to take for a tap still ends in that tap's click, where the finger went down,
  // which the sheet has since moved off: on the page behind, it closed the sheet, and on anything else it took focus
  // from the field, so the keyboard went down. Cancelling the touch's end cancels the tap. iOS sends that click on its
  // own later, past where the click after a drag can be swallowed, but the touch's end comes with the release.
  const noTap = (e: TouchEvent) => {
    if (moved && e.cancelable) e.preventDefault();
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    // The touch's end comes in the same turn as the release.
    setTimeout(() => window.removeEventListener('touchend', noTap, true));
    if (e.type === 'pointerup') move(e);
    const v = velocity(samples, e.timeStamp);
    // Never while pushing it back up: that's someone changing their mind.
    const far = e.type === 'pointerup' && v > -SWIPE.flick && (down >= CLOSE_PX || (down >= FLICK_MIN_PX && v >= SWIPE.flick));
    // One that asks before it closes springs back up, with the question.
    const closing = far && !stays;
    if (far && (stays || still())) onClose();
    if (closing && still()) return;
    if (!closing) place(0);
    if ((!closing && !down) || still()) return layers(false);
    // Closing, it goes to just below the screen, untouchable on the way, then closes.
    const to = closing ? window.innerHeight - sheet.getBoundingClientRect().top + down : 0;
    const path = springPath(down, to, v);
    const timing = { duration: (path.length - 1) * FRAME_MS, fill: closing ? ('forwards' as const) : ('none' as const) };
    if (closing) for (const el of [sheet, scrim]) if (el) el.style.pointerEvents = 'none';
    scrim?.animate(
      path.map((y) => ({ opacity: shade(y) })),
      timing,
    );
    sheet.animate(
      path.map((y) => ({ transform: `translateY(${y}px)` })),
      timing,
    ).onfinish = () => {
      if (!closing) layers(false);
      else if (sheet.isConnected) onClose();
    };
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('touchend', noTap, { capture: true, passive: false });
}
