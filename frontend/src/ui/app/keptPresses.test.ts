// WebKit's own order of events, as an iPhone on iOS 26.5 and 27.2 gave it: a tap is touchend, mousemove, mousedown, click,
// and one it drops is touchend, mousemove, mousemove. NativeUITests has the real thing.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { keepPresses } from './keptPresses';

let stop: () => void;
let button: HTMLButtonElement;
let listen: MockInstance<typeof window.addEventListener>;
const pressed = vi.fn();
const send = (type: string, on: Element = button, more: PointerEventInit = {}) =>
  on.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, isPrimary: true, pointerType: 'touch', clientX: 40, clientY: 50, ...more }));
/** A tap up to the mousemove WebKit sends once it has taken it as one. */
const tap = (on: Element = button) => ['pointerdown', 'pointerup', 'mousemove'].forEach((type) => send(type, on));
const frame = () => vi.advanceTimersByTime(20);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<button>Cancel</button><button>Save</button><input>';
  button = document.querySelector('button')!;
  button.onclick = pressed;
  pressed.mockClear();
  listen = vi.spyOn(window, 'addEventListener');
  stop = keepPresses();
});
afterEach(() => {
  stop();
  listen.mockRestore();
  vi.useRealTimers();
});

it('makes the click of a tap WebKit drops, once, where the finger was', () => {
  tap();
  send('mousemove');
  frame();
  frame();
  expect(pressed).toHaveBeenCalledOnce();
  expect(pressed.mock.calls[0]![0]).toMatchObject({ detail: 1, clientX: 40, clientY: 50 });
});

it('leaves a tap that gets its own click alone', () => {
  tap();
  send('mousedown');
  send('click');
  frame();
  expect(pressed).toHaveBeenCalledOnce();
});

it('makes none for a press WebKit never took as a tap, as one that stops a scroll or is held', () => {
  send('pointerdown');
  send('pointerup');
  frame();
  expect(pressed).not.toHaveBeenCalled();
  // Nor as a mouse passes over it later.
  vi.advanceTimersByTime(2000);
  send('mousemove');
  frame();
  expect(pressed).not.toHaveBeenCalled();
});

it('makes none for a touch taken over by a scroll, a mouse, or a tap that ends on something else', () => {
  send('pointerdown');
  send('pointercancel');
  send('mousemove');
  frame();
  send('pointerdown', button, { pointerType: 'mouse' });
  send('pointerup', button, { pointerType: 'mouse' });
  send('mousemove');
  frame();
  send('pointerdown');
  send('pointerup');
  send('mousemove', document.querySelectorAll('button')[1]!);
  frame();
  expect(pressed).not.toHaveBeenCalled();
});

it('makes none for a control gone by then', () => {
  tap();
  button.remove();
  frame();
  expect(pressed).not.toHaveBeenCalled();
});

it("stops WebKit's own click if it comes after all, so a press never counts twice, but not the next tap's", () => {
  // jsdom lets no event say it's the browser's own, so the listener is handed one that does.
  const own = () => {
    const click = { type: 'click', isTrusted: true, stopImmediatePropagation: vi.fn(), preventDefault: vi.fn() };
    (listen.mock.calls.find(([type]) => type === 'click')![1] as (event: unknown) => void)(click);
    return click.stopImmediatePropagation.mock.calls.length > 0 && click.preventDefault.mock.calls.length > 0;
  };
  tap();
  frame();
  expect(pressed).toHaveBeenCalledOnce();
  expect(own()).toBe(true);
  tap();
  send('mousedown');
  expect(own()).toBe(false);
});

it('puts the cursor in a field', () => {
  const field = document.querySelector('input')!;
  tap(field);
  frame();
  expect(document.activeElement).toBe(field);
});
