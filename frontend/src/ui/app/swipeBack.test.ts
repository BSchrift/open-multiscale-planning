import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heldPointers } from '../components/weekgrid/drop';
import { BACK_EDGE_PX, goesBack, swipeBack } from './swipeBack';

const WIDTH = 400;

describe('whether a page let go goes back', () => {
  it('goes back let go past halfway, and stays short of it', () => {
    expect(goesBack(210, 0, WIDTH)).toBe(true);
    expect(goesBack(190, 0, WIDTH)).toBe(false);
  });

  it('goes back let go with speed, however short of halfway, but not from a twitch', () => {
    expect(goesBack(40, 0.35, WIDTH)).toBe(true);
    // Slower than a flick, its momentum still counts: 0.2 px per ms carries it about 100px.
    expect(goesBack(120, 0.2, WIDTH)).toBe(true);
    expect(goesBack(80, 0.2, WIDTH)).toBe(false);
    expect(goesBack(10, 1, WIDTH)).toBe(false);
  });

  it('stays when pushed back with speed, however far it had gone', () => {
    expect(goesBack(300, -0.35, WIDTH)).toBe(false);
    expect(goesBack(210, -0.1, WIDTH)).toBe(false);
  });
});

describe('the swipe', () => {
  let area: HTMLElement;
  let page: HTMLElement;
  let stop: () => void;
  const to = vi.fn();
  const end = vi.fn();
  const done = vi.fn();
  const asks = vi.fn(() => false);
  const peek = vi.fn();

  /** A finger's event `t` ms after it went down. */
  const send = (type: string, x: number, y: number, t: number, target: EventTarget = window, more: PointerEventInit = {}) => {
    const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, ...more });
    Object.defineProperty(e, 'timeStamp', { value: t });
    target.dispatchEvent(e);
  };
  /** Down at `from`, then right to `x`, `ms` apart. */
  const drag = (from: number, x: number, ms: number, target: Element = page) => {
    send('pointerdown', from, 300, 0, target);
    for (let i = 1; i <= 10; i++) send('pointermove', from + ((x - from) * i) / 10, 300, (ms * i) / 10);
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] });
    area = document.body.appendChild(document.createElement('main'));
    Object.defineProperty(area, 'clientWidth', { value: WIDTH });
    page = area.appendChild(document.createElement('div'));
    peek.mockReturnValue({ to, end });
    stop = swipeBack(area, { page: () => (page.isConnected ? page : null), peek, asks, done });
  });
  afterEach(() => {
    stop();
    document.body.replaceChildren();
    heldPointers.clear();
    vi.useRealTimers();
    vi.clearAllMocks();
    asks.mockReturnValue(false);
  });

  it('follows the finger, and once let go past halfway carries on out and goes back', () => {
    drag(10, 260, 1000);
    // From where it turned sideways, so nothing jumps: that was 35px along.
    expect(to).toHaveBeenLastCalledWith((260 - 35) / WIDTH);
    send('pointerup', 260, 300, 1200);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledExactlyOnceWith(true);
    const parts = to.mock.calls.map(([part]) => part as number);
    expect(parts).toEqual([...parts].sort((a, b) => a - b));
    expect(parts.at(-1)).toBeGreaterThan(0.9);
    // The pages are let go only once the change is drawn.
    expect(done.mock.invocationCallOrder[0]!).toBeLessThan(end.mock.invocationCallOrder[0]!);
  });

  it('springs back let go early, never past where it was', () => {
    drag(10, 120, 1000);
    send('pointerup', 120, 300, 1200);
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledExactlyOnceWith(false);
    expect(Math.min(...to.mock.calls.map(([part]) => part as number))).toBeGreaterThanOrEqual(0);
  });

  it('springs back when the finger is taken away, as by a call, or a second one comes down', () => {
    drag(10, 300, 1000);
    send('pointercancel', 300, 300, 1100);
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledExactlyOnceWith(false);

    done.mockClear();
    drag(10, 300, 1000);
    send('pointerdown', 200, 500, 1100, page, { pointerId: 8, isPrimary: false });
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('asks before it leaves changes not saved, and the page stays', () => {
    asks.mockReturnValue(true);
    drag(10, 300, 300);
    expect(asks).not.toHaveBeenCalled();
    send('pointerup', 300, 300, 310);
    expect(asks).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('goes back as the finger lifts when nothing moves, as with reduced motion', () => {
    peek.mockReturnValue(null);
    drag(10, 300, 1000);
    expect(done).not.toHaveBeenCalled();
    send('pointerup', 300, 300, 1200);
    expect(done).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('is only for a finger from the left edge that goes right first', () => {
    drag(BACK_EDGE_PX + 1, 300, 300);
    send('pointerup', 300, 300, 310);
    // Down the page, then right.
    send('pointerdown', 10, 300, 0, page);
    send('pointermove', 12, 330, 30);
    send('pointermove', 300, 330, 200);
    send('pointerup', 300, 330, 210);
    // A mouse.
    send('pointerdown', 10, 300, 0, page, { pointerType: 'mouse' });
    send('pointermove', 300, 300, 200, window, { pointerType: 'mouse' });
    // Held first, as to select a word or lift a block.
    send('pointerdown', 10, 300, 0, page);
    vi.advanceTimersByTime(500);
    send('pointermove', 300, 300, 600);
    send('pointerup', 300, 300, 610);
    vi.advanceTimersByTime(1000);
    expect(peek).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });

  it('leaves a slider, a row scrolled along, the field being typed in and what drags by hand their own drags', () => {
    const add = (html: string) => {
      page.innerHTML = html;
      return page.firstElementChild as HTMLElement;
    };
    const slid = add('<div><input type="range"></div>').firstElementChild!;
    drag(10, 300, 300, slid);
    send('pointerup', 300, 300, 310);
    const row = add('<div><button>A tag</button></div>');
    row.scrollLeft = 40;
    drag(10, 300, 300, row.firstElementChild!);
    send('pointerup', 300, 300, 310);
    const field = add('<input>');
    field.focus();
    drag(10, 300, 300, field);
    send('pointerup', 300, 300, 310);
    drag(10, 300, 300, add('<i style="touch-action: none"></i>'));
    send('pointerup', 300, 300, 310);
    expect(peek).not.toHaveBeenCalled();

    // Back at its start, a row has nowhere to go that way.
    drag(10, 300, 300, add('<div></div>'));
    expect(peek).toHaveBeenCalledOnce();
  });

  it('takes the finger from what else was following it, and its letting go is no tap', () => {
    const [cancelled, moved, clicked] = [vi.fn(), vi.fn(), vi.fn()];
    page.addEventListener('pointerdown', () => {
      window.addEventListener('pointercancel', cancelled, { once: true });
      window.addEventListener('pointermove', moved);
    });
    page.addEventListener('click', clicked);
    drag(10, 300, 300);
    expect(cancelled).toHaveBeenCalledOnce();
    window.removeEventListener('pointermove', moved);
    send('pointerup', 300, 300, 310);
    page.click();
    expect(clicked).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    page.click();
    expect(clicked).toHaveBeenCalledOnce();
  });

  it('is off once the page has gone, as one deleted on another device does', () => {
    drag(10, 300, 1000);
    page.remove();
    send('pointerup', 300, 300, 1200);
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('lets a press while it settles have the page as it will be', () => {
    drag(10, 300, 1000);
    send('pointerup', 300, 300, 1200);
    expect(done).not.toHaveBeenCalled();
    send('pointerdown', 200, 300, 1210, page);
    expect(done).toHaveBeenCalledExactlyOnceWith(true);
  });
});
