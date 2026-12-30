import { describe, expect, it } from 'vitest';
import { formatClock } from './clock';
import { fixedClock } from './clock';
import { backSince, backWords, bringBack, canBeLater, isLater, laterChoices, laterUntil, setLater, untilWords } from './later';
import { applyPlanChange } from './plan';
import { whenSet } from './schedule';
import { saveTask } from './tasks';
import { oneOffTasks } from './queries';
import { applyRemote, getRecord, transact, weekPickId } from './records';
import type { Task } from './types';
import { openTestDb } from '../platform/node-sqlite';

// Wednesday. This week starts Monday Dec 7.
const NOW = '2026-12-09T17:00:00Z';
const TODAY = '2026-12-09';

const task = (fields: Partial<Task>): Task => ({
  id: 't',
  kind: 'one_off',
  title: 'Fix the fence',
  later_on: '2026-12-01',
  later_until: null,
  ...fields,
});

describe('isLater', () => {
  it('is a marked, open one off without a repeat, or a task in a goal backlog, with no date', () => {
    expect(isLater(task({}), TODAY)).toBe(true);
    expect(isLater(task({ kind: 'project', project_id: 'backlog:bread' }), TODAY)).toBe(true);
    expect(isLater(task({ later_on: null }), TODAY)).toBe(false);
    expect(isLater(task({ later_on: undefined }), TODAY)).toBe(false);
  });

  it("isn't a task with a date or a repeat: those say it's for now", () => {
    expect(
      isLater(
        task({
          schedule: { type: 'once', from: '2026-12-20', to: null },
          next_due: '2026-12-20',
        }),
        TODAY,
      ),
    ).toBe(false);
    expect(isLater(task({ next_due: '2026-12-20' }), TODAY)).toBe(false);
    expect(
      isLater(
        task({
          schedule: {
            type: 'recurring',
            every: 1,
            unit: 'week',
            anchor: '2026-12-07',
          },
          next_due: '2026-12-14',
        }),
        TODAY,
      ),
    ).toBe(false);
    expect(isLater(task({ schedule: { type: 'float', every: 2, unit: 'week' } }), TODAY)).toBe(false);
  });

  it("reads a released app's undated schedule as no date", () => {
    expect(
      isLater(
        task({
          schedule: { type: 'once', from: null, to: null },
          next_due: null,
        }),
        TODAY,
      ),
    ).toBe(true);
    expect(isLater(task({ schedule: { type: 'once' } }), TODAY)).toBe(true);
  });

  it('ends on the day it comes back', () => {
    expect(isLater(task({ later_until: '2026-12-10' }), TODAY)).toBe(true);
    expect(isLater(task({ later_until: TODAY }), TODAY)).toBe(false);
    expect(isLater(task({ later_until: '2026-12-01' }), TODAY)).toBe(false);
  });

  it("isn't a done, cancelled or deleted task, an Inbox item or a project's task", () => {
    expect(isLater(task({ done_at: '2026-12-08T10:00:00Z' }), TODAY)).toBe(false);
    expect(isLater(task({ cancelled_at: '2026-12-08T10:00:00Z' }), TODAY)).toBe(false);
    expect(isLater(task({ deleted_at: '2026-12-08T10:00:00Z' }), TODAY)).toBe(false);
    expect(isLater(task({ kind: 'inbox' }), TODAY)).toBe(false);
    expect(isLater(task({ kind: 'project', project_id: 'garden' }), TODAY)).toBe(false);
  });
});

describe('canBeLater', () => {
  it('is a one off without a repeat, dated or not, or a task in a goal backlog', () => {
    expect(canBeLater(task({ later_on: null }))).toBe(true);
    expect(canBeLater(task({ schedule: { type: 'once', from: '2026-12-20', to: null } }))).toBe(true);
    expect(canBeLater(task({ schedule: { type: 'seasonal', months: [3] } }))).toBe(false);
    expect(canBeLater(task({ kind: 'project', project_id: 'backlog:bread' }))).toBe(true);
    expect(canBeLater(task({ kind: 'project', project_id: 'garden' }))).toBe(false);
    expect(canBeLater(task({ kind: 'project', project_id: null }))).toBe(false);
    expect(canBeLater(task({ kind: 'inbox' }))).toBe(false);
  });
});

describe('backSince', () => {
  it('is the day it came back, for a week from it', () => {
    expect(backSince(task({ later_until: TODAY }), TODAY)).toBe(TODAY);
    expect(backSince(task({ later_until: '2026-12-07' }), TODAY)).toBe('2026-12-07');
    expect(backSince(task({ later_until: '2026-12-03' }), TODAY)).toBe('2026-12-03');
    expect(backSince(task({ later_until: '2026-12-02' }), TODAY)).toBeNull();
  });

  it("is none while it's still Later, with no day to come back, or once it's done or has a date", () => {
    expect(backSince(task({ later_until: '2026-12-10' }), TODAY)).toBeNull();
    expect(backSince(task({}), TODAY)).toBeNull();
    expect(backSince(task({ later_on: null, later_until: TODAY }), TODAY)).toBeNull();
    expect(backSince(task({ later_until: TODAY, done_at: '2026-12-09T10:00:00Z' }), TODAY)).toBeNull();
    expect(backSince(task({ later_until: TODAY, next_due: '2026-12-11' }), TODAY)).toBeNull();
  });
});

async function setup() {
  const clock = fixedClock(NOW);
  const db = await openTestDb();
  await transact(db, clock, async (w) => {
    await w.create('task', { kind: 'one_off', title: 'Fix the fence', estimate_min: 60 }, 'fence');
    await w.create(
      'task',
      {
        kind: 'one_off',
        title: 'Renew passport',
        schedule: { type: 'once', from: '2026-12-11', to: null },
        next_due: '2026-12-11',
        time: 600,
      },
      'passport',
    );
    await w.create('week_pick', { week_start: '2026-11-30', task_id: 'passport', minutes: 30 }, weekPickId('2026-11-30', 'passport'));
    await w.create('week_pick', { week_start: '2026-12-07', task_id: 'passport', minutes: 30 }, weekPickId('2026-12-07', 'passport'));
    await w.create(
      'time_block',
      {
        task_id: 'passport',
        start: '2026-12-08T17:00:00Z',
        end: '2026-12-08T17:30:00Z',
        tz: 'UTC',
        started_at: '2026-12-08T17:00:00Z',
      },
      'b-past',
    );
    await w.create(
      'time_block',
      {
        task_id: 'passport',
        start: '2026-12-10T17:00:00Z',
        end: '2026-12-10T17:30:00Z',
        tz: 'UTC',
      },
      'b-ahead',
    );
  });
  return { clock, db };
}

type Db = Awaited<ReturnType<typeof setup>>['db'];

/** A one off as the One offs list reads it, and so as every Later read does. */
const listed = async (db: Db, id: string) =>
  (
    await oneOffTasks(db, {
      since: '2026-12-09T00:00:00Z',
      this_week: '2026-12-07',
      now: NOW,
    })
  ).find((t) => t.id === id)!;
const clocksOf = async (db: Db, id: string) =>
  JSON.parse((await db.get<{ clocks: string }>('SELECT clocks FROM records WHERE id = :id', { id }))!.clocks) as Record<string, string>;
/** A write from another device or a released app, a minute after this one's. */
const remote = (db: Db, id: string, fields: Record<string, unknown>, wall = Date.parse(NOW) + 60_000) =>
  applyRemote(db, [
    {
      type: 'task',
      id,
      fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { v, c: formatClock({ wall, counter: 0, device: 'other' }) }])),
    },
  ]);

describe('setLater and bringBack', () => {
  it('marks an undated task with the day it was set and the day it comes back', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => setLater(w, ['fence'], '2027-01-04', clock));
    expect(await getRecord(db, 'task', 'fence')).toMatchObject({
      later_on: TODAY,
      later_until: '2027-01-04',
      next_due: null,
    });
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);
  });

  it("takes off a task's date, its picks from this week on and its blocks not yet started, and Undo puts them back", async () => {
    const { clock, db } = await setup();
    const reverse = await transact(db, clock, (w) => setLater(w, ['passport'], null, clock));
    expect(await getRecord(db, 'task', 'passport')).toMatchObject({
      later_on: TODAY,
      later_until: null,
      schedule: null,
      next_due: null,
      time: null,
    });
    expect((await getRecord(db, 'week_pick', weekPickId('2026-12-07', 'passport')))?.deleted_at).toBe(NOW);
    expect((await getRecord(db, 'week_pick', weekPickId('2026-11-30', 'passport')))?.deleted_at).toBeUndefined();
    expect((await getRecord(db, 'time_block', 'b-ahead'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'b-past'))?.cancelled).toBeUndefined();
    expect(isLater(await listed(db, 'passport'), TODAY)).toBe(true);

    await transact(db, clock, (w) => applyPlanChange(w, reverse));
    expect(await getRecord(db, 'task', 'passport')).toMatchObject({
      later_on: null,
      schedule: { type: 'once', from: '2026-12-11' },
      next_due: '2026-12-11',
      time: 600,
    });
    expect((await getRecord(db, 'week_pick', weekPickId('2026-12-07', 'passport')))?.deleted_at).toBeNull();
    expect((await getRecord(db, 'time_block', 'b-ahead'))?.cancelled).toBeFalsy();
  });

  it('keeps a deadline, taking off the day it was planned for, and brings it back three days before', async () => {
    const { clock, db } = await setup();
    const due = { schedule: { type: 'once' as const, from: '2026-12-21', to: null }, next_due: '2026-12-21', deadline: true };
    await transact(db, clock, (w) => w.set('task', 'fence', { ...due, planned_for: { from: '2026-12-11' } }));
    await transact(db, clock, (w) => setLater(w, ['fence'], null, clock));
    expect(await getRecord(db, 'task', 'fence')).toMatchObject({ ...due, planned_for: null, later_on: TODAY, later_until: '2026-12-18' });
    const fence = await listed(db, 'fence');
    expect([isLater(fence, TODAY), isLater(fence, '2026-12-17'), isLater(fence, '2026-12-18'), backSince(fence, '2026-12-18')]).toEqual([true, true, false, '2026-12-18']);
    // Its deadline moved up brings it back sooner, wherever that was done; a day it's planned for brings it back now.
    await transact(db, clock, (w) => saveTask(w, 'fence', whenSet(fence, null, '2026-12-15'), clock));
    const moved = await listed(db, 'fence');
    expect([isLater(moved, TODAY), isLater(moved, '2026-12-12')]).toEqual([true, false]);
    await transact(db, clock, (w) => saveTask(w, 'fence', whenSet(moved, { from: '2026-12-10', to: null, time: null, between: null }, '2026-12-15'), clock));
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(false);

    const again = await setup();
    await transact(again.db, again.clock, (w) => w.set('task', 'fence', { ...due, planned_for: { from: '2026-12-11' } }));
    await transact(again.db, again.clock, async (w) => applyPlanChange(w, await setLater(w, ['fence'], null, again.clock)));
    expect(await getRecord(again.db, 'task', 'fence')).toMatchObject({ ...due, planned_for: { from: '2026-12-11' }, later_on: null });
  });

  it('waits on when its deadline is taken off or moved later, back on the day chosen, or three days before the new one', async () => {
    const due = { schedule: { type: 'once' as const, from: '2026-12-21', to: null }, next_due: '2026-12-21', deadline: true };
    for (const [until, by, back] of [[null, null, null], [null, '2027-06-20', '2027-06-17'], ['2027-03-01', '2027-06-20', '2027-06-17'], ['2026-12-12', null, '2026-12-12']] as const) {
      const { clock, db } = await setup();
      await transact(db, clock, (w) => w.set('task', 'fence', due));
      await transact(db, clock, (w) => setLater(w, ['fence'], until, clock));
      await transact(db, clock, (w) => saveTask(w, 'fence', whenSet({ ...due }, null, by), clock));
      const fence = await listed(db, 'fence');
      expect([until, by, isLater(fence, TODAY), fence.later_on ? laterUntil(fence) : 'live']).toEqual([until, by, true, back]);
    }
  });

  it("leaves a repeating one off or a project's task alone", async () => {
    const { clock, db } = await setup();
    await transact(db, clock, async (w) => {
      await w.create(
        'task',
        {
          kind: 'one_off',
          title: 'Water plants',
          schedule: { type: 'float', every: 1, unit: 'week' },
        },
        'plants',
      );
      await w.create('task', { kind: 'project', project_id: 'garden', title: 'Dig the bed' }, 'dig');
    });
    expect((await transact(db, clock, (w) => setLater(w, ['plants', 'dig'], null, clock))).writes).toEqual([]);
    expect((await getRecord(db, 'task', 'plants'))?.later_on).toBeUndefined();
  });

  it('Bring back clears the mark, and its Undo sets it again', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => setLater(w, ['fence'], '2027-01-04', clock));
    const reverse = await transact(db, clock, (w) => bringBack(w, ['fence']));
    expect(await getRecord(db, 'task', 'fence')).toMatchObject({
      later_on: null,
      later_until: null,
    });
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(false);
    await transact(db, clock, (w) => applyPlanChange(w, reverse));
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);
  });
});

describe('for now wins', () => {
  it('a date written after the mark ends it, and taking the date off again leaves it live', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => setLater(w, ['fence'], null, clock));
    await remote(db, 'fence', {
      schedule: { type: 'once', from: '2026-12-15', to: null },
      next_due: '2026-12-15',
    });
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(false);
    await remote(db, 'fence', { schedule: { type: 'once', from: null, to: null }, next_due: null }, Date.parse(NOW) + 120_000);
    const after = await listed(db, 'fence');
    expect(after.later_on).toBeUndefined();
    expect(isLater(after, TODAY)).toBe(false);
    // Only the read leaves it out: the stored mark is as the last write to it left it.
    expect((await getRecord(db, 'task', 'fence'))?.later_on).toBe(TODAY);
  });

  it('a date written before the mark is taken off by it, whichever device syncs first', async () => {
    const { clock, db } = await setup();
    await remote(
      db,
      'fence',
      {
        schedule: { type: 'once', from: '2026-12-15', to: null },
        next_due: '2026-12-15',
      },
      Date.parse(NOW) - 60_000,
    );
    await transact(db, clock, (w) => setLater(w, ['fence'], null, clock));
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);

    // Set here before that date arrives from a device that gave it earlier.
    await transact(db, clock, (w) => setLater(w, ['passport'], null, clock));
    await remote(
      db,
      'passport',
      {
        schedule: { type: 'once', from: '2026-12-15', to: null },
        next_due: '2026-12-15',
      },
      Date.parse(NOW) - 60_000,
    );
    expect(isLater(await listed(db, 'passport'), TODAY)).toBe(true);

    // The other order: the mark arrives after a date this device wrote earlier, which it takes off.
    const other = await setup();
    await transact(other.db, other.clock, (w) =>
      w.set('task', 'fence', {
        schedule: { type: 'once', from: '2026-12-15', to: null },
        next_due: '2026-12-15',
      }),
    );
    const later = (await clocksOf(other.db, 'fence')).next_due!.replace(/^\d{13}/, String(Date.parse(NOW) + 60_000).padStart(13, '0'));
    await applyRemote(other.db, [
      {
        type: 'task',
        id: 'fence',
        fields: {
          later_on: { v: TODAY, c: later },
          later_until: { v: null, c: later },
          schedule: { v: null, c: later },
          next_due: { v: null, c: later },
        },
      },
    ]);
    expect(isLater(await listed(other.db, 'fence'), TODAY)).toBe(true);
  });

  it("keeps the mark through a released app's edit that writes no date", async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => setLater(w, ['fence'], null, clock));
    // A released app's form saves the whole one off, and a write sends only what changed: here an undated schedule where
    // there was none, but not its empty next date.
    await remote(db, 'fence', {
      title: 'Fix the back fence',
      schedule: { type: 'once', from: null, to: null },
      estimate_min: 90,
    });
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);
  });

  it('a pick from this week on or a block not yet started, from any device, makes it live while it stands', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => setLater(w, ['fence'], null, clock));
    await transact(db, clock, (w) => w.create('week_pick', { week_start: '2026-11-30', task_id: 'fence', minutes: 60 }, weekPickId('2026-11-30', 'fence')));
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);
    await transact(db, clock, (w) => w.create('week_pick', { week_start: '2026-12-14', task_id: 'fence', minutes: 60 }, weekPickId('2026-12-14', 'fence')));
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(false);
    await transact(db, clock, (w) => w.delete('week_pick', weekPickId('2026-12-14', 'fence')));
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);

    await transact(db, clock, (w) =>
      w.create(
        'time_block',
        {
          task_id: 'fence',
          start: '2026-12-09T15:00:00Z',
          end: '2026-12-09T16:00:00Z',
          tz: 'UTC',
          started_at: '2026-12-09T15:00:00Z',
        },
        'b-done',
      ),
    );
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);
    await transact(db, clock, (w) =>
      w.create(
        'time_block',
        {
          task_id: 'fence',
          start: '2026-12-11T15:00:00Z',
          end: '2026-12-11T16:00:00Z',
          tz: 'UTC',
        },
        'b-next',
      ),
    );
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(false);
    await transact(db, clock, (w) => w.set('time_block', 'b-next', { cancelled: true }));
    expect(isLater(await listed(db, 'fence'), TODAY)).toBe(true);
  });
});

describe('words', () => {
  it('says when a Later task comes back, and Back with the weekday it came back on', () => {
    expect(untilWords('2027-03-01')).toBe('Until Mar 1');
    expect(untilWords(null)).toBe('No date');
    expect(backWords(TODAY, TODAY)).toEqual({
      text: 'Back today',
      spoken: 'Back today',
    });
    expect(backWords('2026-12-07', TODAY)).toEqual({
      text: 'Back since Mon',
      spoken: 'Back since Monday',
    });
  });

  it("offers no date, next week's Monday and the next stretch's start", () => {
    const cadence = {
      plan_cadence: { every: 1, unit: 'quarters' as const },
      plan_stretch: {},
    };
    expect(laterChoices(cadence, TODAY)).toEqual([
      { until: null, label: 'No date' },
      { until: '2026-12-14', label: 'Until Mon, Dec 14' },
      { until: '2027-01-01', label: 'Until Jan 1, next stretch' },
    ]);
    // Without stretches there's no next one to come back at.
    expect(laterChoices({ plan_cadence: null, plan_stretch: {} }, TODAY).map((c) => c.label)).toEqual(['No date', 'Until Mon, Dec 14']);
    // On a Sunday, next week starts tomorrow.
    expect(laterChoices(cadence, '2026-12-13')[1]).toEqual({
      until: '2026-12-14',
      label: 'Until Mon, Dec 14',
    });
  });
});
