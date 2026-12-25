// Property tests for the Mac app's reminder timers: whatever list the page sends, with ids repeated and times that
// don't parse, each reminder shows once at its time, or never, and no timer outlives the schedule.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reminder } from '../src/core/types';
import { createReminderTimers } from './reminder-timers';
import { anyText, fc, fuzz } from '../src/test/fuzz';

const NOW = Date.parse('2026-11-02T09:00:00Z');
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const LATE = 5 * MINUTE;

const reminder = (id: string, at: unknown): Reminder => ({ id, kind: 'block_start', block_id: `block-${id}`, at: at as string, title: `Reminder ${id}`, actions: [] });
const at = fc.oneof(
  fc.integer({ min: -10 * MINUTE, max: 60 * DAY }).map((offset) => new Date(NOW + offset).toISOString()),
  anyText({ maxLength: 12 }),
  fc.constantFrom('', 'Invalid Date', '2026-13-01T00:00:00Z'),
  fc.constant(undefined),
  fc.integer(),
);
const reminders = fc.array(fc.tuple(fc.constantFrom('a', 'b', 'c', 'd'), at).map(([id, when]) => reminder(id, when)), { maxLength: 8 });

/** How long run() lets the timers run. */
const RUN = 63 * DAY;

/** The last reminder for each id, and when it should show in a run: at its time, or at once if up to five minutes late. */
function expected(list: Reminder[]): Map<string, number | null> {
  const last = new Map(list.map((r) => [r.id, r]));
  return new Map([...last].map(([id, r]) => {
    const time = Date.parse(r.at);
    return [id, Number.isFinite(time) && time >= NOW - LATE && time <= NOW + RUN ? Math.max(time, NOW) : null];
  }));
}

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

/** Runs a schedule for 63 days, in steps, so timers past setTimeout's longest delay arm again on the way. */
function run(list: Reminder[], throwsFor: string[] = []) {
  vi.setSystemTime(NOW);
  vi.clearAllTimers();
  const shown: { id: string; at: number }[] = [];
  const timers = createReminderTimers((r) => {
    shown.push({ id: r.id, at: Date.now() });
    if (throwsFor.includes(r.id)) throw new Error('could not show');
    return { close: () => undefined };
  });
  timers.replaceAll(list);
  const scheduled = timers.scheduled();
  const timerCount = vi.getTimerCount();
  for (let i = 0; i < 7; i++) vi.advanceTimersByTime(RUN / 7);
  timers.cancel(['zz', ...list.map((r) => r.id)]);
  return { shown, scheduled, timerCount };
}

describe('reminder timers', () => {
  it('show the last reminder for each id once, at its time, and nothing that is unreadable or late', () => {
    fuzz(reminders, (list) => {
      const want = [...expected(list)].filter(([, time]) => time !== null).map(([id, time]) => ({ id, at: time! }));
      const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
      expect(run(list).shown.sort(byId)).toEqual(want.sort(byId));
    }, { examples: [[[reminder('a', '32')]]] });
  });

  it('keep one timer for each scheduled reminder, the last for its id', () => {
    fuzz(reminders, (list) => {
      const { scheduled, timerCount } = run(list);
      expect(timerCount).toBe(scheduled.length);
      const last = new Map(list.map((r) => [r.id, r]));
      for (const r of scheduled) expect(r).toBe(last.get(r.id));
    });
  });

  it('take unknown ids and lists that are not lists without throwing, keeping what was scheduled', () => {
    fuzz(reminders, fc.oneof(fc.anything(), fc.array(fc.oneof(fc.constant(null), fc.anything()), { maxLength: 3 })), fc.array(fc.string(), { maxLength: 3 }), (list, junk, ids) => {
      vi.setSystemTime(NOW);
      vi.clearAllTimers();
      const timers = createReminderTimers(() => ({ close: () => undefined }));
      timers.replaceAll(list);
      const before = timers.scheduled();
      expect(() => timers.cancel([])).not.toThrow();
      expect(() => timers.cancel(ids.map((id) => `unknown-${id}`))).not.toThrow();
      expect(timers.scheduled()).toEqual(before);
      expect(() => timers.replaceAll(junk as Reminder[])).not.toThrow();
      if (!Array.isArray(junk)) expect(timers.scheduled()).toEqual(before);
    });
  });

  it('show every other reminder when showing one throws', () => {
    fuzz(reminders, fc.subarray(['a', 'b', 'c', 'd']), (list, failing) => {
      const want = [...expected(list)].filter(([, time]) => time !== null).map(([id]) => id).sort();
      expect(run(list, failing).shown.map((s) => s.id).sort()).toEqual(want);
    });
  });

  it('never show a time that does not parse, show a repeated id once, and keep no timer for a dropped one', () => {
    expect(run([reminder('a', 'nope')])).toMatchObject({ shown: [], timerCount: 0 });
    expect(run([reminder('a', new Date(NOW + MINUTE).toISOString()), reminder('a', new Date(NOW + 2 * MINUTE).toISOString())]).shown).toEqual([{ id: 'a', at: NOW + 2 * MINUTE }]);
    for (const later of ['nope', new Date(NOW - 10 * MINUTE).toISOString()]) {
      expect(run([reminder('a', new Date(NOW + MINUTE).toISOString()), reminder('a', later)])).toMatchObject({ shown: [], timerCount: 0 });
    }
    expect(run([reminder('a', new Date(NOW + 30 * DAY).toISOString())]).shown).toEqual([{ id: 'a', at: NOW + 30 * DAY }]);
  });
});
