import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LATER_KEY, useLater } from './laterSetting';

afterEach(() => localStorage.clear());

describe('the Later setting', () => {
  it('is off until this device turns it on', () => {
    expect(renderHook(() => useLater()).result.current).toBe(false);
    localStorage.setItem(LATER_KEY, 'true');
    expect(renderHook(() => useLater()).result.current).toBe(true);
  });
});
