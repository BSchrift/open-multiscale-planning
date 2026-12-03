// A phone sheet dragged down by its top, as people expect of a sheet on iPhone: it follows the finger, and the page
// behind lightens as it goes. Let go far enough down, or flicked down, it slides the rest of the way out and closes as a
// tap outside it does. Let go short of that, or while pushing it back up, it springs back. With reduced motion it closes
// or settles at once. Its top takes touch-action: none, so the phone doesn't scroll the sheet instead. Moves and the
// release are read from the window, since a finger soon leaves the strip it started on.

import type { PointerEvent as ReactPointerEvent } from 'react';
import { SWIPE, velocity } from './week/swipePhysics';
import type { Sample } from './week/swipePhysics';

/** Let go at least this far down and the sheet closes. */
const CLOSE_PX = 80;
/** A flick down closes it from at least this far, so a twitch never throws away what was typed. */
const FLICK_MIN_PX = 32;

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof Element.prototype.animate !== 'function';

const motion = (duration: string) => {
  const css = getComputedStyle(document.documentElement);
  return { duration: parseFloat(css.getPropertyValue(duration)) || 200, easing: css.getPropertyValue('--ease').trim() || 'ease-out' };
};

/** For the sheet top's onPointerDown. */
export function dragToClose(event: ReactPointerEvent<HTMLElement>, onClose: () => void) {
  if (event.button !== 0) return;
  const sheet = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
  if (!sheet) return;
  // A mouse or trackpad pressed here would take focus from the field. A click on the heading still gives it back.
  if (event.pointerType === 'mouse') event.preventDefault();
  const before = sheet.previousElementSibling;
  const scrim = before instanceof HTMLElement && before.matches('.scrim') ? before : null;
  const place = (y: number) => {
    sheet.style.transform = y ? `translateY(${y}px)` : '';
    if (scrim) scrim.style.opacity = y ? String(Math.max(0, 1 - y / (sheet.offsetHeight || 1))) : '';
  };
  // Caught while it springs back, it's held where it is.
  const springing = sheet.getAnimations?.() ?? [];
  let down = springing.length ? Math.max(0, new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42) : 0;
  for (const a of [...springing, ...(scrim?.getAnimations?.() ?? [])]) a.cancel();
  place(down);
  const { pointerId } = event;
  const from = event.clientY - down;
  const samples: Sample[] = [{ t: event.timeStamp, x: down }];
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    down = Math.max(0, e.clientY - from);
    samples.push({ t: e.timeStamp, x: e.clientY - from });
    place(down);
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (e.type === 'pointerup') move(e);
    const shade = scrim?.style.opacity || '1';
    const v = velocity(samples, e.timeStamp);
    // Never while pushing it back up: that's someone changing their mind.
    if (e.type === 'pointerup' && v > -SWIPE.flick && (down >= CLOSE_PX || (down >= FLICK_MIN_PX && v >= SWIPE.flick))) {
      if (still()) return onClose();
      // From where the finger let go to below the screen, then closed, untouchable on the way.
      const gone = window.innerHeight - sheet.getBoundingClientRect().top + down;
      const out = { ...motion('--dur-medium'), fill: 'forwards' as const };
      for (const el of [sheet, scrim]) if (el) el.style.pointerEvents = 'none';
      scrim?.animate([{ opacity: shade }, { opacity: 0 }], out);
      sheet.animate([{ transform: `translateY(${down}px)` }, { transform: `translateY(${gone}px)` }], out).onfinish = () => {
        if (sheet.isConnected) onClose();
      };
      return;
    }
    place(0);
    if (!down || still()) return;
    const back = motion('--dur-slow');
    sheet.animate([{ transform: `translateY(${down}px)` }, { transform: 'none' }], back);
    scrim?.animate([{ opacity: shade }, { opacity: 1 }], back);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
