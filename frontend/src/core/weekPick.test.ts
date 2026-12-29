import { describe, expect, it } from 'vitest';
import { openTestDb } from '../platform/node-sqlite';
import { fixedClock } from './clock';
import { applyPlanChange } from './plan';
import { getRecord, setWeekPick, transact, weekPickId } from './records';
import type { Writer } from './records';
import type { Fields } from './types';
import { setTaskWeek, taskWeeks, weekIn } from './weekPick';

// Wednesday, in the week of Monday Nov 2.
const clock = fixedClock('2026-11-04T18:00:00Z');
const THIS = '2026-11-02';
const NEXT = '2026-11-09';
const hour = (day: string, from: number, hours = 1) => ({ start: `${day}T${from}:00:00Z`, end: `${day}T${from + hours}:00:00Z`, tz: 'UTC' });

async function setup(fields: Fields<'task'> = {}, more: (w: Writer) => Promise<unknown> = async () => undefined) {
  const db = await openTestDb();
  await transact(db, clock, async (w) => {
    await w.create('task', { kind: 'project', project_id: 'p', title: 'Draft the summary', estimate_min: 180, ...fields }, 't');
    await more(w);
  });
  const pick = async (week: string) => {
    const p = await getRecord(db, 'week_pick', weekPickId(week, 't'));
    return p && !p.deleted_at ? p.minutes : null;
  };
  const shown = async () => weekIn(await taskWeeks(db, 't', clock));
  const set = async (from: 'this' | 'next' | null, to: 'this' | 'next' | null, off = false) =>
    transact(db, clock, async (w) => setTaskWeek(w, (await getRecord(w.sql, 'task', 't'))!, from, to, off, clock));
  return { db, pick, shown, set, picks: async () => [await pick(THIS), await pick(NEXT)] };
}

describe('a task’s week', () => {
  it('puts it in this week or the next at the time it has left, moves it with its minutes, takes it out, and reverses each', async () => {
    const t = await setup({ remaining_min: 90 });
    expect(await t.shown()).toBeNull();
    const added = await t.set(null, 'this');
    expect(await t.picks()).toEqual([90, null]);
    expect(await t.shown()).toBe('this');
    const moved = await t.set('this', 'next');
    expect(await t.picks()).toEqual([null, 90]);
    expect(await t.shown()).toBe('next');
    await transact(t.db, clock, (w) => applyPlanChange(w, moved));
    expect(await t.picks()).toEqual([90, null]);
    const out = await t.set('this', null);
    expect(await t.picks()).toEqual([null, null]);
    await transact(t.db, clock, (w) => applyPlanChange(w, out));
    await transact(t.db, clock, (w) => applyPlanChange(w, added));
    expect(await t.shown()).toBeNull();
  });

  it('counts one with no estimate as Capture and Process do: an hour in a project, half an hour in One offs', async () => {
    const project = await setup({ estimate_min: null });
    await project.set(null, 'next');
    expect(await project.pick(NEXT)).toBe(60);
    const oneOff = await setup({ kind: 'one_off', project_id: null, estimate_min: null });
    await oneOff.set(null, 'this');
    expect(await oneOff.pick(THIS)).toBe(30);
  });

  it('moves a share of the task as it is, on top of what the other week has', async () => {
    const t = await setup({}, async (w) => {
      await setWeekPick(w, THIS, 't', 60);
      await setWeekPick(w, NEXT, 't', 30);
    });
    expect(await t.shown()).toBe('this');
    await t.set('this', 'next');
    expect(await t.picks()).toEqual([null, 90]);
  });

  it('is in a week by a block still to come, and moving it leaves that block or takes it off', async () => {
    const placed = (w: Writer) => w.create('time_block', { task_id: 't', ...hour('2026-11-06', 15) }, 'b');
    const kept = await setup({}, placed);
    expect(await kept.shown()).toBe('this');
    await kept.set('this', 'next');
    // The hour kept on Friday isn't planned twice.
    expect(await kept.picks()).toEqual([null, 120]);
    expect(await kept.shown()).toBe('next');
    expect((await getRecord(kept.db, 'time_block', 'b'))!.cancelled).toBeFalsy();

    const off = await setup({}, async (w) => {
      await placed(w);
      await setWeekPick(w, THIS, 't', 180);
    });
    const reverse = await off.set('this', 'next', true);
    expect(await off.picks()).toEqual([null, 180]);
    expect(await off.shown()).toBe('next');
    expect((await getRecord(off.db, 'time_block', 'b'))!.cancelled).toBe(true);
    await transact(off.db, clock, (w) => applyPlanChange(w, reverse));
    expect(await off.picks()).toEqual([180, null]);
    expect((await getRecord(off.db, 'time_block', 'b'))!.cancelled).toBeFalsy();
  });

  it('moved again and again, or saved twice, never plans more than the task has left', async () => {
    const t = await setup({}, async (w) => {
      await w.create('time_block', { task_id: 't', ...hour('2026-11-06', 15) }, 'b');
    });
    await t.set('this', 'next');
    await t.set('this', 'next');
    expect(await t.picks()).toEqual([null, 120]);
    const twice = await setup();
    await twice.set(null, 'this');
    await twice.set(null, 'this');
    expect(await twice.picks()).toEqual([180, null]);
    // Picked whole, with only an hour of it left since.
    const worked = await setup({ remaining_min: 60 }, (w) => setWeekPick(w, THIS, 't', 180));
    await worked.set('this', 'next');
    expect(await worked.picks()).toEqual([null, 60]);
  });

  it('moved to a week with a block of its own there, waits for the time on top of that block', async () => {
    const t = await setup({}, async (w) => {
      await w.create('time_block', { task_id: 't', ...hour('2026-11-10', 15) }, 'b');
      await setWeekPick(w, THIS, 't', 60);
    });
    await t.set('this', 'next');
    expect(await t.picks()).toEqual([null, 120]);
  });

  it('is in no week by a block gone by, or one after the next week', async () => {
    const t = await setup({}, async (w) => {
      await w.create('time_block', { task_id: 't', ...hour('2026-11-03', 15) }, 'past');
      await w.create('time_block', { task_id: 't', ...hour('2026-11-17', 15) }, 'far');
      await setWeekPick(w, '2026-10-26', 't', 60);
    });
    expect(await t.shown()).toBeNull();
  });

  it('brings back a task set to Later, as Pick does, and its reverse sets it to Later again', async () => {
    const t = await setup({ kind: 'one_off', project_id: null, later_on: '2026-11-01', later_until: '2026-12-01' });
    const reverse = await t.set(null, 'this');
    expect(await getRecord(t.db, 'task', 't')).toMatchObject({ later_on: null, later_until: null });
    await transact(t.db, clock, (w) => applyPlanChange(w, reverse));
    expect(await getRecord(t.db, 'task', 't')).toMatchObject({ later_on: '2026-11-01', later_until: '2026-12-01' });
    expect(await t.pick(THIS)).toBeNull();
  });
});
