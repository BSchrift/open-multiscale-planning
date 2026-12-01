// A phone sheet dragged down by its top, as people expect of a sheet on iPhone: it follows the finger, and let go far
// enough down, or flicked down, it closes as a tap outside it does. Otherwise it springs back, at once with reduced
// motion. Its top takes touch-action: none, so the phone doesn't scroll the sheet instead. Moves and the release are read
// from the window, since a finger soon leaves the strip it started on.

import type { PointerEvent as ReactPointerEvent } from 'react';
import { SWIPE, velocity } from './week/swipePhysics';
import type { Sample } from './week/swipePhysics';

/** Let go at least this far down and the sheet closes. */
const CLOSE_PX = 80;
/** A flick down closes it from at least this far, so a tap's jitter never does. */
const FLICK_MIN_PX = 10;

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof Element.prototype.animate !== 'function';

/** For the sheet top's onPointerDown. */
export function dragToClose(event: ReactPointerEvent<HTMLElement>, onClose: () => void) {
  if (event.button !== 0) return;
  const sheet = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
  if (!sheet) return;
  // Caught while it springs back, it's held where it is.
  const springing = sheet.getAnimations?.() ?? [];
  let down = springing.length ? Math.max(0, new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42) : 0;
  for (const a of springing) a.cancel();
  sheet.style.transform = down ? `translateY(${down}px)` : '';
  const { pointerId } = event;
  const from = event.clientY - down;
  const samples: Sample[] = [{ t: event.timeStamp, x: down }];
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    down = Math.max(0, e.clientY - from);
    samples.push({ t: e.timeStamp, x: e.clientY - from });
    sheet.style.transform = down ? `translateY(${down}px)` : '';
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (e.type === 'pointerup') {
      down = Math.max(0, e.clientY - from);
      samples.push({ t: e.timeStamp, x: e.clientY - from });
      // Left where the finger let go, as it goes, so it doesn't jump back for a frame first.
      if (down >= CLOSE_PX || (down >= FLICK_MIN_PX && velocity(samples, e.timeStamp) >= SWIPE.flick)) return onClose();
    }
    sheet.style.transform = '';
    if (!down || still()) return;
    const css = getComputedStyle(document.documentElement);
    sheet.animate([{ transform: `translateY(${down}px)` }, { transform: 'none' }], {
      duration: parseFloat(css.getPropertyValue('--dur-slow')) || 250,
      easing: css.getPropertyValue('--ease').trim() || 'ease-out',
    });
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
