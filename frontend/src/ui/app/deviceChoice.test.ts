import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setAppearance, useAppearance } from './appearance';
import { setColors, useColors } from './colors';
import { setTextSize, useTextSize } from './textSize';

const root = document.documentElement;
/** What another tab's change brings here: storage as that tab left it, then the event. */
const elsewhere = (key: string | null, value: string | null) =>
  act(() => {
    if (key === null) localStorage.clear();
    else if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
  });

afterEach(() =>
  act(() => {
    setAppearance('system');
    setColors('brown');
    setTextSize('default');
  }),
);

describe('a choice made in another tab', () => {
  it.each([
    ['Light or Dark', 'multiscale.appearance', 'theme', 'dark', 'system', useAppearance],
    ['Colors', 'multiscale.colors', 'colors', 'blue', 'brown', useColors],
    ['Text size', 'multiscale.textsize', 'textsize', 'larger', 'default', useTextSize],
  ] as const)('%s shows here at once, and so does going back', (_, key, mark, value, usual, use) => {
    const { result } = renderHook<string, void>(() => use());
    elsewhere(key, value);
    expect(result.current).toBe(value);
    expect(root.dataset[mark]).toBe(value);
    elsewhere(key, null);
    expect(result.current).toBe(usual);
    expect(root.dataset[mark]).toBeUndefined();
  });

  it('goes back to the usual when the other tab clears everything', () => {
    const { result } = renderHook(() => [useAppearance(), useColors(), useTextSize()]);
    act(() => {
      setAppearance('dark');
      setColors('orange');
      setTextSize('large');
    });
    elsewhere(null, null);
    expect(result.current).toEqual(['system', 'brown', 'default']);
    expect({ ...root.dataset }).toEqual({});
  });
});
