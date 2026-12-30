import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { setTextSize, TEXT_SCALE, TEXT_SIZE_KEY, useTextSize } from './textSize';

describe("desktop's Text size", () => {
  it('marks the root for Large and Larger, keeps the choice on this device, and clears both for Default', () => {
    setTextSize('larger');
    expect(document.documentElement.dataset.textsize).toBe('larger');
    expect(localStorage.getItem(TEXT_SIZE_KEY)).toBe('larger');
    setTextSize('default');
    expect(document.documentElement.dataset.textsize).toBeUndefined();
    expect(localStorage.getItem(TEXT_SIZE_KEY)).toBeNull();
  });

  it('has one number for how much larger words are, in the styles and in code', () => {
    const css = readFileSync(join(import.meta.dirname, '../styles/tokens.css'), 'utf8');
    for (const size of ['large', 'larger'] as const) {
      const [, text] = css.match(new RegExp(`data-textsize='${size}'\\] \\{\\s*--text: calc\\((\\d+) / 15\\)`))!;
      expect(Number(text) / 15).toBe(TEXT_SCALE[size]);
    }
  });

  it("keeps the size chosen for this session where storage won't take it", () => {
    setTextSize('large');
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const { result } = renderHook(() => useTextSize());
    act(() => setTextSize('larger'));
    expect(localStorage.getItem(TEXT_SIZE_KEY)).toBe('large');
    expect(result.current).toBe('larger');
    full.mockRestore();
    act(() => setTextSize('default'));
    expect(result.current).toBe('default');
  });

  // Before the first paint, so a chosen size never flashes the default first.
  it('is applied before the first paint from the same key', () => {
    const script = readFileSync(join(import.meta.dirname, '../../../public/appearance.js'), 'utf8');
    expect(script).toContain(`localStorage.getItem('${TEXT_SIZE_KEY}')`);
    expect(script).toMatch(/size === 'large' \|\| size === 'larger'\) document\.documentElement\.dataset\.textsize = size/);
  });
});
