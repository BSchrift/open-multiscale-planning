import { describe, expect, it } from 'vitest';
import { backlogId } from './backlog';
import { fixedClock, formatClock } from './clock';
import { dayFields } from './dayList';
import { applyPlanChange, gatherPlans, markMilestoneDone } from './plan';
import type { PlanChange } from './plan';
import { finishedTasks } from './queries';
import { applyRemote, getRecord, listRecords, transact } from './records';
import {
  closeProject,
  closeTask,
  deleteGoal,
  endPractice,
  goalContents,
  addHome,
  makeHome,
  retickOneOff,
  saveTask,
  scheduledWork,
  shortenEstimate,
  tickOneOff,
  undoHome,
  undoProjectChange,
  untickOneOff,
} from './tasks';
import type { Home, Made } from './tasks';
import { openTestDb } from '../platform/node-sqlite';

const NOW = '2026-11-04T12:00:00Z'; // a Wednesday; its week starts 2026-11-02

async function setup() {
  const clock = fixedClock(NOW);
  const db = await openTestDb();
  await transact(db, clock, async (w) => {
    await w.create('task', { kind: 'project', title: 'Write the report', project_id: 'p' }, 't');
    await w.create('task', { kind: 'project', title: 'Paint the fence', project_id: 'p' }, 'other');
    const block = (start: string, end: string, extra = {}) => ({ task_id: 't', start, end, tz: 'UTC', ...extra });
    await w.create('time_block', block('2026-11-03T09:00:00Z', '2026-11-03T10:00:00Z'), 'past');
    await w.create('time_block', block('2026-11-04T11:30:00Z', '2026-11-04T12:30:00Z', { started_at: '2026-11-04T11:30:00Z' }), 'started');
    await w.create('time_block', block('2026-11-05T09:00:00Z', '2026-11-05T10:00:00Z'), 'future');
    await w.create('time_block', { ...block('2026-11-05T11:00:00Z', '2026-11-05T12:00:00Z'), task_id: 'other' }, 'theirs');
    await w.create('week_pick', { week_start: '2026-10-26', task_id: 't', minutes: 60 }, 'pick:2026-10-26:t');
    await w.create('week_pick', { week_start: '2026-11-02', task_id: 't', minutes: 60 }, 'pick:2026-11-02:t');
    await w.create('week_pick', { week_start: '2026-11-09', task_id: 't', minutes: 30 }, 'pick:2026-11-09:t');
  });
  return { clock, db };
}

describe('closeTask', () => {
  for (const [how, field] of [
    ['done', 'done_at'],
    ['cancelled', 'cancelled_at'],
    ['deleted', 'deleted_at'],
  ] as const) {
    it(`${how}: frees the task's future time, keeps its history, and undoes exactly`, async () => {
      const { clock, db } = await setup();
      const undo = await transact(db, clock, async (w) => closeTask(w, 't', how, clock));

      expect((await getRecord(db, 'task', 't'))?.[field]).toBe(NOW);
      // Only a project's close marks what it cancelled, so Restore leaves the person's own cancels alone.
      expect((await getRecord(db, 'task', 't'))?.cancelled_by).toBeUndefined();
      expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBe(true);
      expect((await getRecord(db, 'time_block', 'past'))?.cancelled).toBeUndefined();
      expect((await getRecord(db, 'time_block', 'started'))?.cancelled).toBeUndefined();
      expect((await getRecord(db, 'time_block', 'theirs'))?.cancelled).toBeUndefined();
      expect((await getRecord(db, 'week_pick', 'pick:2026-10-26:t'))?.deleted_at).toBeUndefined();
      expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.deleted_at).toBe(NOW);
      expect((await getRecord(db, 'week_pick', 'pick:2026-11-09:t'))?.deleted_at).toBe(NOW);

      await transact(db, clock, (w) => applyPlanChange(w, undo));
      expect((await getRecord(db, 'task', 't'))?.[field]).toBeNull();
      expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBeNull();
      expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.deleted_at).toBeNull();
    });
  }

  it('refuses a repeating one off, which finishes through schedule.tick instead', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) =>
      w.create('task', { kind: 'one_off', title: 'Water the plants', schedule: { type: 'float', every: 1, unit: 'week' } }, 'r'),
    );
    await expect(transact(db, clock, (w) => closeTask(w, 'r', 'done', clock))).rejects.toThrow(/repeating/);
  });
});

describe('ticking a one off', () => {
  // NOW is a Wednesday at noon UTC.
  async function oneOffs() {
    const { clock, db } = await setup();
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Paint the fence', schedule: { type: 'once', from: '2026-11-05' }, next_due: '2026-11-05' }, 'once');
      await w.create('task', { kind: 'one_off', title: 'Feed the fish', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02' }, next_due: '2026-11-09' }, 'weekly');
      await w.create('time_block', { task_id: 'once', start: '2026-11-05T09:00:00Z', end: '2026-11-05T10:00:00Z', tz: 'UTC' }, 'once-block');
      await w.create('week_pick', { week_start: '2026-11-02', task_id: 'once', minutes: 60 }, 'pick:2026-11-02:once');
      await w.create('time_block', { task_id: 'weekly', start: '2026-11-06T09:00:00Z', end: '2026-11-06T10:00:00Z', tz: 'UTC' }, 'this-week');
      await w.create('time_block', { task_id: 'weekly', start: '2026-11-17T09:00:00Z', end: '2026-11-17T10:00:00Z', tz: 'UTC' }, 'next-week');
    });
    const completions = async (task: string) =>
      (await db.all<{ id: string; deleted_at: string | null }>('SELECT id, deleted_at FROM task_completion WHERE task_id = :task', { task })).filter((c) => !c.deleted_at);
    return { clock, db, completions };
  }

  it('closes a one-time one, freeing its time, with a completion, and undoes exactly', async () => {
    const { clock, db, completions } = await oneOffs();
    const undo = await transact(db, clock, (w) => tickOneOff(w, 'once', clock));
    expect((await getRecord(db, 'task', 'once'))?.done_at).toBe(NOW);
    expect((await getRecord(db, 'time_block', 'once-block'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:once'))?.deleted_at).toBe(NOW);
    expect(await completions('once')).toHaveLength(1);

    await transact(db, clock, (w) => applyPlanChange(w, undo));
    expect((await getRecord(db, 'task', 'once'))?.done_at).toBeNull();
    expect((await getRecord(db, 'time_block', 'once-block'))?.cancelled).toBeNull();
    expect(await completions('once')).toHaveLength(0);
  });

  it('moves a repeating one on and frees only the block for the occurrence it used up', async () => {
    const { clock, db, completions } = await oneOffs();
    const undo = await transact(db, clock, (w) => tickOneOff(w, 'weekly', clock));
    const task = await getRecord(db, 'task', 'weekly');
    expect(task?.done_at).toBeUndefined();
    expect(task?.next_due).toBe('2026-11-16');
    expect((await getRecord(db, 'time_block', 'this-week'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'next-week'))?.cancelled).toBeUndefined();
    expect(await completions('weekly')).toHaveLength(1);

    await transact(db, clock, (w) => applyPlanChange(w, undo));
    expect((await getRecord(db, 'task', 'weekly'))?.next_due).toBe('2026-11-09');
    expect((await getRecord(db, 'time_block', 'this-week'))?.cancelled).toBeNull();
    expect(await completions('weekly')).toHaveLength(0);
  });

  it('does nothing to a one-time one that is already done', async () => {
    const { clock, db } = await oneOffs();
    await transact(db, clock, (w) => tickOneOff(w, 'once', clock));
    expect(await transact(db, clock, (w) => tickOneOff(w, 'once', clock))).toEqual({ writes: [] });
  });

  it('unticks and reticks a finish through the schedule rules', async () => {
    const { clock, db, completions } = await oneOffs();
    await transact(db, clock, (w) => tickOneOff(w, 'weekly', clock));
    const [done] = await completions('weekly');
    await transact(db, clock, (w) => untickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'task', 'weekly'))?.next_due).toBe('2026-11-09');
    expect(await completions('weekly')).toHaveLength(0);

    await transact(db, clock, (w) => retickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'task', 'weekly'))?.next_due).toBe('2026-11-16');
    expect(await completions('weekly')).toHaveLength(1);

    await transact(db, clock, (w) => tickOneOff(w, 'once', clock));
    const [onceDone] = await completions('once');
    await transact(db, clock, (w) => untickOneOff(w, onceDone!.id, clock));
    expect((await getRecord(db, 'task', 'once'))?.done_at).toBeNull();
    await transact(db, clock, (w) => retickOneOff(w, onceDone!.id, clock));
    expect((await getRecord(db, 'task', 'once'))?.done_at).toBe(NOW);
  });

  it('unticking a one-time one later gives back the pick and block it freed, and reticking frees them again', async () => {
    const { clock, db, completions } = await oneOffs();
    await transact(db, clock, (w) => tickOneOff(w, 'once', clock));
    const [done] = await completions('once');
    // Unticked later, as from Today's row or the finished list, with no Undo held on screen.
    clock.set('2026-11-04T15:00:00Z');
    await transact(db, clock, (w) => untickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'task', 'once'))?.done_at).toBeNull();
    expect((await getRecord(db, 'time_block', 'once-block'))?.cancelled).toBeNull();
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:once'))?.deleted_at).toBeNull();

    await transact(db, clock, (w) => retickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'task', 'once'))?.done_at).toBe(NOW);
    expect((await getRecord(db, 'time_block', 'once-block'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:once'))?.deleted_at).toBe('2026-11-04T15:00:00Z');
  });

  it('gives back only what is still ahead: a block whose time has passed stays freed', async () => {
    const { clock, db, completions } = await oneOffs();
    await transact(db, clock, (w) => tickOneOff(w, 'once', clock));
    const [done] = await completions('once');
    clock.set('2026-11-05T11:00:00Z');
    await transact(db, clock, (w) => untickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'time_block', 'once-block'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:once'))?.deleted_at).toBeNull();
  });

  it("a repeating one's time left belongs to the occurrence it finished, and comes back with its block on untick", async () => {
    const { clock, db, completions } = await oneOffs();
    await transact(db, clock, (w) => w.set('task', 'weekly', { estimate_min: 120, remaining_min: 60 }));
    await transact(db, clock, (w) => tickOneOff(w, 'weekly', clock));
    expect((await getRecord(db, 'task', 'weekly'))?.remaining_min).toBeNull();

    const [done] = await completions('weekly');
    clock.set('2026-11-04T15:00:00Z');
    await transact(db, clock, (w) => untickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'task', 'weekly'))?.remaining_min).toBe(60);
    expect((await getRecord(db, 'time_block', 'this-week'))?.cancelled).toBeNull();

    await transact(db, clock, (w) => retickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'task', 'weekly'))?.remaining_min).toBeNull();
    expect((await getRecord(db, 'time_block', 'this-week'))?.cancelled).toBe(true);
  });

  it("a repeating one's line on where to start goes with the occurrence it finished too, and comes back on untick", async () => {
    const { clock, db, completions } = await oneOffs();
    await transact(db, clock, (w) => w.set('task', 'weekly', { start_with: 'The gate end' }));
    await transact(db, clock, (w) => tickOneOff(w, 'weekly', clock));
    expect((await getRecord(db, 'task', 'weekly'))?.start_with).toBeNull();
    const [done] = await completions('weekly');
    await transact(db, clock, (w) => untickOneOff(w, done!.id, clock));
    expect((await getRecord(db, 'task', 'weekly'))?.start_with).toBe('The gate end');
  });

  it('unticking an older finish of a repeating one leaves the task and its blocks alone', async () => {
    const { clock, db, completions } = await oneOffs();
    await transact(db, clock, (w) => tickOneOff(w, 'weekly', clock));
    const [first] = await completions('weekly');
    clock.set('2026-11-04T13:00:00Z');
    await transact(db, clock, (w) => tickOneOff(w, 'weekly', clock));
    await transact(db, clock, (w) => untickOneOff(w, first!.id, clock));
    expect((await getRecord(db, 'task', 'weekly'))?.next_due).toBe('2026-11-23');
    expect((await getRecord(db, 'time_block', 'this-week'))?.cancelled).toBe(true);
  });
});

describe('closeProject', () => {
  for (const state of ['finished', 'dropped'] as const) {
    it(`${state}: cancels its open tasks, freeing their time, and undoes exactly`, async () => {
      const { clock, db } = await setup();
      await transact(db, clock, async (w) => {
        await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-10-31' }, 'p');
        await w.create('task', { kind: 'project', title: 'Done already', project_id: 'p', done_at: '2026-10-20T12:00:00Z' }, 'done');
      });
      const undo = await transact(db, clock, (w) => closeProject(w, 'p', state, clock));

      expect((await getRecord(db, 'project', 'p'))?.state).toBe(state);
      for (const id of ['t', 'other']) expect(await getRecord(db, 'task', id)).toMatchObject({ cancelled_at: NOW, cancelled_by: 'p' });
      expect(await getRecord(db, 'task', 'done')).not.toHaveProperty('cancelled_by');
      expect((await getRecord(db, 'task', 'done'))?.cancelled_at).toBeUndefined();
      expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBe(true);
      expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.deleted_at).toBe(NOW);

      await transact(db, clock, (w) => applyPlanChange(w, undo));
      expect((await getRecord(db, 'project', 'p'))?.state).toBe('active');
      for (const id of ['t', 'other']) expect(await getRecord(db, 'task', id)).toMatchObject({ cancelled_at: null, cancelled_by: null });
      expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBeNull();
      expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.deleted_at).toBeNull();
    });
  }

  for (const state of ['finished', 'dropped'] as const) {
    it(`${state} with its open tasks moved to the goal's backlog: drops the milestones they leave unmet, and undoes exactly`, async () => {
      const { clock, db } = await setup();
      await transact(db, clock, async (w) => {
        await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'bread');
        await w.create('project', { objective_id: 'bread', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2026-10-31' }, 'p');
        await w.create('milestone', { project_id: 'p', title: 'First loaf', due: '2026-10-20' }, 'm1');
        await w.create('milestone', { project_id: 'p', title: 'Starter', due: '2026-10-10' }, 'm2');
        await w.set('task', 't', { milestone_id: 'm1' });
        await w.create('task', { kind: 'project', title: 'Feed the starter', project_id: 'p', milestone_id: 'm2', done_at: '2026-10-09T12:00:00Z' }, 'fed');
      });
      const undo = await transact(db, clock, (w) => closeProject(w, 'p', state, clock, { rest: 'backlog' }));

      expect((await getRecord(db, 'project', 'p'))?.state).toBe(state);
      // Nothing is cancelled: the open tasks are in the backlog, last, and remember the milestone they came from.
      expect(await getRecord(db, 'task', 't')).toMatchObject({ project_id: 'backlog:bread', milestone_id: null, moved_from: 'm1' });
      expect(await getRecord(db, 'task', 'other')).toMatchObject({ project_id: 'backlog:bread', milestone_id: null, moved_from: null });
      expect((await getRecord(db, 'task', 't'))?.cancelled_at).toBeUndefined();
      // A milestone left with no open task would read as met, so it is dropped; one already reached stays as it was.
      expect((await getRecord(db, 'milestone', 'm1'))?.dropped_at).toBe(NOW);
      expect((await getRecord(db, 'milestone', 'm2'))?.dropped_at).toBeUndefined();
      // Its blocks and picks stay: the task still exists, so they follow it.
      expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBeUndefined();
      // Restore in any app version only reopens the project, so the moves stay out of the close's log entry.
      expect((await getRecord(db, 'project', 'p'))?.slip_log?.at(-1)?.undo).toEqual([{ type: 'project', id: 'p', fields: { state: 'active' } }]);

      await transact(db, clock, (w) => applyPlanChange(w, undo));
      expect((await getRecord(db, 'project', 'p'))?.state).toBe('active');
      expect(await getRecord(db, 'task', 't')).toMatchObject({ project_id: 'p', milestone_id: 'm1', moved_from: null });
      expect((await getRecord(db, 'milestone', 'm1'))?.dropped_at).toBeNull();
    });
  }

  it('drops as before when the project has no goal, even when asked to move to its backlog', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-10-31' }, 'p'));
    await transact(db, clock, (w) => closeProject(w, 'p', 'finished', clock, { rest: 'backlog' }));
    expect(await getRecord(db, 'task', 't')).toMatchObject({ project_id: 'p', cancelled_at: NOW, cancelled_by: 'p' });
  });

  /** A goal with project p and a second project q with a milestone, each with its own open tasks and milestones. */
  async function withPlaces() {
    const { clock, db } = await setup();
    await transact(db, clock, async (w) => {
      await w.create('objective', { title: 'Home', state: 'active' }, 'home');
      await w.create('project', { objective_id: 'home', title: 'Kitchen renovation', state: 'active', start: '2026-10-01', end: '2026-10-31' }, 'p');
      await w.create('milestone', { project_id: 'p', title: 'Cabinets', due: '2026-10-20' }, 'm1');
      await w.set('task', 't', { milestone_id: 'm1', schedule: { type: 'once', from: '2026-11-10' }, next_due: '2026-11-10' });
      await w.create('task', { kind: 'project', title: 'Order tiles', project_id: 'p', milestone_id: 'm1' }, 'tiles');
      await w.create(
        'task',
        { kind: 'project', title: 'Measure the walls', project_id: 'p', schedule: { type: 'once', from: '2026-11-20' }, next_due: '2026-11-20', deadline: true, planned_for: { from: '2026-11-10' } },
        'walls',
      );
      await w.create('project', { objective_id: 'home', title: 'Build the garden shed', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'q');
      await w.create('milestone', { project_id: 'q', title: 'Lay the base', due: '2026-12-01' }, 'qm');
    });
    return { clock, db };
  }

  /** Every record the tests touch, without fields that are unset, so a field undone to null reads as never set. */
  async function snapshot(db: Awaited<ReturnType<typeof setup>>['db']) {
    const clean = (r: object) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== undefined));
    const out: Record<string, unknown>[] = [];
    for (const type of ['task', 'milestone', 'project', 'time_block', 'week_pick'] as const) {
      for (const r of await listRecords(db, type, { includeDeleted: true })) if (!r.id.startsWith('backlog:')) out.push(clean(r));
    }
    return out;
  }

  it('sends each task where it was chosen, and the rest where rest says', async () => {
    const { clock, db } = await withPlaces();
    await transact(db, clock, (w) => w.create('task', { kind: 'project', title: 'Pick a sink', project_id: 'p' }, 'sink'));
    await transact(db, clock, (w) => w.create('task', { kind: 'project', title: 'Call the plumber', project_id: 'p' }, 'plumber'));
    await transact(db, clock, (w) => w.create('task', { kind: 'project', title: 'Paint', project_id: 'p' }, 'paint'));
    await transact(db, clock, (w) =>
      closeProject(w, 'p', 'finished', clock, {
        each: { t: 'oneoffs', tiles: 'backlog', walls: 'inbox', sink: { project: 'q', milestone: 'qm' }, plumber: { project: 'q', milestone: null }, paint: 'done' },
        rest: 'delete',
      }),
    );

    // Each keeps its day and its deadline, as Belongs to does.
    expect(await getRecord(db, 'task', 't')).toMatchObject({ kind: 'one_off', project_id: null, milestone_id: null, next_due: '2026-11-10' });
    expect(await getRecord(db, 'task', 'tiles')).toMatchObject({ kind: 'project', project_id: 'backlog:home', milestone_id: null, moved_from: 'm1' });
    expect(await getRecord(db, 'task', 'walls')).toMatchObject({ kind: 'inbox', project_id: null, milestone_id: null, next_due: '2026-11-20', deadline: true, planned_for: { from: '2026-11-10' } });
    expect(await getRecord(db, 'task', 'sink')).toMatchObject({ kind: 'project', project_id: 'q', milestone_id: 'qm', moved_from: null });
    expect(await getRecord(db, 'task', 'plumber')).toMatchObject({ kind: 'project', project_id: 'q', milestone_id: null });
    expect((await getRecord(db, 'task', 'paint'))?.done_at).toBe(NOW);
    // Not in each, so it takes rest.
    expect((await getRecord(db, 'task', 'other'))?.deleted_at).toBe(NOW);
    // Nothing chosen was dropped, so nothing is marked for Restore and the log entry reopens only the project.
    for (const id of ['t', 'tiles', 'walls', 'sink', 'plumber', 'paint', 'other']) expect((await getRecord(db, 'task', id))?.cancelled_at).toBeUndefined();
    expect((await getRecord(db, 'project', 'p'))?.slip_log?.at(-1)?.undo).toEqual([{ type: 'project', id: 'p', fields: { state: 'active' } }]);
  });

  it('frees the time of tasks marked done or deleted, and moved tasks keep theirs', async () => {
    for (const [goes, freed] of [
      ['done', true],
      ['delete', true],
      ['oneoffs', false],
      ['backlog', false],
      ['inbox', false],
      [{ project: 'q', milestone: 'qm' }, false],
    ] as const) {
      const { clock, db } = await withPlaces();
      await transact(db, clock, (w) => closeProject(w, 'p', 'dropped', clock, { each: { t: goes }, rest: 'oneoffs' }));
      expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBe(freed ? true : undefined);
      expect((await getRecord(db, 'week_pick', 'pick:2026-11-09:t'))?.deleted_at).toBe(freed ? NOW : undefined);
      // A block under way and the past stay, as closeTask leaves them.
      expect((await getRecord(db, 'time_block', 'started'))?.cancelled).toBeUndefined();
      expect((await getRecord(db, 'week_pick', 'pick:2026-10-26:t'))?.deleted_at).toBeUndefined();
    }
  });

  it('drops a milestone a move or delete leaves with nothing open, but not one whose tasks were marked done or dropped', async () => {
    const { clock, db } = await withPlaces();
    await transact(db, clock, async (w) => {
      await w.create('milestone', { project_id: 'p', title: 'Floor', due: '2026-10-25' }, 'floor');
      await w.create('milestone', { project_id: 'p', title: 'Lights', due: '2026-10-26' }, 'lights');
      await w.create('milestone', { project_id: 'p', title: 'Paint', due: '2026-10-27' }, 'paint');
      await w.create('milestone', { project_id: 'p', title: 'Met already', due: '2026-10-05', met_at: '2026-10-05T12:00:00Z' }, 'met');
      await w.create('task', { kind: 'project', title: 'Lay the floor', project_id: 'p', milestone_id: 'floor' }, 'lay');
      await w.create('task', { kind: 'project', title: 'Hang the lights', project_id: 'p', milestone_id: 'lights' }, 'hang');
      await w.create('task', { kind: 'project', title: 'Paint the walls', project_id: 'p', milestone_id: 'paint' }, 'brush');
      await w.create('task', { kind: 'project', title: 'Late extra', project_id: 'p', milestone_id: 'met' }, 'extra');
    });
    await transact(db, clock, (w) =>
      closeProject(w, 'p', 'finished', clock, { each: { t: 'inbox', tiles: { project: 'q', milestone: 'qm' }, lay: 'delete', hang: 'done', extra: 'oneoffs' }, rest: 'drop' }),
    );
    expect((await getRecord(db, 'milestone', 'm1'))?.dropped_at).toBe(NOW);
    expect((await getRecord(db, 'milestone', 'floor'))?.dropped_at).toBe(NOW);
    // Its task was marked done, so it reads as met, which it is.
    expect((await getRecord(db, 'milestone', 'lights'))?.dropped_at).toBeUndefined();
    // Its task was dropped with the project, so Restore brings both back.
    expect((await getRecord(db, 'milestone', 'paint'))?.dropped_at).toBeUndefined();
    expect((await getRecord(db, 'milestone', 'met'))?.dropped_at).toBeUndefined();
    expect((await getRecord(db, 'milestone', 'qm'))?.dropped_at).toBeUndefined();
  });

  it('keeps a milestone that still holds a task dropped with the project, so Restore brings both back', async () => {
    const { clock, db } = await withPlaces();
    await transact(db, clock, (w) => closeProject(w, 'p', 'dropped', clock, { each: { t: 'backlog' }, rest: 'drop' }));
    // tiles was dropped and is still in m1.
    expect((await getRecord(db, 'milestone', 'm1'))?.dropped_at).toBeUndefined();
    expect(await getRecord(db, 'task', 'tiles')).toMatchObject({ cancelled_at: NOW, cancelled_by: 'p', milestone_id: 'm1' });
    // Only the dropped tasks are in the log entry, for Restore.
    expect((await getRecord(db, 'project', 'p'))?.slip_log?.at(-1)?.undo).toEqual([
      { type: 'project', id: 'p', fields: { state: 'active' } },
      { type: 'task', id: 'other', fields: { cancelled_at: null, cancelled_by: null } },
      { type: 'task', id: 'tiles', fields: { cancelled_at: null, cancelled_by: null } },
      { type: 'task', id: 'walls', fields: { cancelled_at: null, cancelled_by: null } },
    ]);
  });

  it('undoes a mix of choices exactly, in one change', async () => {
    const { clock, db } = await withPlaces();
    const before = await snapshot(db);
    const undo = await transact(db, clock, (w) =>
      closeProject(w, 'p', 'finished', clock, { each: { t: 'done', tiles: { project: 'q', milestone: 'qm' }, walls: 'delete' }, rest: 'backlog' }),
    );
    expect(await snapshot(db)).not.toEqual(before);
    await transact(db, clock, (w) => applyPlanChange(w, undo));
    expect(await snapshot(db)).toEqual(before);
  });

  it("logs the close with an undo that clears the marks too, so an older app's Restore leaves none behind", async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => w.create('project', { title: 'Write the report', state: 'paused', start: '2026-10-01', end: '2026-10-31' }, 'p'));
    await transact(db, clock, (w) => closeProject(w, 'p', 'finished', clock));
    expect((await getRecord(db, 'project', 'p'))?.slip_log?.at(-1)?.undo).toEqual([
      { type: 'project', id: 'p', fields: { state: 'paused' } },
      { type: 'task', id: 't', fields: { cancelled_at: null, cancelled_by: null } },
      { type: 'task', id: 'other', fields: { cancelled_at: null, cancelled_by: null } },
    ]);
  });
});

describe('endPractice', () => {
  it('takes the sessions still to come off the week, keeps the rest as history, and undoes exactly', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, async (w) => {
      await w.create('practice', { title: 'Piano', target_min: 30, per: 'day', state: 'active' }, 'pr');
      const session = (start: string, end: string, extra = {}) => ({ practice_id: 'pr', start, end, tz: 'UTC', ...extra });
      await w.create('time_block', session('2026-11-03T07:00:00Z', '2026-11-03T07:30:00Z'), 'pr-past');
      await w.create('time_block', session('2026-11-04T11:45:00Z', '2026-11-04T12:15:00Z', { started_at: '2026-11-04T11:45:00Z' }), 'pr-now');
      await w.create('time_block', session('2026-11-05T07:00:00Z', '2026-11-05T07:30:00Z'), 'pr-future');
    });
    const undo = await transact(db, clock, (w) => endPractice(w, 'pr', clock));

    expect((await getRecord(db, 'practice', 'pr'))?.state).toBe('ended');
    expect((await getRecord(db, 'time_block', 'pr-future'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'pr-past'))?.cancelled).toBeUndefined();
    expect((await getRecord(db, 'time_block', 'pr-now'))?.cancelled).toBeUndefined();
    expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBeUndefined();

    await transact(db, clock, (w) => applyPlanChange(w, undo));
    expect((await getRecord(db, 'practice', 'pr'))?.state).toBe('active');
    expect((await getRecord(db, 'time_block', 'pr-future'))?.cancelled).toBeNull();
  });
});

describe('deleteGoal', () => {
  it('deletes the goal with its projects, milestones, tasks and practices, frees their future time, syncs, and undoes exactly', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, async (w) => {
      await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g');
      await w.create('project', { objective_id: 'g', title: 'Bake a loaf', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
      await w.create('milestone', { project_id: 'p', title: 'First loaf', due: '2026-11-20' }, 'm');
      await w.create('project', { objective_id: 'g', title: 'Buy flour', state: 'finished', start: '2026-09-01', end: '2026-09-30' }, 'q');
      await w.create('task', { kind: 'project', title: 'Order flour', project_id: 'q', done_at: '2026-09-20T12:00:00Z' }, 'qdone');
      await w.create('task', { kind: 'project', title: 'Gone already', project_id: 'p', deleted_at: '2026-11-01T12:00:00Z' }, 'gone');
      await w.create('practice', { objective_id: 'g', title: 'Knead', target_min: 15, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: '2026-11-03T07:00:00Z', end: '2026-11-03T07:15:00Z', tz: 'UTC' }, 'pr-past');
      await w.create('block_outcome', { result: 'done', answered_at: '2026-11-03T07:15:00Z' }, 'outcome:pr-past');
      await w.create('time_block', { practice_id: 'pr', start: '2026-11-05T07:00:00Z', end: '2026-11-05T07:15:00Z', tz: 'UTC' }, 'pr-future');
      await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2');
      await w.create('project', { objective_id: 'g2', title: 'Train', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p2');
      await w.create('practice', { objective_id: 'g2', title: 'Jog', target_min: 30, per: 'day', state: 'active' }, 'pr2');
    });

    expect(await goalContents(db, 'g')).toEqual({
      projects: [
        { id: 'p', title: 'Bake a loaf', milestones: ['m'], tasks: ['other', 't'] },
        { id: 'q', title: 'Buy flour', milestones: [], tasks: ['qdone'] },
      ],
      practices: [{ id: 'pr', title: 'Knead' }],
    });
    await db.run('DELETE FROM outbox');
    const undo = await transact(db, clock, (w) => deleteGoal(w, 'g', clock));

    for (const [type, id] of [
      ['objective', 'g'],
      ['project', 'p'],
      ['project', 'q'],
      ['milestone', 'm'],
      ['task', 't'],
      ['task', 'other'],
      ['task', 'qdone'],
      ['practice', 'pr'],
    ] as const) {
      expect((await getRecord(db, type, id))?.deleted_at, `${type} ${id}`).toBe(NOW);
    }
    expect(await goalContents(db, 'g')).toEqual({ projects: [], practices: [] });
    // Future time is freed, as closing a task frees it; the past and what's under way stay as history.
    expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'theirs'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'pr-future'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'past'))?.cancelled).toBeUndefined();
    expect((await getRecord(db, 'time_block', 'started'))?.cancelled).toBeUndefined();
    expect((await getRecord(db, 'time_block', 'pr-past'))?.cancelled).toBeUndefined();
    expect((await getRecord(db, 'block_outcome', 'outcome:pr-past'))?.deleted_at).toBeUndefined();
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.deleted_at).toBe(NOW);
    expect((await getRecord(db, 'week_pick', 'pick:2026-10-26:t'))?.deleted_at).toBeUndefined();
    // Another goal's work is left alone.
    expect((await getRecord(db, 'objective', 'g2'))?.deleted_at).toBeUndefined();
    expect((await getRecord(db, 'project', 'p2'))?.deleted_at).toBeUndefined();
    expect((await getRecord(db, 'practice', 'pr2'))?.deleted_at).toBeUndefined();
    // Marked deleted for every device, not just hidden here.
    const sent = await db.all<{ record_id: string; field: string }>("SELECT record_id, field FROM outbox WHERE field = 'deleted_at' ORDER BY record_id");
    expect(sent.map((o) => o.record_id)).toEqual(['g', 'm', 'other', 'p', 'pick:2026-11-02:t', 'pick:2026-11-09:t', 'pr', 'q', 'qdone', 't']);

    await transact(db, clock, (w) => applyPlanChange(w, undo));
    for (const [type, id] of [
      ['objective', 'g'],
      ['project', 'p'],
      ['project', 'q'],
      ['milestone', 'm'],
      ['task', 't'],
      ['task', 'qdone'],
      ['practice', 'pr'],
    ] as const) {
      expect((await getRecord(db, type, id))?.deleted_at, `${type} ${id}`).toBeNull();
    }
    expect((await getRecord(db, 'task', 'gone'))?.deleted_at).toBe('2026-11-01T12:00:00Z');
    expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBeNull();
    expect((await getRecord(db, 'time_block', 'pr-future'))?.cancelled).toBeNull();
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.deleted_at).toBeNull();
    expect((await goalContents(db, 'g')).projects).toHaveLength(2);
  });
});

describe('undoProjectChange', () => {
  it('days later gives back only what is still ahead: a block whose time has passed and a past week pick stay freed', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, async (w) => {
      await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
      await w.create('milestone', { project_id: 'p', title: 'First draft', due: '2026-11-20' }, 'm');
      await w.set('task', 't', { milestone_id: 'm' });
      await w.create('time_block', { task_id: 't', start: '2026-11-16T09:00:00Z', end: '2026-11-16T10:00:00Z', tz: 'UTC' }, 'later');
    });
    const load = async () => gatherPlans(await listRecords(db, 'project'), await listRecords(db, 'milestone'), await listRecords(db, 'task'))[0]!;
    const ctx = { settings: { plan_cadence: null, plan_stretch: {} }, clock };
    const before = await load();
    await transact(db, clock, async (w) => applyPlanChange(w, markMilestoneDone(before, 'm', await scheduledWork(w.sql, ['t'], clock), ctx)));
    expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'later'))?.cancelled).toBe(true);

    clock.set('2026-11-10T12:00:00Z'); // The next Tuesday: Thursday's block has passed and last week is over.
    const after = await load();
    await transact(db, clock, (w) => undoProjectChange(w, after, clock));
    expect((await getRecord(db, 'task', 't'))?.done_at).toBeNull();
    expect((await getRecord(db, 'milestone', 'm'))?.met_at).toBeNull();
    expect((await getRecord(db, 'project', 'p'))?.slip_log).toEqual([]);
    expect((await getRecord(db, 'time_block', 'future'))?.cancelled).toBe(true);
    expect((await getRecord(db, 'time_block', 'later'))?.cancelled).toBeNull();
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.deleted_at).toBe(NOW);
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-09:t'))?.deleted_at).toBeNull();
  });
});

describe('addHome', () => {
  it.each([
    ['project', { kind: 'project', title: 'Repaint the hallway', goal: null, start: '2026-11-04', end: '2026-12-31', keep: false }, { type: 'project', fields: { objective_id: null, start: '2026-11-04', end: '2026-12-31', added_on: '2026-11-04', state: 'active' } }],
    ['practice', { kind: 'practice', title: 'Repaint the hallway', goal: { id: 'g' }, target_min: 30, per: 'day', keep: false }, { type: 'practice', fields: { objective_id: 'g', target_min: 30, per: 'day', preferred_times: [], state: 'active' } }],
    ['goal', { kind: 'goal', title: 'Repaint the hallway', keep: false }, { type: 'objective', fields: { state: 'active' } }],
  ] as const)('makes a %s from no item, and its reverse takes it away', async (_, home, { type, fields }) => {
    const clock = fixedClock(NOW);
    const db = await openTestDb();
    await transact(db, clock, (w) => w.create('objective', { title: 'A calmer home', state: 'active' }, 'g'));
    const { made, reverse } = await transact(db, clock, (w) => addHome(w, home, clock));
    expect(await getRecord(db, type, made.id)).toMatchObject({ title: 'Repaint the hallway', ...fields });
    expect(await listRecords(db, 'task')).toEqual([]);
    await transact(db, clock, (w) => applyPlanChange(w, reverse));
    expect((await listRecords(db, type)).map((r) => r.title)).toEqual(type === 'objective' ? ['A calmer home'] : []);
  });

  it('makes a new goal with it, which goes with it', async () => {
    const clock = fixedClock(NOW);
    const db = await openTestDb();
    const { made, reverse } = await transact(db, clock, (w) => addHome(w, { kind: 'practice', title: 'Walk', goal: { title: 'Health' }, target_min: 20, per: 'week', keep: false }, clock));
    expect(await getRecord(db, 'objective', made.goal!)).toMatchObject({ title: 'Health', state: 'active' });
    expect(await getRecord(db, 'practice', made.id)).toMatchObject({ objective_id: made.goal });
    await transact(db, clock, (w) => applyPlanChange(w, reverse));
    expect(await listRecords(db, 'objective')).toEqual([]);
  });
});

describe('makeHome', () => {
  async function inbox() {
    const clock = fixedClock(NOW);
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await w.create('objective', { title: 'Travel more', state: 'active' }, 'g');
      await w.create('task', { kind: 'inbox', title: 'Book flights to Osaka', estimate_min: 45 }, 'i');
    });
    const make = (home: Home) => transact(db, clock, (w) => makeHome(w, 'i', home, clock));
    const undo = (made: Made, reverse: PlanChange) => transact(db, clock, (w) => undoHome(w, 'i', made, reverse));
    const live = async (type: 'objective' | 'project' | 'practice') => (await listRecords(db, type)).map((r) => r.title);
    return { clock, db, make, undo, live };
  }
  const dates = { start: '2026-11-04', end: '2026-12-31' };

  it('makes a project under a new goal, with no milestone, and leaves the item to add next, in one change that undoes exactly', async () => {
    const { db, make, undo, live } = await inbox();
    const before = await getRecord(db, 'task', 'i');
    const { made, reverse } = await make({ kind: 'project', title: 'Japan trip', goal: { title: 'See Asia' }, ...dates, keep: true });
    expect(made).toMatchObject({ type: 'project' });
    expect(await getRecord(db, 'project', made.id)).toMatchObject({ title: 'Japan trip', state: 'active', ...dates, objective_id: made.goal, added_on: '2026-11-04' });
    expect(await getRecord(db, 'objective', made.goal!)).toMatchObject({ title: 'See Asia', state: 'active' });
    // Milestones are chosen under Process's picker, as the item is added.
    expect(await listRecords(db, 'milestone')).toEqual([]);
    // The item waits on the card, to be added on a second Enter.
    expect(await getRecord(db, 'task', 'i')).toEqual(before);

    expect(await undo(made, reverse)).toBe(false);
    expect(await live('project')).toEqual([]);
    expect(await live('objective')).toEqual(['Travel more']);
    expect(await getRecord(db, 'task', 'i')).toEqual(before);
  });

  it('makes a project from an item that is the project itself: closed with a link, listed as finished, and back on Undo', async () => {
    const { db, make, undo, live } = await inbox();
    const { made, reverse } = await make({ kind: 'project', title: 'Japan trip', goal: { id: 'g' }, ...dates, keep: false });
    expect(await getRecord(db, 'project', made.id)).toMatchObject({ objective_id: 'g' });
    expect(made.goal).toBeNull();
    expect(await getRecord(db, 'task', 'i')).toMatchObject({ kind: 'inbox', done_at: NOW, became: { type: 'project', id: made.id } });
    expect(await finishedTasks(db)).toMatchObject([{ task_id: 'i', title: 'Book flights to Osaka', became_type: 'project', became_id: made.id }]);

    await undo(made, reverse);
    expect(await getRecord(db, 'task', 'i')).toMatchObject({ kind: 'inbox', done_at: null, became: null });
    expect(await finishedTasks(db)).toEqual([]);
    expect(await live('project')).toEqual([]);
    expect(await live('objective')).toEqual(['Travel more']);
  });

  it.each([
    ['practice', { kind: 'practice', title: 'Meditate', goal: null, target_min: 30, per: 'day', keep: false }, 'practice'],
    ['goal', { kind: 'goal', title: 'Make pottery', keep: false }, 'objective'],
  ] as const)('makes a %s the item becomes: closed with a link to it', async (_, home, type) => {
    const { db, make, undo, live } = await inbox();
    const { made, reverse } = await make(home);
    expect(made).toEqual({ type, id: expect.any(String), goal: null });
    expect(await getRecord(db, type, made.id)).toMatchObject({ title: home.title, state: 'active' });
    expect(await getRecord(db, 'task', 'i')).toMatchObject({ done_at: NOW, became: { type, id: made.id } });

    await undo(made, reverse);
    expect(await getRecord(db, 'task', 'i')).toMatchObject({ kind: 'inbox', done_at: null, became: null });
    expect(await live(type)).toEqual(type === 'objective' ? ['Travel more'] : []);
  });

  it('makes a practice with no preferred time under a new goal, and keeps the item open to file next', async () => {
    const { db, make, undo, live } = await inbox();
    const before = await getRecord(db, 'task', 'i');
    const { made, reverse } = await make({ kind: 'practice', title: 'Walk more', goal: { title: 'Health' }, target_min: 20, per: 'week', keep: true });
    expect(await getRecord(db, 'practice', made.id)).toMatchObject({ title: 'Walk more', objective_id: made.goal, target_min: 20, per: 'week', preferred_times: [], state: 'active' });
    expect(await getRecord(db, 'task', 'i')).toEqual(before);

    await undo(made, reverse);
    expect(await live('practice')).toEqual([]);
    expect(await live('objective')).toEqual(['Travel more']);
    expect(await getRecord(db, 'task', 'i')).toEqual(before);
  });

  it('makes a goal and files the item in its new backlog, in one change that undoes exactly', async () => {
    const { db, make, undo, live } = await inbox();
    const before = await getRecord(db, 'task', 'i');
    const { made, reverse } = await make({ kind: 'goal', title: 'See Asia', keep: false, backlog: true });
    expect(made).toEqual({ type: 'objective', id: expect.any(String), goal: null });
    expect(await getRecord(db, 'project', backlogId(made.id))).toMatchObject({ objective_id: made.id, state: 'active' });
    const filed = await getRecord(db, 'task', 'i');
    expect(filed).toMatchObject({ kind: 'project', project_id: backlogId(made.id), milestone_id: null, estimate_min: 45 });
    expect([filed?.done_at ?? null, filed?.became ?? null]).toEqual([null, null]);

    expect(await undo(made, reverse)).toBe(false);
    expect(await live('objective')).toEqual(['Travel more']);
    expect(await live('project')).toEqual([]);
    expect(await getRecord(db, 'task', 'i')).toMatchObject({ kind: 'inbox', title: before!.title, project_id: null, estimate_min: 45 });
  });

  it('keeps a project another device has put tasks in since, with its new goal, and gives back only the item', async () => {
    const { db, clock, make, undo, live } = await inbox();
    const { made, reverse } = await make({ kind: 'project', title: 'Japan trip', goal: { title: 'See Asia' }, ...dates, keep: true });
    await transact(db, clock, (w) => w.create('task', { kind: 'project', project_id: made.id, title: 'Renew the passport' }, 'other'));
    expect(await undo(made, reverse)).toBe(true);
    expect(await live('project')).toEqual(['Japan trip']);
    expect((await live('objective')).sort()).toEqual(['See Asia', 'Travel more']);
    expect((await getRecord(db, 'task', 'i'))?.kind).toBe('inbox');
  });
});

describe('saveTask', () => {
  const picked = async (db: Awaited<ReturnType<typeof setup>>['db']) => (await listRecords(db, 'week_pick')).map((p) => p.week_start).sort();

  it('takes a task out of the weeks before the day it is given, from this week on, and Undo puts them back', async () => {
    const { clock, db } = await setup();
    const undo = await transact(db, clock, (w) => saveTask(w, 't', dayFields('2026-11-11'), clock));
    // Last week's stays as history, and next week's is the day's own.
    expect(await picked(db)).toEqual(['2026-10-26', '2026-11-09']);

    await transact(db, clock, (w) => applyPlanChange(w, undo));
    expect(await picked(db)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09']);
    expect((await getRecord(db, 'week_pick', 'pick:2026-11-02:t'))?.minutes).toBe(60);
    expect((await getRecord(db, 'task', 't'))?.schedule).toBeNull();
  });

  it('leaves this week be for a day in it, days that start in it, a deadline, a repeat, no day or another field', async () => {
    for (const fields of [
      dayFields('2026-11-08'),
      dayFields('2026-11-08', '2026-11-10'),
      dayFields('2026-11-11', null, { deadline: true }),
      { schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-09' }, next_due: '2026-11-09' } as const,
      dayFields(null),
      { title: 'Write the short report' },
    ]) {
      const { clock, db } = await setup();
      await transact(db, clock, (w) => saveTask(w, 't', fields, clock));
      expect(await picked(db), JSON.stringify(fields)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09']);
    }
  });

  it('leaves a week picked for a task that already has a later day when something else is saved', async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => w.set('task', 't', dayFields('2026-11-11')));
    await transact(db, clock, (w) => saveTask(w, 't', { estimate_min: 90 }, clock));
    // Its time range changes and its day is written again as it was.
    await transact(db, clock, (w) => saveTask(w, 't', dayFields('2026-11-11', null, { between: { from: 540, to: 720 } }), clock));
    expect(await picked(db)).toContain('2026-11-02');
    // Its deadline stays with it, so a new day is still only when it's due.
    await transact(db, clock, (w) => w.set('task', 't', { deadline: true, between_from: null, between_to: null }));
    await transact(db, clock, (w) => saveTask(w, 't', { schedule: { type: 'once', from: '2026-11-12', to: null }, next_due: '2026-11-12' }, clock));
    expect(await picked(db)).toContain('2026-11-02');
  });

  it("ends the same on two devices that changed the task's week and its day offline, whichever syncs first", async () => {
    // One gives it a day next week; the other, a minute before or after, changes this week's minutes.
    for (const wall of [Date.parse(NOW) - 60_000, Date.parse(NOW) + 60_000]) {
      const ends = [];
      const minutes = [{ type: 'week_pick' as const, id: 'pick:2026-11-02:t', fields: { minutes: { v: 90, c: formatClock({ wall, counter: 0, device: 'other' }) } } }];
      for (const first of [true, false]) {
        const { clock, db } = await setup();
        if (first) await applyRemote(db, minutes);
        await transact(db, clock, (w) => saveTask(w, 't', dayFields('2026-11-11'), clock));
        if (!first) await applyRemote(db, minutes);
        const pick = await getRecord(db, 'week_pick', 'pick:2026-11-02:t');
        ends.push({ deleted_at: pick?.deleted_at, from: (await getRecord(db, 'task', 't'))?.next_due });
      }
      expect(ends).toEqual([ends[0], ends[0]]);
      expect(ends[0]).toEqual({ deleted_at: NOW, from: '2026-11-11' });
    }
  });
});

describe('shortenEstimate', () => {
  it("takes the minutes off a task's estimate and its plan for the week, with an exact Undo", async () => {
    const { clock, db } = await setup();
    await transact(db, clock, (w) => w.set('task', 't', { estimate_min: 240 }));
    await transact(db, clock, (w) => w.set('week_pick', 'pick:2026-11-02:t', { minutes: 120 }));
    const reverse = await transact(db, clock, (w) => shortenEstimate(w, 't', 30, '2026-11-02'));
    expect(await getRecord(db, 'task', 't')).toMatchObject({ estimate_min: 210 });
    expect(await getRecord(db, 'week_pick', 'pick:2026-11-02:t')).toMatchObject({ minutes: 90 });
    // Other weeks' plans stay as they were.
    expect(await getRecord(db, 'week_pick', 'pick:2026-11-09:t')).toMatchObject({ minutes: 30 });
    await transact(db, clock, (w) => applyPlanChange(w, reverse));
    expect(await getRecord(db, 'task', 't')).toMatchObject({ estimate_min: 240 });
    expect(await getRecord(db, 'week_pick', 'pick:2026-11-02:t')).toMatchObject({ minutes: 120 });

    // Not picked that week, only the estimate changes; and it never goes under a quarter hour.
    await transact(db, clock, (w) => shortenEstimate(w, 't', 300, '2026-11-16'));
    expect(await getRecord(db, 'task', 't')).toMatchObject({ estimate_min: 15 });
  });
});
