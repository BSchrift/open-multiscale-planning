import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLook } from './TaskSearch';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Types into a field with a finder, a letter each time it's called, and says what was last looked for. */
function field() {
  const finder = { start: vi.fn(), find: () => [], pick: async () => true };
  const hook = renderHook((p: { typed: string; busy: boolean }) => useLook(finder, p.typed, p.busy), { initialProps: { typed: '', busy: false } });
  const after = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  return { finder, after, type: (typed: string, busy = false) => hook.rerender({ typed, busy }), sought: () => hook.result.current.typed, now: () => act(() => hook.result.current.now()) };
}

// On five years of tasks, reading, putting together and drawing what matched took a slowed-down phone longer than the gap
// between two quick keys, or landed in the save (capture.key and capture.save in e2e/perf/web.spec.ts).
describe('looking for what matches in Capture', () => {
  it('waits for a pause in the typing, and reads the tasks only then', () => {
    const f = field();
    for (const typed of ['b', 'bo', 'boo']) {
      f.after(40);
      f.type(typed);
      expect(f.sought()).toBe('');
    }
    expect(f.finder.start).not.toHaveBeenCalled();
    f.after(100);
    expect(f.finder.start).toHaveBeenCalled();
    expect(f.sought()).toBe('boo');
  });

  it('looks for each letter as a person types', () => {
    const f = field();
    for (const typed of ['b', 'bo', 'boo']) {
      f.type(typed);
      f.after(100);
      expect(f.sought()).toBe(typed);
    }
  });

  it("doesn't look while what's typed is saved", () => {
    const f = field();
    f.type('boo');
    f.type('boo', true);
    f.after(500);
    expect(f.sought()).toBe('');
    f.type('boo');
    f.after(100);
    expect(f.sought()).toBe('boo');
  });

  it('looks at once when asked, as an arrow on the heels of a letter does', () => {
    const f = field();
    f.type('boo');
    f.now();
    expect(f.sought()).toBe('boo');
  });
});
