import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
  const innerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')!;
  afterEach(() => {
    Reflect.deleteProperty(window, 'visualViewport');
    Object.defineProperty(window, 'innerHeight', innerHeight);
    Reflect.deleteProperty(document.documentElement, 'clientHeight');
    document.documentElement.style.removeProperty('--keyboard');
    document.documentElement.style.removeProperty('--viewport');
  });
  const inset = () => document.documentElement.style.getPropertyValue('--keyboard');
  const room = () => document.documentElement.style.getPropertyValue('--viewport');

  it('says how much of the page the keyboard covers, and nothing once it closes', () => {
    const vv = fakeViewport(window.innerHeight);
    const hook = renderHook(() => useKeyboardInset());
    expect(inset()).toBe('0px');
    act(() => vv.change({ height: window.innerHeight - 336 }));
    expect(inset()).toBe('336px');
    // The page scrolled up under the keyboard, so less of the bottom is covered.
    act(() => vv.change({ height: window.innerHeight - 336, offsetTop: 100 }));
    expect(inset()).toBe('236px');
    act(() => vv.change({ height: window.innerHeight }));
    expect(inset()).toBe('0px');
    hook.unmount();
    expect(inset()).toBe('');
  });

  it("in the iPhone app, where the window's height shrinks by what the page scrolled, measures from the page's", () => {
    // As an iPhone 16's web view reads with the keyboard and its bar up, 380pt in all, and the page scrolled 175pt to
    // the focused field: the window's height says 677, though fixed elements still sit in the page's 852.
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 852, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 852, configurable: true });
    const vv = fakeViewport(852);
    renderHook(() => useKeyboardInset());
    Object.defineProperty(window, 'innerHeight', { value: 677, configurable: true });
    act(() => vv.change({ height: 472, offsetTop: 175 }));
    expect(inset()).toBe('205px');
    // Scrolled all the way, the window says 472 and the sheet needs no lift.
    Object.defineProperty(window, 'innerHeight', { value: 472, configurable: true });
    act(() => vv.change({ height: 472, offsetTop: 380 }));
    expect(inset()).toBe('0px');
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

  it('does nothing where there is no visual viewport', () => {
    renderHook(() => useKeyboardInset());
    expect(inset()).toBe('');
  });
});
