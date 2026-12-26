import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdDown } from '../../app/testing';
import { perf } from '../../../core/perf';
import { GRAB_PX, HOLD_MS, holdToDrag, timeDrop } from './drop';

/** A block with holdToDrag on its press and a click of its own, noting what each part of a press calls. */
function block(pointerType = 'mouse') {
  const calls: string[] = [];
  const { container } = render(
    <button
      type="button"
      onPointerDown={(e) =>
        holdToDrag(e, {
          lift: () => calls.push('lift'),
          drag: (dx, dy) => calls.push(`drag ${dx},${dy}`),
          drop: () => calls.push('drop'),
          tap: () => calls.push('tap'),
          cancel: () => calls.push('cancel'),
          held: () => calls.push('held'),
          haptic: () => calls.push('haptic'),
        })
      }
      onClick={() => calls.push('click')}
    >
      Write the report
    </button>,
  );
  const el = container.querySelector('button')!;
  const at = { pointerId: 1, pointerType, button: 0 };
  return {
    calls,
    el,
    down: () => fireEvent.pointerDown(el, { ...at, clientX: 100, clientY: 100 }),
    hold: () => holdDown(el, { ...at, clientX: 100, clientY: 100 }),
    move: (x: number, y: number) => fireEvent.pointerMove(window, { ...at, clientX: x, clientY: y }),
    up: (x: number, y: number) => {
      fireEvent.pointerUp(window, { ...at, clientX: x, clientY: y });
      fireEvent.click(el);
    },
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a press on a block that moves', () => {
  it("is a click with a mouse when let go before it moves past a click's wobble, however long it was held", () => {
    vi.useFakeTimers();
    const b = block();
    b.down();
    b.move(103, 104);
    b.move(105, 107);
    vi.advanceTimersByTime(HOLD_MS * 2);
    b.up(105, 107);
    expect(b.calls).toEqual(['tap', 'click']);
  });

  it("drags with a mouse as soon as it moves past a click's wobble, with no hold, from the press, and swallows the click after the drop", () => {
    const b = block();
    b.down();
    b.move(100, 100 + GRAB_PX - 1);
    expect(b.calls).toEqual([]);
    b.move(100, 100 + GRAB_PX);
    expect(b.calls).toEqual(['lift', `drag 0,${GRAB_PX}`]);
    b.move(100, 130);
    b.up(100, 130);
    // A mouse gives no tap from the device.
    expect(b.calls).toEqual(['lift', `drag 0,${GRAB_PX}`, 'drag 0,30', 'drop']);
  });

  it('lifts on its timer under a finger, and let go in place is held, with no click', () => {
    vi.useFakeTimers();
    const b = block('touch');
    b.down();
    vi.advanceTimersByTime(HOLD_MS);
    expect(b.calls).toEqual(['haptic', 'lift']);
    b.up(100, 100);
    expect(b.calls).toEqual(['haptic', 'lift', 'cancel', 'held']);
  });

  it('marks what is pressed until it lifts, so a press shows it is held, and lets go of the mark when the press ends sooner', () => {
    vi.useFakeTimers();
    const held = block('touch');
    held.down();
    expect(held.el).toHaveAttribute('data-pressing');
    vi.advanceTimersByTime(HOLD_MS);
    expect(held.el).not.toHaveAttribute('data-pressing');
    held.up(100, 100);

    const tapped = block();
    tapped.down();
    tapped.up(100, 100);
    expect(tapped.el).not.toHaveAttribute('data-pressing');

    const dragged = block();
    dragged.down();
    dragged.move(100, 100 + GRAB_PX);
    expect(dragged.el).not.toHaveAttribute('data-pressing');

    const swipe = block('touch');
    swipe.down();
    swipe.move(100, 112);
    expect(swipe.el).not.toHaveAttribute('data-pressing');
  });

  it('lets a finger that moves before the hold scroll, and lifts with a tap from the device after one', () => {
    vi.useFakeTimers();
    const swipe = block('touch');
    swipe.down();
    swipe.move(100, 112);
    vi.advanceTimersByTime(HOLD_MS);
    swipe.move(100, 160);
    expect(swipe.calls).toEqual([]);

    const held = block('touch');
    held.down();
    vi.advanceTimersByTime(HOLD_MS);
    held.move(100, 140);
    held.up(100, 140);
    expect(held.calls).toEqual(['haptic', 'lift', 'drag 0,40', 'drop']);
  });

  it('keeps the hold for a pen, which scrolls a tablet\'s page as a finger does', () => {
    vi.useFakeTimers();
    const swipe = block('pen');
    swipe.down();
    swipe.move(100, 100 + GRAB_PX);
    vi.advanceTimersByTime(HOLD_MS);
    swipe.move(100, 160);
    expect(swipe.calls).toEqual([]);
  });

  it('gives way to a second finger, which is a pinch, before or after the lift', () => {
    vi.useFakeTimers();
    const before = block('touch');
    before.down();
    fireEvent.pointerDown(window, { pointerId: 2, pointerType: 'touch', button: 0 });
    vi.advanceTimersByTime(HOLD_MS);
    before.move(100, 140);
    expect(before.calls).toEqual([]);

    const after = block('touch');
    after.down();
    vi.advanceTimersByTime(HOLD_MS);
    after.move(100, 140);
    fireEvent.pointerDown(window, { pointerId: 2, pointerType: 'touch', button: 0 });
    after.move(100, 180);
    expect(after.calls).toEqual(['haptic', 'lift', 'drag 0,40', 'cancel']);
  });

  it('lets go when the browser takes the press back', () => {
    const b = block('touch');
    b.hold();
    b.move(100, 140);
    fireEvent.pointerCancel(window, { pointerId: 1, pointerType: 'touch' });
    b.move(100, 180);
    expect(b.calls).toEqual(['haptic', 'lift', 'drag 0,40', 'cancel']);
    // Taken back before it moved, it was never let go, so it isn't held.
    const still = block('touch');
    still.hold();
    still.move(100, 102);
    fireEvent.pointerCancel(window, { pointerId: 1, pointerType: 'touch' });
    expect(still.calls).toEqual(['haptic', 'lift', 'cancel']);
  });
});

describe("the drag's KPIs", () => {
  const measured = (name: string) => performance.getEntriesByName(name, 'measure').length;
  const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
  const letGo = { timeStamp: 5 } as PointerEvent;
  // The drags above are measured too, once their frames are drawn.
  beforeEach(async () => {
    await painted();
    performance.clearMeasures();
  });

  it('measures each move that drags, and none before it lifts', async () => {
    const b = block();
    b.down();
    b.move(101, 100);
    await painted();
    expect(measured('drag.frame')).toBe(0);
    b.move(100 + GRAB_PX, 100);
    b.move(100 + GRAB_PX, 120);
    b.up(100 + GRAB_PX, 120);
    await painted();
    expect(b.calls.filter((c) => c.startsWith('drag'))).toHaveLength(2);
    expect(measured('drag.frame')).toBe(2);
  });

  it("measures a drop once it's saved, and hands back the save", async () => {
    expect(await timeDrop(letGo, async () => 'moved')).toBe('moved');
    await painted();
    expect(measured('drag.drop')).toBe(1);
  });

  it('measures no drop that was refused, nor one that stopped to ask', async () => {
    await timeDrop(letGo, async () => undefined);
    timeDrop(letGo, () => undefined);
    // As the question about two blocks at the same time does (BothAsk.tsx).
    await timeDrop(letGo, async () => {
      perf.cancel('drag.drop');
      return 'moved';
    });
    await painted();
    expect(measured('drag.drop')).toBe(0);
  });
});
