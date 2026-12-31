import type { PointerEvent as ReactPointerEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdStill } from './holdStill';

/** An element with one animation, which jsdom doesn't run. */
function sliding(playState = 'running') {
  const slide = { playState, pause: () => void (slide.playState = 'paused'), play: () => void (slide.playState = 'running') };
  return { slide, element: { getAnimations: () => [slide] } as unknown as Element };
}
const pointer = (type: string, pointerId = 1) => window.dispatchEvent(Object.assign(new Event(type), { pointerId }));
const press = (element: Element) => holdStill({ pointerId: 1 } as ReactPointerEvent, [element]);

describe('holdStill', () => {
  afterEach(() => vi.useRealTimers());

  it('holds a slide from the press to its click', () => {
    const { slide, element } = sliding();
    press(element);
    expect(slide.playState).toBe('paused');
    pointer('pointerup');
    expect(slide.playState).toBe('paused');
    window.dispatchEvent(new Event('click'));
    expect(slide.playState).toBe('running');
  });

  it('lets it go on when no click comes, or the press is taken away, but not for another finger', () => {
    vi.useFakeTimers();
    const { slide, element } = sliding();
    press(element);
    pointer('pointerup', 2);
    pointer('pointercancel', 2);
    vi.advanceTimersByTime(1000);
    expect(slide.playState).toBe('paused');
    pointer('pointerup');
    vi.advanceTimersByTime(1000);
    expect(slide.playState).toBe('running');

    press(element);
    pointer('pointercancel');
    expect(slide.playState).toBe('running');
  });

  it("leaves alone what isn't sliding, and what was taken over meanwhile", () => {
    const held = sliding('paused');
    press(held.element);
    window.dispatchEvent(new Event('click'));
    expect(held.slide.playState).toBe('paused');

    const { slide, element } = sliding();
    press(element);
    slide.playState = 'idle';
    window.dispatchEvent(new Event('click'));
    expect(slide.playState).toBe('idle');
  });
});
