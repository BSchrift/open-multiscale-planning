import type { Page } from '@playwright/test';
import { expect } from './platform';

/** One card of Process on its way, as styles/motion.css draws it: how far it is from where it rests, at each quarter. */
export interface Swipe {
  way: 'off' | 'back';
  /** The item on it, whether its title is struck through, and where the card says it went. */
  item: string;
  struck: boolean;
  words: string | null;
  /** Pixels right of where it rests, at 0, 25, 50, 75 and 100% of the way through. */
  at: number[];
  /** Where it rests: its left edge and width. A window's width, to see it leave by. */
  left: number;
  width: number;
  window: number;
  ms: number;
  /** Whether it was its full size and solid the whole way. */
  whole: boolean;
  /** Whether its title, and where it says the item went, are in sight as it starts. */
  inSight: boolean;
  /** How much of the live card sticks out below it as it starts, in pixels: none, however tall that is. */
  sticksOut: number | null;
  /** Whether anything scrolled sideways meanwhile. */
  sideways: boolean;
}

declare global {
  interface Window {
    swipes: Swipe[];
  }
}

/** Notes each card as it starts to swipe, stopping it at each quarter of the way to see where it is, then lets it run on. */
export async function watchSwipes(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.swipes = [];
    document.addEventListener('animationstart', (e) => {
      const card = e.target as HTMLElement;
      if (!card.classList?.contains('pxghost')) return;
      const motion = card.getAnimations().find((a) => (a as CSSAnimation).animationName === (e as AnimationEvent).animationName);
      if (!motion) return;
      const ms = Number(motion.effect!.getComputedTiming().duration);
      const [was, rest] = [motion.currentTime, card.offsetLeft];
      motion.pause();
      const seen = [0, 0.25, 0.5, 0.75, 1].map((part) => {
        // A hair short of the end, where it would finish and be taken away.
        motion.currentTime = Math.min(part * ms, ms - 0.01);
        const r = card.getBoundingClientRect();
        return { x: r.left - rest, whole: Math.abs(r.width - card.offsetWidth) < 1 && Math.abs(r.height - card.offsetHeight) < 1 && getComputedStyle(card).opacity === '1' };
      });
      motion.currentTime = 'leave' in card.dataset ? 0 : ms - 0.01;
      const title = card.querySelector('.pxedit > span');
      const layout = document.querySelector('[data-layout]')!;
      const swipe: Swipe = {
        way: 'leave' in card.dataset ? 'off' : 'back',
        item: title?.textContent ?? '',
        struck: !!title && getComputedStyle(title).textDecorationLine === 'line-through',
        words: card.querySelector('.pxwent')?.textContent ?? null,
        at: seen.map((s) => Math.round(s.x)),
        left: rest,
        width: card.offsetWidth,
        window: innerWidth,
        ms: Math.round(ms),
        whole: seen.every((s) => s.whole),
        inSight: [title, card.querySelector('.pxwent')].every((el) => {
          if (!el) return true;
          const [r, box] = [el.getBoundingClientRect(), card.getBoundingClientRect()];
          return r.top >= Math.max(0, box.top) && r.bottom <= Math.min(innerHeight, box.bottom);
        }),
        sticksOut: null,
        sideways: layout.scrollWidth > layout.clientWidth || layout.scrollLeft !== 0 || document.documentElement.scrollWidth > innerWidth,
      };
      window.swipes.push(swipe);
      // Read as the browser draws it: once the card has taken the height of the one under it.
      const live = document.querySelector<HTMLElement>(card.matches('.pxcard') ? '.pxcard:not(.pxghost)' : '.pxitem:not(.pxghost)')!;
      const drawn = new ResizeObserver(() => {
        swipe.sticksOut = live.offsetHeight - card.offsetHeight;
        drawn.disconnect();
      });
      drawn.observe(live);
      motion.currentTime = was;
      motion.play();
    });
  });
}

/** The cards that have swiped since watchSwipes, once there are `n`. */
export async function swipes(page: Page, n: number): Promise<Swipe[]> {
  await expect.poll(() => page.evaluate(() => window.swipes.filter((s) => s.sticksOut !== null).length)).toBe(n);
  return page.evaluate(() => window.swipes);
}

/**
 * Checks a card travelled as a swipe a person sees: its whole width and on out of the window's right edge, whole and
 * solid all the way, over at least a third of a second. Off, it's part way across at every quarter; back, it ends where
 * it rests.
 */
export function expectTravelled(s: Swipe): void {
  const out = s.window - s.left;
  const [start, quarter, half, threeQuarters, end] = (s.way === 'off' ? s.at : [...s.at].reverse()) as [number, number, number, number, number];
  expect(start, 'where the card rests').toBe(0);
  expect(end, 'all of it out of the window').toBeGreaterThanOrEqual(out);
  expect(end, 'its own width').toBeGreaterThanOrEqual(s.width);
  if (s.way === 'off') {
    expect(quarter).toBeGreaterThan(s.width * 0.15);
    expect(quarter).toBeLessThan(s.width * 0.45);
    expect(half).toBeGreaterThan(s.width * 0.4);
    expect(half).toBeLessThan(out * 0.75);
    expect(threeQuarters).toBeLessThan(out);
  }
  expect(s.inSight, 'its title and where it went in sight').toBe(true);
  expect(s.sticksOut, 'nothing of the card under it sticking out').toBeLessThanOrEqual(1);
  expect(s.whole, 'never shrunk or faded').toBe(true);
  expect(s.ms).toBeGreaterThanOrEqual(330);
  expect(s.sideways, 'nothing scrolls sideways').toBe(false);
}
