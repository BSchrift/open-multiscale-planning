// A task's plan and its deadline, told apart: when it's planned for, and when it must be done by.

import { describe, expect, it } from 'vitest';
import { fixedClock, formatClock } from './clock';
import { listRecords } from './records';
import { deadlineOf, dayLine, dayWhen, isRepeating, pastDeadline, planOf, whenSet } from './schedule';
import type { Plan } from './schedule';
import type { Fields, Task } from './types';
import { openTestDb } from '../platform/node-sqlite';
import { applyRemote, getRecord, transact } from './records';
import { applyPlanChange } from './plan';

const WED = '2026-11-04';
const THU = '2026-11-05';
const FRI = '2026-11-06';
const NOV20 = '2026-11-20';

const task = (fields: Partial<Task> = {}): Task => ({ id: 't', kind: 'one_off', title: 'Renew the passport', ...fields });
const on = (from: string, to: string | null = null) => ({ schedule: { type: 'once' as const, from, to }, next_due: from });
const day = (from: string, more: Partial<Plan> = {}): Plan => ({ from, to: null, time: null, between: null, ...more });
/** Written over what a task has, as fields merge. */
const save = (t: Task, fields: Fields<'task'>): Task => ({ ...t, ...fields }) as Task;

describe('reading them', () => {
  it('has a plan and no deadline for a day, a run, a set time or a time range', () => {
    for (const [fields, plan] of [
      [on(WED), day(WED)],
      [on(WED, FRI), day(WED, { to: FRI })],
      [{ ...on(WED), time: 540 }, day(WED, { time: 540 })],
      [{ ...on(WED), between_from: 900, between_to: 1020 }, day(WED, { between: { from: 900, to: 1020 } })],
    ] as [Partial<Task>, Plan][]) {
      expect(planOf(task(fields))).toEqual(plan);
      expect(deadlineOf(task(fields))).toBeNull();
    }
    expect([planOf(task()), deadlineOf(task())]).toEqual([null, null]);
    expect(planOf(task({ schedule: { type: 'once', from: null, to: null } }))).toBeNull();
  });

  it('has a deadline and no plan for one made by an app from before the two were apart', () => {
    const old = task({ ...on(NOV20), deadline: true });
    expect([planOf(old), deadlineOf(old)]).toEqual([null, NOV20]);
  });

  it('plans one with a set time from before for that time, since a set time is when to do it', () => {
    const old = task({ ...on(NOV20), deadline: true, time: 900 });
    expect([planOf(old), deadlineOf(old)]).toEqual([day(NOV20, { time: 900 }), NOV20]);
  });

  it('takes a time range and a run as plans, whatever the deadline says, as every app has', () => {
    const range = task({ ...on(WED), deadline: true, between_from: 900 });
    expect([planOf(range), deadlineOf(range)]).toEqual([day(WED, { between: { from: 900, to: null } }), null]);
    const run = task({ ...on(WED, FRI), deadline: true });
    expect([planOf(run), deadlineOf(run)]).toEqual([day(WED, { to: FRI }), null]);
  });

  it('reads the plan beside a deadline, and never without one', () => {
    const both = task({ ...on(NOV20), deadline: true, planned_for: { from: WED, time: 540 } });
    expect([planOf(both), deadlineOf(both)]).toEqual([day(WED, { time: 540 }), NOV20]);
    // An older app took the deadline off, which makes its day the plan.
    expect(planOf({ ...both, deadline: null })).toEqual(day(NOV20));
    // Or moved the day, which moves the deadline there and leaves the plan.
    expect([planOf({ ...both, ...on(FRI) }), deadlineOf({ ...both, ...on(FRI) })]).toEqual([day(WED, { time: 540 }), FRI]);
    // One that can't be read is none.
    expect(planOf({ ...both, planned_for: { from: 'soon' } })).toBeNull();
  });

  it('leaves a repeat to its schedule', () => {
    const repeat = task({ schedule: { type: 'float', every: 1, unit: 'week' }, next_due: WED, deadline: true, planned_for: { from: THU } });
    expect(isRepeating(repeat)).toBe(true);
    expect([planOf(repeat), deadlineOf(repeat)]).toEqual([null, null]);
  });
});

describe('writing them', () => {
  const both = task({ ...on(NOV20), deadline: true, planned_for: { from: WED } });

  it('moves the plan and leaves the deadline, writing nothing of it, so another device can move that', () => {
    expect(whenSet(both, day(THU), NOV20)).toEqual({ planned_for: { from: THU } });
    expect(whenSet(both, null, NOV20)).toEqual({ planned_for: null });
    expect(whenSet(both, day(THU, { to: FRI }), NOV20)).toEqual({ planned_for: { from: THU, to: FRI } });
    expect(whenSet(both, day(THU, { between: { from: 900, to: 1020 } }), NOV20)).toEqual({ planned_for: { from: THU, between_from: 900, between_to: 1020 } });
  });

  it('moves the deadline and leaves the plan', () => {
    const moved = save(both, whenSet(both, planOf(both), FRI));
    expect([planOf(moved), deadlineOf(moved)]).toEqual([day(WED), FRI]);
  });

  it('gives a planned task a deadline, and takes it off again, the plan as it was', () => {
    for (const plan of [day(WED), day(WED, { to: FRI }), day(WED, { time: 540 }), day(WED, { between: { from: null, to: 960 } })]) {
      const planned = save(task(), whenSet(null, plan, null));
      expect([planOf(planned), deadlineOf(planned)]).toEqual([plan, null]);
      const due = save(planned, whenSet(planned, planOf(planned), NOV20));
      expect([planOf(due), deadlineOf(due)]).toEqual([plan, NOV20]);
      // An older app shows the deadline alone: no time of its own to place, and no range there.
      expect(due).toMatchObject({ schedule: { type: 'once', from: NOV20, to: null }, next_due: NOV20, deadline: true });
      expect([due.time ?? null, due.between_from ?? null, due.between_to ?? null]).toEqual([null, null, null]);
      const back = save(due, whenSet(due, planOf(due), null));
      expect([planOf(back), deadlineOf(back), back.planned_for ?? null]).toEqual([plan, null, null]);
    }
  });

  it("keeps an old app's set time as the plan when the deadline or the plan moves", () => {
    const old = task({ ...on(FRI), deadline: true, time: 900 });
    const later = save(old, whenSet(old, planOf(old), NOV20));
    expect([planOf(later), deadlineOf(later), later.time]).toEqual([day(FRI, { time: 900 }), NOV20, null]);
    const sooner = save(old, whenSet(old, day(WED, { time: 900 }), FRI));
    expect([planOf(sooner), deadlineOf(sooner), sooner.time]).toEqual([day(WED, { time: 900 }), FRI, null]);
  });

  it('writes each of a plain task\'s fields together, so a deadline given elsewhere never makes its new day one', () => {
    expect(whenSet(task(on(WED)), day(THU), null)).toMatchObject({ schedule: { type: 'once', from: THU, to: null }, next_due: THU, deadline: null });
  });

  it('undoes each exactly', async () => {
    const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
    const db = await openTestDb();
    const start = { kind: 'one_off' as const, title: 'Renew the passport', ...on(NOV20), deadline: true, planned_for: { from: WED } };
    await transact(db, clock, (w) => w.create('task', start, 't'));
    for (const [plan, due] of [[day(THU), NOV20], [null, NOV20], [day(WED), FRI], [day(WED), null], [null, null]] as [Plan | null, string | null][]) {
      const had = (await getRecord(db, 'task', 't'))!;
      const reverse = await transact(db, clock, (w) => applyPlanChange(w, { writes: [{ type: 'task', id: 't', fields: whenSet(had, plan, due) }] }));
      const now = (await listRecords(db, 'task'))[0]!;
      expect([planOf(now), deadlineOf(now)]).toEqual([plan, due]);
      await transact(db, clock, (w) => applyPlanChange(w, reverse));
      expect(await getRecord(db, 'task', 't')).toMatchObject(start);
    }
  });
});

// The other device writes at its own time; whichever comes last wins each field.
describe('on two devices, one of them maybe with an app from before the two were apart', () => {
  const PLANNED = { kind: 'one_off' as const, title: 'Renew the passport', ...on(NOV20), deadline: true, planned_for: { from: WED } };
  const NOW = Date.parse('2026-11-02T20:00:00Z');

  /** Both devices' changes to the same task, whichever syncs first and whichever was made last. */
  async function both(here: Fields<'task'>, there: Fields<'task'>, was: Fields<'task'> = PLANNED) {
    const ends = [];
    for (const later of [-60_000, 60_000]) {
      for (const first of [true, false]) {
        const clock = fixedClock(new Date(NOW).toISOString(), 'America/Chicago');
        const db = await openTestDb();
        await applyRemote(db, [{ type: 'task', id: 't', fields: Object.fromEntries(Object.entries(was).map(([k, v]) => [k, { v, c: formatClock({ wall: NOW - 3_600_000, counter: 0, device: 'other' }) }])) }]);
        const remote = () => applyRemote(db, [{ type: 'task', id: 't', fields: Object.fromEntries(Object.entries(there).map(([k, v]) => [k, { v, c: formatClock({ wall: NOW + later, counter: 0, device: 'other' }) }])) }]);
        if (first) await remote();
        await transact(db, clock, (w) => w.set('task', 't', here));
        if (!first) await remote();
        const t = (await getRecord(db, 'task', 't'))!;
        ends.push([planOf(t)?.from ?? null, deadlineOf(t)]);
      }
    }
    return ends;
  }
  const had = task(PLANNED);

  it('keeps the plan one moved and the deadline the other did', async () => {
    const plan = whenSet(had, day(THU), NOV20);
    for (const deadline of [whenSet(had, planOf(had), FRI), { ...on(FRI), deadline: true }]) {
      expect(await both(plan, deadline)).toEqual(Array(4).fill([THU, FRI]));
    }
  });

  it("makes the deadline's day the plan where an older app took the deadline off, as that app shows it", async () => {
    expect(await both(whenSet(had, day(THU), NOV20), { deadline: null, between_from: null, between_to: null })).toEqual(Array(4).fill([NOV20, null]));
  });

  it('ends as the last of them left it when one takes the deadline off as the other moves it', async () => {
    const off = whenSet(had, planOf(had), null);
    const moved = whenSet(had, planOf(had), FRI);
    // Taken off after the move was seen, or made last. Moved last instead, the deadline stands without the plan, which
    // went back to the task's own day as it was taken off.
    expect(await both(off, moved)).toEqual([[WED, null], [WED, null], [WED, null], [null, FRI]]);
    expect(await both(moved, off)).toEqual([[null, FRI], [null, FRI], [null, FRI], [WED, null]]);
  });

  it("never makes one's day the other's deadline, when one adds a deadline as the other moves or clears the day", async () => {
    const plain = { kind: 'one_off' as const, title: 'Renew the passport', ...on(WED), deadline: null, planned_for: null };
    const t = task(plain);
    const [added, moved, cleared] = [whenSet(t, planOf(t), NOV20), whenSet(t, day(THU), null), whenSet(t, null, null)];
    // The last to change either says both. The other device's change comes last only in the fourth of these.
    expect(await both(added, moved, plain)).toEqual([[WED, NOV20], [WED, NOV20], [WED, NOV20], [THU, null]]);
    expect(await both(moved, added, plain)).toEqual([[THU, null], [THU, null], [THU, null], [WED, NOV20]]);
    expect(await both(added, cleared, plain)).toEqual([[WED, NOV20], [WED, NOV20], [WED, NOV20], [null, null]]);
  });
});

describe('saying them', () => {
  it('says the plan, then the deadline', () => {
    expect(dayWhen(task(on(WED)))).toBe('Nov 4');
    expect(dayWhen(task(on(WED, FRI)))).toBe('Nov 4 to Nov 6');
    expect(dayWhen(task({ ...on(WED), between_from: 900, between_to: 1020 }))).toBe('Nov 4, 3pm to 5pm');
    expect(dayWhen(task({ ...on(NOV20), deadline: true }))).toBe('due Nov 20');
    expect(dayWhen(task({ ...on(NOV20), deadline: true, planned_for: { from: WED, between_to: 960 } }))).toBe('Nov 4, before 4pm, due Nov 20');
    expect(dayWhen(task())).toBe('');
    expect(dayLine(task({ ...on(NOV20), deadline: true }))).toBe('Due Nov 20');
  });

  it('knows a plan that ends after its deadline', () => {
    const due = (planned_for: Task['planned_for']) => pastDeadline(task({ ...on(THU), deadline: true, planned_for }));
    expect([due({ from: WED }), due({ from: THU }), due({ from: FRI }), due({ from: WED, to: FRI }), due(null)]).toEqual([null, null, THU, THU, null]);
  });
});
