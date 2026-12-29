// Every phone sheet is dragged down by its top (Sheet.tsx), as people expect of a sheet on iPhone: it follows the finger,
// and the page behind lightens as it goes. Let go far enough down, or flicked down, it carries on out of sight and closes as a tap
// outside it does. Let go short of that, or while pushing it back up, it springs back. Either way it goes on the day
// swipe's spring (swipePhysics.ts), starting at the finger's speed, so a flick never slows as the finger lifts. With
// reduced motion it closes or settles at once. Changes not saved ask first, and it springs back. Its top takes
// touch-action: none (shell.css), so the phone doesn't scroll the sheet instead. Moves and the release are read from the window, since a finger soon leaves the strip it started on.

import type { PointerEvent as ReactPointerEvent } from 'react';
import { asksFirst } from './editors/useLeave';
import { spring, SWIPE, velocity } from './week/swipePhysics';
import type { Sample } from './week/swipePhysics';

/** Let go at least this far down and the sheet closes. */
const CLOSE_PX = 80;
/**
 * A sheet's top: the strip with its grabber, and its heading's row. shell.css gives the same its touch-action. A sheet
 * that draws its own top, such as Capture's, names it here.
 */
const HEAD = 'h2, p, label, .small, .strong, .between, .tagsheethead, .ovhead, div:not(.stack, .stack8):has(> h2)';
const TOP = `.sheetgrab, .sheetgrab + :is(button, img, ${HEAD}), .sheetgrab + * > :is(${HEAD}):first-child, .capgrab, .cltop, .misstop, .taskpoptop`;
/** What's typed in or set there keeps its own drags. */
const FIELDS = 'input, select, textarea, [contenteditable="true"]';
/** A finger on a button or a ticked choice there drags the sheet once it's down this far, so a tap that wobbles is still a tap. */
const PRESS_PX = 10;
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

/** For the sheet's onPointerDown. */
export function dragToClose(event: ReactPointerEvent<HTMLElement>, onClose: () => void) {
  const [sheet, on] = [event.currentTarget, event.target as Element];
  // What the sheet opened over itself, such as another sheet, tells it of its presses too, being drawn from inside it.
  if (event.button !== 0 || on.closest('[role="dialog"]') !== sheet || !on.closest(TOP) || on.closest(FIELDS)) return;
  const slack = on.closest('button, a, label:has(input)') ? PRESS_PX : 0;
  // A mouse or trackpad pressed here would take focus from the field. A click on the heading still gives it back.
  if (event.pointerType === 'mouse' && !slack) event.preventDefault();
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
  let from = event.clientY - down;
  const samples: Sample[] = [{ t: event.timeStamp, x: down }];
  let moved = false;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (!moved && slack) {
      if (e.clientY - from <= slack) return;
      from += slack;
    }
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
    const closing = e.type === 'pointerup' && v > -SWIPE.flick && (down >= CLOSE_PX || (down >= SWIPE.flickMin && v >= SWIPE.flick)) && !asksFirst(sheet);
    if (closing && still()) return onClose();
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
      if (!closing) return layers(false);
      if (!sheet.isConnected) return;
      onClose();
      // One that stays, as when closing only goes back a step in it, is where it was.
      requestAnimationFrame(() => {
        if (!sheet.isConnected) return;
        for (const el of [sheet, scrim]) {
          for (const a of el?.getAnimations() ?? []) a.cancel();
          if (el) el.style.pointerEvents = '';
        }
        place(0);
        layers(false);
      });
    };
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('touchend', noTap, { capture: true, passive: false });
}
