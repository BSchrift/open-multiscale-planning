// A finger on the page, for the swipes: its touches' times say how fast it goes. Playwright's own touchscreen only taps.
import type { CDPSession, Page } from '@playwright/test';

/** A point the finger passes, `t` ms after it went down. */
export type Point = { x: number; y: number; t: number };

/**
 * One finger, put down, moved and lifted. A touch given a time `t`, in ms after the finger went down, is the touch pointer
 * event a finger makes, carrying that time, in both browsers. One sent now, with `t` left out, is a real touch in
 * Chromium, and in WebKit the pointer event.
 */
export function finger(page: Page) {
  const chromium = page.context().browser()?.browserType().name() === 'chromium';
  let cdp: CDPSession | null = null;
  let last = { x: 0, y: 0 };
  return async (type: 'down' | 'move' | 'up', p: { x: number; y: number } | null, t?: number) => {
    const to = p ?? last;
    last = to;
    if (chromium && t === undefined) {
      if (type === 'down') cdp = await page.context().newCDPSession(page);
      const kind = ({ down: 'touchStart', move: 'touchMove', up: 'touchEnd' } as const)[type];
      await cdp!.send('Input.dispatchTouchEvent', { type: kind, touchPoints: type === 'up' ? [] : [{ x: to.x, y: to.y, id: 1 }] });
      return;
    }
    // The page keeps the time the finger went down, which the events' times count from.
    await page.evaluate(
      ({ type, x, y, t }) => {
        const kind = { down: 'pointerdown', move: 'pointermove', up: 'pointerup' }[type]!;
        const held = window as unknown as { fingerDown: number };
        if (type === 'down') held.fingerDown = performance.now();
        const e = new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'up' ? 0 : 1, clientX: x, clientY: y });
        if (t !== null) Object.defineProperty(e, 'timeStamp', { value: held.fingerDown + t });
        (type === 'down' ? document.elementFromPoint(x, y)! : window).dispatchEvent(e);
      },
      { type, x: to.x, y: to.y, t: t ?? null },
    );
  };
}

/** A finger put down at the first point, moved through the rest at their times, and lifted `upAt` ms after it went down. */
export async function swipe(page: Page, points: readonly Point[], upAt: number) {
  const send = finger(page);
  for (const [i, p] of points.entries()) await send(i ? 'move' : 'down', p, p.t);
  await send('up', null, upAt);
}

/** From `from`, `steps` moves of (dx, dy) each, `every` ms apart. */
export const path = (from: { x: number; y: number }, steps: number, dx: number, dy: number, every: number): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + dx * i, y: from.y + dy * i, t: every * i }));
