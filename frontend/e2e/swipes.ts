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
  /** Whether its title, and where it says the item went, are in sight half way, clipped by nothing. */
  inSight: boolean;
  /** How much of the live card sticks out below it, in pixels: none, however tall that is. */
  sticksOut: number;
  /** Whether anything scrolled sideways meanwhile. */
  sideways: boolean;
}

declare global {
  interface Window {
    /** Each card that has started to swipe, held half way, with what's left to see once it's drawn there. */
    swipes: (Omit<Swipe, keyof Drawn> & { drawn?: Drawn; look(): Promise<void> })[];
    /** Set by a test that keeps each card where it is, half way. */
    holdSwipes?: boolean;
  }
}

type Drawn = Pick<Swipe, 'inSight' | 'sticksOut' | 'sideways'>;

/**
 * Notes each card as it starts to swipe, seeing where it is at each quarter of the way, and holds it half way until
 * `swipes` has looked at it there. It's caught as it's told to go, before any of its time has run, so how fast the
 * machine draws changes nothing: a slow one can draw no frame between a swipe's start and its end.
 */
export async function watchSwipes(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.swipes = [];
    const note = (card: HTMLElement) => {
      const [motion] = card.getAnimations().filter((a) => a instanceof CSSAnimation);
      if (!motion) return;
      const ms = Number(motion.effect!.getComputedTiming().duration);
      const rest = card.offsetLeft;
      motion.pause();
      const seen = [0, 0.25, 0.5, 0.75, 1].map((part) => {
        // A hair short of the end, where it would finish and be taken away.
        motion.currentTime = Math.min(part * ms, ms - 0.01);
        const r = card.getBoundingClientRect();
        return { x: r.left - rest, whole: Math.abs(r.width - card.offsetWidth) < 1 && Math.abs(r.height - card.offsetHeight) < 1 && getComputedStyle(card).opacity === '1' };
      });
      motion.currentTime = ms / 2;
      const title = () => card.querySelector('.pxedit > span');
      const drawn = (live: HTMLElement | null): Drawn => {
        const box = card.getBoundingClientRect();
        const [top = 0, , bottom = 0] = getComputedStyle(card).clipPath.match(/-?[\d.]+px/g)?.map(parseFloat) ?? [];
        const layout = document.querySelector('[data-layout]')!;
        return {
          inSight: [title(), card.querySelector('.pxwent')].every((el) => {
            const r = el?.getBoundingClientRect();
            return !r || (r.top >= Math.max(0, box.top + top) && r.bottom <= Math.min(innerHeight, box.bottom - bottom));
          }),
          sticksOut: (live?.offsetHeight ?? 0) - card.offsetHeight,
          sideways: layout.scrollWidth > layout.clientWidth || layout.scrollLeft !== 0 || document.documentElement.scrollWidth > innerWidth,
        };
      };
      window.swipes.push({
        way: 'leave' in card.dataset ? 'off' : 'back',
        item: title()?.textContent ?? '',
        struck: !!title() && getComputedStyle(title()!).textDecorationLine === 'line-through',
        words: card.querySelector('.pxwent')?.textContent ?? null,
        at: seen.map((s) => Math.round(s.x)),
        left: rest,
        width: card.offsetWidth,
        window: innerWidth,
        ms: Math.round(ms),
        whole: seen.every((s) => s.whole),
        // Seen as the browser is about to paint it: after the card has taken the height of the one under it, which can
        // grow as its details load. An observer made later hears of a change after the card's own.
        look() {
          const live = document.querySelector<HTMLElement>(card.matches('.pxcard') ? '.pxcard:not(.pxghost)' : '.pxitem:not(.pxghost)');
          return new Promise((done) => {
            const paints = new ResizeObserver(() => {
              paints.disconnect();
              this.drawn = drawn(live);
              if (!window.holdSwipes) motion.play();
              done();
            });
            paints.observe(live ?? card);
          });
        },
      });
    };
    new MutationObserver((changes) => {
      for (const { target } of changes) if (target instanceof HTMLElement && target.matches(".pxghost:is([data-leave='go'], [data-enter='go'])")) note(target);
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-leave', 'data-enter'] });
  });
}

/** The cards that have swiped since watchSwipes, once there are `n`, each let run on once it's been looked at. */
export async function swipes(page: Page, n: number): Promise<Swipe[]> {
  await expect.poll(() => page.evaluate(() => window.swipes.length)).toBe(n);
  return page.evaluate(async () => {
    await Promise.all(window.swipes.map((s) => s.drawn ?? s.look()));
    return window.swipes.map(({ drawn, look: _, ...s }) => ({ ...s, ...drawn! }));
  });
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
