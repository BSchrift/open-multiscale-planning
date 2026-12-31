import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLORS_KEY, setColors, useColors } from './colors';

const root = document.documentElement;

afterEach(() => setColors('brown'));

describe('Colors', () => {
  it('marks the root for Orange and Blue, keeps the choice on this device, and clears both for Brown', () => {
    const { result } = renderHook(() => useColors());
    expect(result.current).toBe('brown');
    for (const colors of ['orange', 'blue'] as const) {
      act(() => setColors(colors));
      expect(root.dataset.colors).toBe(colors);
      expect(localStorage.getItem(COLORS_KEY)).toBe(colors);
      expect(result.current).toBe(colors);
    }
    act(() => setColors('brown'));
    expect(root.dataset.colors).toBeUndefined();
    expect(localStorage.getItem(COLORS_KEY)).toBeNull();
    expect(result.current).toBe('brown');
  });

  it("keeps the colours chosen for this session where storage won't take them", () => {
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const { result } = renderHook(() => useColors());
    act(() => setColors('blue'));
    expect(localStorage.getItem(COLORS_KEY)).toBeNull();
    expect(result.current).toBe('blue');
    full.mockRestore();
  });

  // Before the first paint, so chosen colours never flash the default first.
  it('is applied before the first paint from the same key, and only for a set there is', () => {
    const script = readFileSync(join(import.meta.dirname, '../../../public/appearance.js'), 'utf8');
    for (const [stored, marked] of [['orange', 'orange'], ['blue', 'blue'], ['brown', undefined], ['green', undefined]] as const) {
      delete root.dataset.colors;
      localStorage.setItem(COLORS_KEY, stored);
      new Function(script)();
      expect(root.dataset.colors, stored).toBe(marked);
    }
  });
});
