// What Week's model works out once, however long the history: it's worked out again after every change, on Today too.
// Asking the device for its zone builds a formatter, and the lists that leave a task with a day to that day's band asked
// for every task on every draw: on a long history, seconds of each in the slowed-down page of
// e2e/stack/history-journey.spec.ts.

import { expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { dayFields } from '../../../core/dayList';
import { instantMs, toInstant } from '../../../core/dates';
import { outcomeId, transact } from '../../../core/records';
import { openTestDb } from '../../../platform/node-sqlite';
import { loadWeek, weekModel } from './data';

it("reads the device's zone once, however many tasks its lists check", async () => {
  const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
  const db = await openTestDb();
  await transact(db, clock, async (w) => {
    for (let i = 0; i < 10; i++) {
      await w.create('task', { kind: 'one_off', title: `Errand ${i}`, estimate_min: 30 });
      await w.create('task', { kind: 'one_off', title: `Dated errand ${i}`, estimate_min: 30, ...dayFields('2026-11-04') });
    }
  });
  const device = { now: clock.now, zone: vi.fn(clock.zone) };
  const model = weekModel(await loadWeek(db, clock, '2026-11-02'), device);
  // Each draw asks for the list to add from again.
  expect(model.addList().flatMap((g) => g.rows)).toHaveLength(10);
  model.addList();
  expect(device.zone).toHaveBeenCalledTimes(1);
});

// Each card's suggested times say which days are tight, which adds up a day's open time minute by minute. Added up again
// for every card, a year's 42 missed tasks took the model from 11 to 73 ms on a developer's Mac, after every change.
it("adds up each day's open time once, however many cards of missed work wait", async () => {
  // Late on Sunday, so no time is left this week and each card is offered next week's first.
  for (const now of ['2026-11-04T20:00:00Z', '2026-11-09T04:45:00Z']) {
    const minutesTested = async (missed: number) => {
      const clock = fixedClock('2026-11-02T14:00:00Z', 'America/Chicago');
      const db = await openTestDb();
      await transact(db, clock, async (w) => {
        for (let i = 0; i < missed; i++) {
          const id = await w.create('task', { kind: 'one_off', title: `Errand ${i}`, estimate_min: 30 });
          const start = `2026-11-02T${15 + (i % 2)}:${i < 2 ? '00' : '30'}:00.000Z`;
          const block = await w.create('time_block', { task_id: id, start, end: toInstant(instantMs(start) + 30 * 60_000), tz: 'America/Chicago' });
          await w.create('block_outcome', { result: 'not', answered_at: '2026-11-02T18:00:00.000Z' }, outcomeId(block));
        }
      });
      clock.set(now);
      const data = await loadWeek(db, clock, '2026-11-02');
      let tested = 0;
      const [asleep] = data.settings.availability;
      Object.defineProperty(asleep!, 'one_offs', { get: () => (tested++, true) });
      const model = weekModel(data, clock);
      expect(model.waiting.filter((x) => x.carried)).toHaveLength(missed);
      expect(model.waiting.every((x) => x.offers.length > 0)).toBe(true);
      return tested;
    };
    // A card still looks for its own time in each day, but never over a whole day's minutes again.
    expect((await minutesTested(4)) - (await minutesTested(1))).toBeLessThan(3 * 24 * 60);
  }
});
