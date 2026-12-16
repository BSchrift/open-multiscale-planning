import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reminder } from '../src/core/types';
import { createReminderTimers } from './reminder-timers';

const NOW = Date.parse('2026-11-02T09:00:00Z');
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

const reminder = (id: string, offsetMs: number): Reminder => ({
  id,
  kind: 'block_start',
  block_id: `block-${id}`,
  at: new Date(NOW + offsetMs).toISOString(),
  title: `Reminder ${id}`,
  actions: [],
});

describe('reminder timers', () => {
  let shown: string[];
  let closed: string[];
  const setup = () =>
    createReminderTimers((r) => {
      shown.push(r.id);
      return { close: () => void closed.push(r.id) };
    });

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    shown = [];
    closed = [];
  });
  afterEach(() => void vi.useRealTimers());

  it('fires each reminder at its time, once', () => {
    const timers = setup();
    timers.replaceAll([reminder('a', 5 * MINUTE), reminder('b', 10 * MINUTE)]);
    vi.advanceTimersByTime(5 * MINUTE - 1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual(['a']);
    expect(timers.scheduled().map((r) => r.id)).toEqual(['b']);
    vi.advanceTimersByTime(DAY);
    expect(shown).toEqual(['a', 'b']);
  });

  it('fires every reminder it is given, with no cap like the iPhone’s 64', () => {
    const timers = setup();
    timers.replaceAll(Array.from({ length: 100 }, (_, i) => reminder(`r${i}`, (i + 1) * MINUTE)));
    vi.advanceTimersByTime(DAY);
    expect(shown).toHaveLength(100);
  });

  it('replaceAll drops what is no longer in the list', () => {
    const timers = setup();
    timers.replaceAll([reminder('a', MINUTE), reminder('b', MINUTE)]);
    timers.replaceAll([reminder('b', 2 * MINUTE)]);
    vi.advanceTimersByTime(DAY);
    expect(shown).toEqual(['b']);
  });

  it('cancel removes pending reminders and closes one already showing', () => {
    const timers = setup();
    timers.replaceAll([reminder('a', MINUTE), reminder('b', 2 * MINUTE), reminder('c', 3 * MINUTE)]);
    vi.advanceTimersByTime(MINUTE);
    timers.cancel(['a', 'b']);
    expect(closed).toEqual(['a']);
    expect(timers.scheduled().map((r) => r.id)).toEqual(['c']);
    vi.advanceTimersByTime(DAY);
    expect(shown).toEqual(['a', 'c']);
  });

  it('removeAll stops every pending reminder and closes every one showing', () => {
    const timers = setup();
    timers.replaceAll([reminder('a', MINUTE), reminder('b', 2 * MINUTE), reminder('c', 3 * MINUTE)]);
    vi.advanceTimersByTime(2 * MINUTE);
    timers.removeAll();
    expect(closed).toEqual(['a', 'b']);
    expect(timers.scheduled()).toEqual([]);
    vi.advanceTimersByTime(DAY);
    expect(shown).toEqual(['a', 'b']);
  });

  it('closes one still showing a day after its time, which a reloaded page no longer knows to close', () => {
    const timers = setup();
    timers.replaceAll([reminder('a', MINUTE)]);
    vi.advanceTimersByTime(DAY);
    timers.replaceAll([]);
    expect(closed).toEqual([]);
    vi.advanceTimersByTime(MINUTE);
    timers.replaceAll([]);
    expect(closed).toEqual(['a']);
    // And forgets it, so it's closed once.
    timers.cancel(['a']);
    expect(closed).toEqual(['a']);
  });

  it('a reminder shown again closes its earlier notification, which nothing could close after', () => {
    const timers = setup();
    timers.replaceAll([reminder('a', MINUTE)]);
    vi.advanceTimersByTime(MINUTE);
    timers.replaceAll([reminder('a', 10 * MINUTE)]);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(shown).toEqual(['a', 'a']);
    expect(closed).toEqual(['a']);
    timers.cancel(['a']);
    expect(closed).toEqual(['a', 'a']);
  });

  it('a delay beyond what setTimeout can hold waits instead of firing at once', () => {
    const timers = setup();
    timers.replaceAll([reminder('far', 28 * DAY)]);
    vi.advanceTimersByTime(27 * DAY);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(DAY);
    expect(shown).toEqual(['far']);
  });

  it('after sleep, shows what just came due and drops what is long past', () => {
    const timers = setup();
    timers.replaceAll([reminder('old', MINUTE), reminder('recent', 58 * MINUTE), reminder('later', 2 * 60 * MINUTE)]);
    // Timers don't run while the machine sleeps.
    vi.setSystemTime(NOW + 60 * MINUTE);
    timers.rearm();
    vi.advanceTimersByTime(0);
    expect(shown).toEqual(['recent']);
    expect(timers.scheduled().map((r) => r.id)).toEqual(['later']);
  });

  describe('a heads-up', () => {
    const headsUp = (id: string, offsetMs: number, untilMs: number): Reminder => ({
      ...reminder(id, offsetMs),
      kind: 'before_start',
      until: new Date(NOW + untilMs).toISOString(),
    });

    it('closes at the start or end it comes before, so none is left showing after', () => {
      const timers = setup();
      timers.replaceAll([headsUp('h', 5 * MINUTE, 10 * MINUTE)]);
      vi.advanceTimersByTime(5 * MINUTE);
      expect(shown).toEqual(['h']);
      vi.advanceTimersByTime(5 * MINUTE - 1);
      expect(closed).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(closed).toEqual(['h']);
      timers.cancel(['h']);
      expect(closed).toEqual(['h']);
    });

    it('waking after its moment drops it rather than show it late, and closes one showing', () => {
      const timers = setup();
      timers.replaceAll([headsUp('showing', MINUTE, 3 * MINUTE), headsUp('late', 2 * MINUTE, 4 * MINUTE), headsUp('due', 2 * MINUTE, 9 * MINUTE)]);
      vi.advanceTimersByTime(MINUTE);
      expect(shown).toEqual(['showing']);
      // Asleep from just after the first one showed: neither its close nor the others' timers ran.
      vi.setSystemTime(NOW + 5 * MINUTE);
      timers.rearm();
      vi.advanceTimersByTime(0);
      expect(shown).toEqual(['showing', 'due']);
      expect(closed).toEqual(['showing']);
    });
  });

  it('a failure showing one reminder does not stop the next', () => {
    const timers = createReminderTimers((r) => {
      if (r.id === 'bad') throw new Error('no');
      shown.push(r.id);
      return { close: () => undefined };
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    timers.replaceAll([reminder('bad', MINUTE), reminder('good', MINUTE)]);
    vi.advanceTimersByTime(MINUTE);
    expect(shown).toEqual(['good']);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
