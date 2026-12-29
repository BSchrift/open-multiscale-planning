// On phone, a page that slid in from the right goes back with a swipe from the left edge of the screen, as on iPhone. It
// follows the finger, the page under it coming back from the third of the way left it had moved, by the motion a tap on
// Back runs, moved by hand (motion.ts). Let go past halfway or with speed, it goes back; let go short of that, pushed
// back, or with the finger taken away, it springs back to where it was. Changes not saved ask first, and the page stays.
// Both ways it goes on the day swipe's spring (swipePhysics.ts), starting at the finger's speed. With reduced motion
// nothing follows the finger, and the page changes as it lifts.
//
// The finger is the swipe's only once it has moved right from the edge: until then it's a tap, a scroll or a hold, and
// what's under it has it. A slider, a row scrolled sideways, the field being typed in and what drags by hand keep theirs.

import { heldPointers, HOLD_MS, SLOP_PX, swallowClick } from '../components/weekgrid/drop';
import { pickTarget, spring, SWIPE, velocity } from '../components/week/swipePhysics';
import type { Sample } from '../components/week/swipePhysics';
import { typing } from './keyboard';
import type { ByHand } from './motion';

/** How far from the left edge of the screen a finger can go down and swipe back, in px. */
export const BACK_EDGE_PX = 24;

/**
 * Whether a page let go `x` px along at `v` px per ms goes back: when momentum carries it past halfway, or with speed, by
 * the rule a swipe from day to day goes by. Never from a twitch.
 */
export const goesBack = (x: number, v: number, width: number) =>
  x >= SWIPE.flickMin && pickTarget({ pos: x, v, width, rate: SWIPE.rate, flick: SWIPE.flick, start: 0, min: 0, max: 1 }).target === 1;

/** Whether something under the finger takes a sideways drag itself. */
function dragsSideways(target: Element, area: Element): boolean {
  if (target.closest('input[type="range"], [role="slider"]')) return true;
  if (typing(target) && target === document.activeElement) return true;
  for (let el: Element | null = target; el && el !== area; el = el.parentElement) {
    // Scrolled along, a row goes back to its start first.
    if (el.scrollLeft > 0 || getComputedStyle(el).touchAction === 'none') return true;
  }
  return false;
}

export interface SwipeBack {
  /** The page shown, or null when there's nowhere to go back to. */
  page(): HTMLElement | null;
  /** Draws the page back shows under it and gives both to move, or null when nothing should move. */
  peek(): ByHand | null;
  /** Whether the page has changes that aren't saved, which it then says. */
  asks(): boolean;
  /** The swipe is over: goes back, or leaves the page as it was. Draws the change before it returns. */
  done(back: boolean): void;
}

interface Finger {
  id: number;
  x0: number;
  y0: number;
  t0: number;
  now0: number;
  /** Where it was as the page began to follow it, and since; none until then. */
  from: number;
  samples: Sample[];
}

/** Takes swipes back on the page area. Returns what stops it. */
export function swipeBack(area: HTMLElement, on: SwipeBack): () => void {
  let finger: Finger | null = null;
  /** The page the finger went down on. */
  let page: HTMLElement | null = null;
  let hand: ByHand | null = null;
  let pos = 0;
  let width = 0;
  /** What the spring is going to: the page's whole width, or 0. */
  let going: { to: number; raf: number } | null = null;
  /** While the swipe tells whatever else had the finger that it's taken. */
  let taking = false;

  const place = (x: number) => {
    pos = Math.max(0, Math.min(width, x));
    hand?.to(pos / width);
  };
  const finish = (back: boolean) => {
    if (going) cancelAnimationFrame(going.raf);
    going = null;
    const moved = hand;
    hand = null;
    pos = 0;
    // The pages stay where they've come to until the change is drawn, so neither is seen to move.
    on.done(back);
    moved?.end();
  };
  const settle = (back: boolean, v: number) => {
    if (!hand) return finish(back);
    const to = back ? width : 0;
    const from = pos;
    const at = spring(from - to, v * 1000, SWIPE.response, SWIPE.damping);
    const t0 = performance.now();
    const tick = (now: number) => {
      if (on.page() !== page) return finish(false);
      const x = to + at(Math.max(0, now - t0) / 1000)[0];
      // Stopped as it first gets there, so it never overshoots.
      if (Math.abs(x - to) < 0.5 || (x - to) * (from - to) <= 0) return finish(back);
      place(x);
      going = { to, raf: requestAnimationFrame(tick) };
    };
    going = { to, raf: requestAnimationFrame(tick) };
  };

  const letGo = () => {
    finger = null;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('touchmove', still);
  };
  const giveUp = () => {
    const swiping = !!finger?.samples.length;
    letGo();
    if (!swiping) return;
    if (on.page() === page) settle(false, 0);
    else finish(false);
  };
  const move = (e: PointerEvent) => {
    const f = finger;
    if (!f || e.pointerId !== f.id) return;
    // The page went meanwhile, as one deleted on another device does.
    if (on.page() !== page) return giveUp();
    if (!f.samples.length) {
      const [dx, dy] = [e.clientX - f.x0, e.clientY - f.y0];
      if (Math.hypot(dx, dy) <= SLOP_PX) return;
      const held = Math.max(performance.now() - f.now0, e.timeStamp - f.t0) >= HOLD_MS || heldPointers.has(f.id);
      if (held || dx <= Math.abs(dy)) return letGo();
      // Whatever else was following the finger lets go, as when the browser takes one to scroll.
      taking = true;
      e.target?.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: f.id, pointerType: e.pointerType, isPrimary: e.isPrimary }));
      taking = false;
      f.from = e.clientX;
      width = area.clientWidth || 1;
      hand = on.peek();
    }
    f.samples.push({ t: e.timeStamp, x: e.clientX });
    while (f.samples.length > 2 && e.timeStamp - f.samples[0]!.t > 150) f.samples.shift();
    place(e.clientX - f.from);
  };
  const up = (e: PointerEvent) => {
    const f = finger;
    if (!f || e.pointerId !== f.id) return;
    letGo();
    if (!f.samples.length) return;
    if (e.clientX !== f.samples.at(-1)!.x) {
      f.samples.push({ t: e.timeStamp, x: e.clientX });
      place(e.clientX - f.from);
    }
    // Letting go after a swipe isn't a tap on whatever is under the finger.
    swallowClick(area);
    const v = velocity(f.samples, e.timeStamp);
    if (on.page() !== page) return finish(false);
    settle(goesBack(pos, v, width) && !on.asks(), v);
  };
  const cancel = (e: PointerEvent) => {
    if (!taking && e.pointerId === finger?.id) giveUp();
  };
  // Once the page follows the finger, it doesn't scroll too.
  const still = (e: TouchEvent) => {
    if (finger?.samples.length && e.cancelable) e.preventDefault();
  };
  const down = (e: PointerEvent) => {
    // Still settling from the last swipe: it's there at once, and this is a press on what's there now.
    if (going) finish(going.to > 0);
    // A second finger is a pinch.
    if (finger) return giveUp();
    page = on.page();
    if (!page || e.pointerType === 'mouse' || !e.isPrimary) return;
    if (e.clientX - area.getBoundingClientRect().left > BACK_EDGE_PX || dragsSideways(e.target as Element, area)) return;
    finger = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, now0: performance.now(), from: 0, samples: [] };
    // Before the window's other listeners, so a swipe that's back's is never also a swipe to another day.
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('touchmove', still, { passive: false });
  };
  area.addEventListener('pointerdown', down);
  return () => {
    area.removeEventListener('pointerdown', down);
    letGo();
    if (going) cancelAnimationFrame(going.raf);
    hand?.end();
  };
}
