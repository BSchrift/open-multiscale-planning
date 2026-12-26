import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardInset } from './keyboard';

/** Stands in for window.visualViewport, which shrinks when the keyboard opens. */
function fakeViewport(height: number) {
  const listeners = new Set<() => void>();
  const vv = {
    height,
    offsetTop: 0,
    addEventListener: (_: string, l: () => void) => void listeners.add(l),
    removeEventListener: (_: string, l: () => void) => void listeners.delete(l),
    change(next: { height: number; offsetTop?: number }) {
      vv.height = next.height;
      vv.offsetTop = next.offsetTop ?? 0;
      listeners.forEach((l) => l());
    },
  };
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  return vv;
}

describe('the keyboard inset', () => {
  // A browser that knows 100dvh, as every one the app runs in now does.
  beforeEach(() => vi.stubGlobal('CSS', { supports: (_: string, value: string) => value === '100dvh' }));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, 'visualViewport');
    document.documentElement.style.removeProperty('--keyboard');
    document.documentElement.style.removeProperty('--viewport');
    document.documentElement.style.removeProperty('--keyboard-coming');
  });
  const inset = () => document.documentElement.style.getPropertyValue('--keyboard');
  const room = () => document.documentElement.style.getPropertyValue('--viewport');
  /** What the page below the visible part's foot comes to, as CSS works it out from the page's full height. */
  const below = (foot: number) => `max(0px, calc(100dvh - ${foot}px))`;

  it('says how much of the page the keyboard covers, and nothing once it closes', () => {
    const vv = fakeViewport(window.innerHeight);
    const hook = renderHook(() => useKeyboardInset());
    expect(inset()).toBe(below(window.innerHeight));
    act(() => vv.change({ height: window.innerHeight - 336 }));
    expect(inset()).toBe(below(window.innerHeight - 336));
    // The page scrolled up under the keyboard, so less of the bottom is covered.
    act(() => vv.change({ height: window.innerHeight - 336, offsetTop: 100 }));
    expect(inset()).toBe(below(window.innerHeight - 236));
    act(() => vv.change({ height: window.innerHeight }));
    expect(inset()).toBe(below(window.innerHeight));
    hook.unmount();
    expect(inset()).toBe('');
  });

  it('says how tall the page is above the keyboard, which sheets size themselves by', () => {
    const vv = fakeViewport(window.innerHeight);
    const hook = renderHook(() => useKeyboardInset());
    expect(room()).toBe(`${window.innerHeight}px`);
    act(() => vv.change({ height: window.innerHeight - 336, offsetTop: 100 }));
    expect(room()).toBe(`${window.innerHeight - 336}px`);
    hook.unmount();
    expect(room()).toBe('');
  });

  it("goes by the iPhone app's word where the browser leaves out the keyboard's own bar, until it closes", () => {
    const vv = fakeViewport(852);
    const hook = renderHook(() => useKeyboardInset());
    const app = (shown: number | null) => act(() => void window.dispatchEvent(new CustomEvent('multiscale-keyboard', { detail: shown })));
    // The keyboard is 328pt, and its bar 58pt more.
    act(() => vv.change({ height: 524 }));
    app(466);
    expect(inset()).toBe(below(466));
    expect(room()).toBe('466px');
    // Where the browser counts more, as it does with its own gap over the bar, that stands.
    act(() => vv.change({ height: 457 }));
    expect(inset()).toBe(below(457));
    app(null);
    act(() => vv.change({ height: 852 }));
    expect(inset()).toBe(below(852));
    hook.unmount();
    app(466);
    expect(inset()).toBe('');
  });

  it('counts the page panned up under the keyboard once, though iOS shrinks innerHeight by that pan too', () => {
    // As an iPhone 16 at the largest text reported it: the 380pt keyboard up, the page panned 106pt to the field.
    const vv = fakeViewport(852);
    const innerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')!;
    Object.defineProperty(window, 'innerHeight', { value: 852 - 106, configurable: true });
    try {
      renderHook(() => useKeyboardInset());
      act(() => vv.change({ height: 852 - 380, offsetTop: 106 }));
      // The page's full height less where the visible part ends: 852 - (472 + 106) = 274pt.
      expect(inset()).toBe(below(578));
    } finally {
      Object.defineProperty(window, 'innerHeight', innerHeight);
    }
  });

  it('measures from 100vh where 100dvh is unknown, as on iOS before 15.4', () => {
    vi.stubGlobal('CSS', { supports: () => false });
    const vv = fakeViewport(852);
    renderHook(() => useKeyboardInset());
    act(() => vv.change({ height: 852 - 380, offsetTop: 106 }));
    expect(inset()).toBe('max(0px, calc(100vh - 578px))');
  });

  describe('before it comes up', () => {
    // The page's own height, which a keyboard leaves as it is.
    beforeEach(() => Object.defineProperty(document.documentElement, 'clientHeight', { value: 852, configurable: true }));
    afterEach(() => {
      vi.useRealTimers();
      document.body.replaceChildren();
      Reflect.deleteProperty(document.documentElement, 'clientHeight');
    });
    const coming = () => document.documentElement.style.getPropertyValue('--keyboard-coming');
    const field = (html = '<div class="srdock"><input></div>') => {
      document.body.innerHTML = html;
      return document.querySelector('input')!;
    };

    it('says what the last keyboard covered, the page panned under it or not, and nothing more while it is up', () => {
      const vv = fakeViewport(852);
      const hook = renderHook(() => useKeyboardInset());
      // Not known yet: the guess in shell.css stands.
      expect(coming()).toBe('');
      const input = field();
      act(() => input.focus());
      expect(coming()).toBe('');
      act(() => vv.change({ height: 852 - 380, offsetTop: 106 }));
      expect(coming()).toBe('0px');
      act(() => input.blur());
      expect(coming()).toBe(below(852 - 380));
      // Closing, it isn't measured part way down.
      act(() => vv.change({ height: 852 - 150 }));
      act(() => vv.change({ height: 852 }));
      expect(coming()).toBe(below(852 - 380));
      act(() => input.focus());
      expect(coming()).toBe(below(852 - 380));
      hook.unmount();
      expect(coming()).toBe('');
    });

    it("comes to nothing where none comes up for Search's field, as with keys of its own, until one does", () => {
      vi.useFakeTimers();
      const vv = fakeViewport(852);
      renderHook(() => useKeyboardInset());
      const input = field();
      act(() => input.focus());
      act(() => void vi.advanceTimersByTime(1000));
      expect(coming()).toBe('0px');
      act(() => input.blur());
      expect(coming()).toBe(below(852));
      act(() => input.focus());
      act(() => vv.change({ height: 852 - 380 }));
      act(() => input.blur());
      expect(coming()).toBe(below(852 - 380));
    });

    it('takes nothing from a field that opens something else, such as a date', () => {
      vi.useFakeTimers();
      fakeViewport(852);
      renderHook(() => useKeyboardInset());
      const input = field('<input type="date">');
      act(() => input.focus());
      act(() => void vi.advanceTimersByTime(1000));
      expect(coming()).toBe('');
    });
  });

  it('does nothing where there is no visual viewport', () => {
    renderHook(() => useKeyboardInset());
    expect(inset()).toBe('');
  });
});
