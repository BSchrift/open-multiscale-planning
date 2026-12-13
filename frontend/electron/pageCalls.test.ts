import { describe, expect, it, vi } from 'vitest';
import { pageCalls } from './pageCalls';

describe('pageCalls', () => {
  it("lets a page's calls through, and rolls back only once, as the first page starts", () => {
    const rollback = vi.fn();
    const from = pageCalls(rollback);
    from('first');
    from('first');
    expect(rollback).toHaveBeenCalledTimes(1);
  });

  it("rolls back what a replaced page left open at the next page's first call, and refuses the replaced page from then on", () => {
    const rollback = vi.fn();
    const from = pageCalls(rollback);
    from('old');
    rollback.mockClear();
    from('new');
    expect(rollback).toHaveBeenCalledTimes(1);
    // Still running as it goes, the old page would otherwise begin a transaction that nothing ends.
    expect(() => from('old')).toThrow('replaced');
    from('new');
    expect(rollback).toHaveBeenCalledTimes(1);
  });

  it('refuses a call that names no page', () => {
    const from = pageCalls(() => {});
    expect(() => from(undefined)).toThrow();
    expect(() => from(42)).toThrow();
  });
});
