import { describe, expect, it } from 'vitest';
import { skipSession } from './blocks';
import { fixedClock } from './clock';
import { applyPlanChange } from './plan';
import { getRecord, transact, weekPlanId } from './records';
import type { Writer } from './records';
import { keepDaysFree } from './shiftDays';
import { runSync } from './sync';
import { fakeSyncServer } from './sync-testing';
import { openTestDb } from '../platform/node-sqlite';

const WEEK = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const FRI = '2026-11-20';

async function setup() {
  const clock = fixedClock('2026-11-17T09:00:00Z');
  const db = await openTestDb();
  const run = <T,>(fn: (w: Writer) => Promise<T>) => transact(db, clock, fn);
  const plan = () => getRecord(db, 'week_plan', weekPlanId(WEEK));
  return { clock, db, run, plan };
}

describe('keepDaysFree', () => {
  it('keeps days free on a week with no plan yet, and Undo clears them, leaving the plan', async () => {
    const t = await setup();
    const undo = await t.run((w) => keepDaysFree(w, WEEK, [WED, TUE], true));
    expect(await t.plan()).toMatchObject({ week_start: WEEK, kept_free_days: [TUE, WED] });
    await t.run((w) => applyPlanChange(w, undo));
    expect(await t.plan()).toMatchObject({ week_start: WEEK, kept_free_days: null });
    expect((await t.plan())?.deleted_at ?? null).toBeNull();
  });

  it("adds to the days already kept in the week's order, never a day outside the week, and a release keeps the rest", async () => {
    const t = await setup();
    await t.run((w) => w.create('week_plan', { week_start: WEEK, finished_at: '2026-11-15T20:00:00Z', kept_free_days: [FRI] }, weekPlanId(WEEK)));
    await t.run((w) => keepDaysFree(w, WEEK, [WED, TUE, '2026-11-24'], true));
    expect((await t.plan())?.kept_free_days).toEqual([TUE, WED, FRI]);

    const undo = await t.run((w) => keepDaysFree(w, WEEK, [WED], false));
    expect((await t.plan())?.kept_free_days).toEqual([TUE, FRI]);
    await t.run((w) => applyPlanChange(w, undo));
    expect(await t.plan()).toMatchObject({ kept_free_days: [TUE, WED, FRI], finished_at: '2026-11-15T20:00:00Z' });

    // The last day released clears the field.
    await t.run((w) => keepDaysFree(w, WEEK, [TUE, WED, FRI], false));
    expect((await t.plan())?.kept_free_days).toBeNull();
  });
});

describe('kept-free days from two devices', () => {
  async function two() {
    const clock = fixedClock('2026-11-17T09:00:00Z');
    const server = fakeSyncServer({ now: () => clock.now() });
    const [phone, desk] = [await openTestDb(), await openTestDb()];
    await transact(phone, clock, (w) => w.create('week_plan', { week_start: WEEK, finished_at: '2026-11-15T20:00:00Z' }, weekPlanId(WEEK)));
    await runSync(phone, server.send);
    await runSync(desk, server.send);
    const both = async () => {
      for (const db of [phone, desk, phone]) await runSync(db, server.send);
    };
    const planOn = (db: typeof phone) => getRecord(db, 'week_plan', weekPlanId(WEEK));
    return { clock, phone, desk, both, planOn };
  }

  it('keep beside a session skipped on the other device before they sync, since each is its own field', async () => {
    const d = await two();
    await transact(d.phone, d.clock, (w) => keepDaysFree(w, WEEK, [TUE, WED], true));
    await transact(d.desk, d.clock, (w) => skipSession(w, WEEK, 'run', FRI, true));
    await d.both();
    for (const db of [d.phone, d.desk]) {
      expect(await d.planOn(db)).toMatchObject({ kept_free_days: [TUE, WED], skipped_sessions: [`run:${FRI}`], finished_at: '2026-11-15T20:00:00Z' });
    }
  });

  it('kept on both offline: the later list wins whole, the same on both', async () => {
    const d = await two();
    await transact(d.phone, d.clock, (w) => keepDaysFree(w, WEEK, [TUE], true));
    d.clock.set('2026-11-17T09:05:00Z');
    await transact(d.desk, d.clock, (w) => keepDaysFree(w, WEEK, [FRI], true));
    await d.both();
    for (const db of [d.phone, d.desk]) expect((await d.planOn(db))?.kept_free_days).toEqual([FRI]);
  });
});
