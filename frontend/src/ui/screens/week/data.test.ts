// Week's model asks the device for its zone once. Asking builds a formatter, and the lists that leave a task with a
// day to that day's band asked for every task on every draw: on a long history, seconds of each in the slowed-down
// page of e2e/stack/history-journey.spec.ts.

import { expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { dayFields } from '../../../core/dayList';
import { transact } from '../../../core/records';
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
