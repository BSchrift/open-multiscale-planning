import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { swipeBack, swipeOff, uncover } from './swipe';

// jsdom runs no CSS, so a card on its way has one animation that never ends. How cards go is process.test.tsx's, and how
// far, e2e/process-swipe.spec.ts's.
beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.style.setProperty('--dur-medium', '.2s');
  Object.assign(HTMLElement.prototype, { getAnimations: () => [{ finished: new Promise(() => undefined) } as unknown as Animation] });
});

afterEach(() => {
  uncover();
  document.body.replaceChildren();
  document.documentElement.style.removeProperty('--dur-medium');
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
  vi.useRealTimers();
});

it("starts a card's time only once the browser has drawn the next one, since a slow phone can take the whole swipe to", () => {
  document.body.innerHTML = '<div data-layout="desktop"><div class="pxcard"><h1>Fix the gate</h1></div></div>';
  swipeOff(document.querySelector<HTMLElement>('.pxcard'));
  const off = document.querySelector<HTMLElement>('.pxghost')!;
  // There from the first, over the next card, but still: this frame draws them.
  expect(off.dataset.leave).toBe('');
  vi.advanceTimersToNextFrame();
  expect(off.dataset.leave).toBe('');
  vi.advanceTimersToNextFrame();
  expect(off.dataset.leave).toBe('go');
});

it('brings a card back by --dur-medium though its details are still loading, and draws them on it once they are in', () => {
  document.body.innerHTML = '<div data-layout="desktop"><div class="pxcard"><h1>Fix the gate</h1></div></div>';
  const card = document.querySelector<HTMLElement>('.pxcard')!;
  const back = () => document.querySelector<HTMLElement>('.pxghost[data-enter]');
  const drawn = swipeBack(card);
  card.innerHTML = '<h1>Buy stamps</h1>';
  vi.advanceTimersByTime(199);
  expect(back()).toBeNull();
  vi.advanceTimersByTime(1);
  const coming = back()!;
  expect(coming).toHaveTextContent('Buy stamps');
  // Its record is in, a moment late: the same card, still on its way, now whole.
  card.innerHTML = '<h1>Buy stamps</h1><p id="notes">The large ones.</p>';
  drawn();
  expect(back()).toBe(coming);
  expect(coming).toHaveTextContent('Buy stampsThe large ones.');
  expect(coming.querySelector('[id]')).toBeNull();
  expect(document.querySelectorAll('.pxghost')).toHaveLength(2);
});
