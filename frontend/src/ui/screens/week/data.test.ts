// What Week's model works out once, however long the history: it's worked out again after every change, on Today too.
// Asking the device for its zone builds a formatter, and the lists that leave a task with a day to that day's band asked
// for every task on every draw: on a long history, seconds of each in the slowed-down page of
// e2e/stack/history-journey.spec.ts.

import { describe, expect, it, vi } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { dayFields } from '../../../core/dayList';
import { instantMs, toInstant } from '../../../core/dates';
import { outcomeId, setWeekPick, transact } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { openTestDb } from '../../../platform/node-sqlite';
import { loadWeek, noDayRows, weekModel } from './data';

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

// The week of Mon Nov 2, 2026, seen from its Monday at 2pm in Chicago.
describe('the tasks a day\'s list offers under No day yet', () => {
  const MON = '2026-11-02';
  const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
  const read = async (seed: (w: Writer) => Promise<unknown>, week = MON) => {
    const db = await openTestDb();
    await transact(db, clock, seed);
    const data = await loadWeek(db, clock, week);
    const model = weekModel(data, clock);
    return { model, rows: noDayRows(model.noDay, [...data.blocks, ...data.ahead], MON) };
  };
  const seed = async (w: Writer) => {
    await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    const block = (id: string, task_id: string, start: string, end: string) => w.create('time_block', { task_id, start, end, tz: 'America/Chicago' }, id);
    const pick = async (id: string, fields: object, minutes: number, week = MON) => {
      await w.create('task', { kind: 'one_off', title: id, estimate_min: minutes, ...fields }, id);
      await setWeekPick(w, week, id, minutes);
    };
    await pick('notes', { kind: 'project', project_id: 'p' }, 45);
    await pick('gate', {}, 30);
    await pick('dated', dayFields('2026-11-04'), 30);
    await pick('placed', {}, 30);
    await block('b1', 'placed', '2026-11-03T15:00:00Z', '2026-11-03T15:30:00Z');
    // Two of its three hours placed.
    await pick('slides', { kind: 'project', project_id: 'p' }, 180);
    await block('b2', 'slides', '2026-11-03T16:00:00Z', '2026-11-03T18:00:00Z');
    await pick('next', {}, 30, '2026-11-09');
    // Not picked for any week, so it isn't waiting.
    await w.create('task', { kind: 'one_off', title: 'someday' }, 'someday');
    // Missed, and a repeat's missed time.
    await w.create('task', { kind: 'one_off', title: 'bank', estimate_min: 15 }, 'bank');
    await block('b3', 'bank', '2026-11-02T15:00:00Z', '2026-11-02T15:15:00Z');
    await w.create('block_outcome', { result: 'not', answered_at: '2026-11-02T16:00:00Z' }, outcomeId('b3'));
    await w.create('task', { kind: 'one_off', title: 'plants', estimate_min: 15, schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-28' }, next_due: '2026-11-04' }, 'plants');
    await block('b4', 'plants', '2026-10-28T15:00:00Z', '2026-10-28T15:15:00Z');
    await w.create('block_outcome', { result: 'not', answered_at: '2026-10-28T16:00:00Z' }, outcomeId('b4'));
    await w.create('practice', { title: 'Piano', target_min: 90, per: 'week', sessions: 3, state: 'active' }, 'piano');
    await w.create('practice', { title: 'Run', target_min: 30, per: 'day', days: [3], state: 'active' }, 'run');
  };

  it("are To schedule's, all but practices' sessions, which take a time rather than a day", async () => {
    const { model, rows } = await read(seed);
    expect(model.noDay.map((x) => x.id).sort()).toEqual(['bank', 'gate', 'notes', 'plants', 'slides']);
    expect(model.waiting.filter((x) => !model.noDay.includes(x)).every((x) => x.practice)).toBe(true);
    expect(model.toSchedule.count).toBe(rows.length + model.waiting.reduce((n, x) => n + (x.sessions ?? 0), 0));
  });

  it('say what didn\'t get done and what is partly placed, and take a day unless they repeat or have a block', async () => {
    const { rows } = await read(seed);
    const of = (id: string) => rows.find((r) => r.task.id === id);
    expect(of('notes')).toMatchObject({ canHaveDay: true, news: '' });
    expect(of('bank')).toMatchObject({ canHaveDay: true, news: 'Not done today' });
    expect(of('plants')).toMatchObject({ canHaveDay: false, news: 'Not done Oct 28' });
    expect(of('slides')).toMatchObject({ canHaveDay: false, news: '1h of 3h left' });
  });

  it("are the week shown's", async () => {
    expect((await read(seed, '2026-11-09')).rows.map((r) => r.task.id)).toEqual(['next']);
  });
});
