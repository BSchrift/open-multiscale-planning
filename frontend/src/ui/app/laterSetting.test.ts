import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LATER_KEY, useLater } from './laterSetting';

afterEach(() => localStorage.clear());

describe('the Later setting', () => {
  it('is on unless this device turned it off', () => {
    expect(renderHook(() => useLater()).result.current).toBe(true);
    localStorage.setItem(LATER_KEY, 'false');
    expect(renderHook(() => useLater()).result.current).toBe(false);
  });
});
