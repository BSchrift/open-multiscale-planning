import { describe, expect, it } from 'vitest';
import { fixedClock, formatClock } from './clock';
import { openDb } from './db';
import { applyPlanChange } from './plan';
import type { PlanChange, RecordWrite } from './plan';
import { applyRemote, getRecord, transact } from './records';
import type { Writer } from './records';
import { checkUndo, readWrote } from './undo';
import { nodeSqliteDriver } from '../platform/node-sqlite';

const NOW = '2026-11-04T12:00:00Z';

async function setup() {
  const clock = fixedClock(NOW);
  const db = await openDb(nodeSqliteDriver());
  await transact(db, clock, async (w) => {
    await w.create('project', { title: 'Garden', state: 'active' }, 'p');
    await w.create('task', { kind: 'project', title: 'Paint the fence', project_id: 'p', estimate_min: 60 }, 't');
    const block = (start: string, end: string) => ({ task_id: 't', start, end, tz: 'UTC' });
    await w.create('time_block', block('2026-11-05T09:00:00Z', '2026-11-05T10:00:00Z'), 'soon');
    await w.create('time_block', block('2026-11-06T09:00:00Z', '2026-11-06T10:00:00Z'), 'later');
    await w.create('time_block', block('2026-11-03T09:00:00Z', '2026-11-03T10:00:00Z'), 'missed');
    await w.create('time_block', { ...block('2026-11-04T11:30:00Z', '2026-11-04T12:30:00Z'), started_at: '2026-11-04T11:30:00Z' }, 'running');
    await w.create('week_pick', { week_start: '2026-10-26', task_id: 't', minutes: 60 }, 'last-week');
    await w.create('week_pick', { week_start: '2026-11-02', task_id: 't', minutes: 60 }, 'this-week');
  });
  /** A change made as a screen makes one: its reverse, and what it wrote, read in its own transaction. */
  const change = (writes: RecordWrite[] | ((w: Writer) => Promise<PlanChange>)) =>
    transact(db, clock, async (w) => {
      const reverse = typeof writes === 'function' ? await writes(w) : await applyPlanChange(w, { writes });
      return { reverse, wrote: await readWrote(w.sql, reverse) };
    });
  /** The checks for a change made at NOW. */
  const check = (step: { reverse: PlanChange; wrote: RecordWrite[] }) => transact(db, clock, (w) => checkUndo(w, step.reverse, step.wrote, clock, Date.parse(NOW)));
  /** A write from another device, with a clock after every one here. */
  const remote = (type: string, id: string, fields: Record<string, unknown>) =>
    applyRemote(db, [{ type, id, fields: Object.fromEntries(Object.entries(fields).map(([f, v]) => [f, { v, c: formatClock({ wall: Date.parse(NOW) + 60_000, counter: 0, device: 'phone' }) }])) }]);
  return { clock, db, change, check, remote };
}

/** A new project, made the way Process makes one: its reverse is a tombstone. */
const newProject = (id: string) => async (w: Writer) => {
  await w.create('project', { title: 'Kitchen', state: 'active' }, id);
  return { writes: [{ type: 'project', id, fields: { deleted_at: NOW } }] } satisfies PlanChange;
};

describe('what a change wrote', () => {
  it('reads the values the change left on each field its reverse puts back, and the record’s deleted_at', async () => {
    const { change } = await setup();
    const step = await change([{ type: 'task', id: 't', fields: { done_at: NOW, estimate_min: 30 } }]);
    expect(step.wrote).toEqual([{ type: 'task', id: 't', fields: { done_at: NOW, estimate_min: 30, deleted_at: null } }]);
  });

  it('reads a record the change made as not deleted, and one record written twice once', async () => {
    const { change } = await setup();
    const step = await change(async (w) => {
      const made = await newProject('k')(w);
      const moved = await applyPlanChange(w, { writes: [{ type: 'task', id: 't', fields: { project_id: 'k' } }, { type: 'task', id: 't', fields: { estimate_min: 45 } }] });
      return { writes: [...moved.writes, ...made.writes] };
    });
    expect(step.wrote).toEqual([
      { type: 'task', id: 't', fields: { estimate_min: 45, project_id: 'k', deleted_at: null } },
      { type: 'project', id: 'k', fields: { deleted_at: null } },
    ]);
  });
});

describe('the checks before an undo', () => {
  it('lets a change nothing has touched since be undone, as its exact reverse', async () => {
    const { change, check } = await setup();
    const step = await change([{ type: 'task', id: 't', fields: { done_at: NOW } }]);
    expect(await check(step)).toEqual(step.reverse);
  });

  it('refuses when a field the change wrote has changed since on this device', async () => {
    const { change, check, db, clock } = await setup();
    const step = await change([{ type: 'task', id: 't', fields: { estimate_min: 30 } }]);
    await transact(db, clock, (w) => w.set('task', 't', { estimate_min: 90 }));
    expect(await check(step)).toBe('changed');
  });

  it('refuses when a sync has brought a write to the same field since, and undoes when it wrote another field', async () => {
    const same = await setup();
    const ticked = await same.change([{ type: 'task', id: 't', fields: { done_at: NOW } }]);
    await same.remote('task', 't', { done_at: '2026-11-04T12:01:00Z' });
    expect(await same.check(ticked)).toBe('changed');

    const other = await setup();
    const step = await other.change([{ type: 'task', id: 't', fields: { done_at: NOW } }]);
    await other.remote('task', 't', { title: 'Paint the gate' });
    const checked = await other.check(step);
    expect(checked).toEqual(step.reverse);
    await transact(other.db, other.clock, (w) => applyPlanChange(w, checked as PlanChange));
    const task = await getRecord(other.db, 'task', 't');
    expect(task?.done_at).toBeNull();
    expect(task?.title).toBe('Paint the gate');
  });

  it('refuses when the record has been deleted since, though the change didn’t write deleted_at', async () => {
    const { change, check, remote } = await setup();
    const step = await change([{ type: 'task', id: 't', fields: { done_at: NOW } }]);
    await remote('task', 't', { deleted_at: '2026-11-04T12:01:00Z' });
    expect(await check(step)).toBe('changed');
  });

  it('refuses when retention has removed the record since', async () => {
    const { change, check, db } = await setup();
    const step = await change([{ type: 'task', id: 't', fields: { done_at: NOW } }]);
    await db.run("DELETE FROM records WHERE id = 't'");
    expect(await check(step)).toBe('changed');
  });

  it('refuses to undo making a record that has gained a child since, as a task added to it on another device', async () => {
    const { change, check, remote } = await setup();
    const step = await change(newProject('k'));
    await remote('task', 'phone-task', { kind: 'project', title: 'Tile the floor', project_id: 'k' });
    expect(await check(step)).toBe('changed');
  });

  it('undoes making a record whose children it made too, or whose only child since is deleted', async () => {
    const { change, check, remote } = await setup();
    const step = await change(async (w) => {
      const made = await newProject('k')(w);
      await w.create('task', { kind: 'project', title: 'Tile the floor', project_id: 'k' }, 'tile');
      return { writes: [{ type: 'task', id: 'tile', fields: { deleted_at: NOW } }, ...made.writes] };
    });
    await remote('task', 'gone', { kind: 'project', title: 'Grout', project_id: 'k', deleted_at: NOW });
    expect(await check(step)).toEqual(step.reverse);
  });

  it('undoes making a record whose child the same undo moves back elsewhere, as a note made an Inbox item with its photo', async () => {
    const { change, check, db, clock } = await setup();
    await transact(db, clock, async (w) => {
      await w.create('memo', { title: 'Bike lock' }, 'm');
      await w.create('attachment', { memo_id: 'm', kind: 'link', name: 'Shop', url: 'https://shop.example.test' }, 'a');
    });
    const step = await change(async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Bike lock' }, 'k');
      const moved = await applyPlanChange(w, { writes: [{ type: 'attachment', id: 'a', fields: { task_id: 'k', memo_id: null } }] });
      return { writes: [...moved.writes, { type: 'task', id: 'k', fields: { deleted_at: NOW } }] };
    });
    expect(await check(step)).toEqual(step.reverse);
  });

  it('refuses to put a block back into time that has gone by', async () => {
    const { change, check, clock } = await setup();
    const step = await change([{ type: 'time_block', id: 'soon', fields: { start: '2026-11-07T09:00:00Z', end: '2026-11-07T10:00:00Z' } }]);
    expect(await check(step)).toEqual(step.reverse);
    clock.set('2026-11-05T09:30:00Z');
    expect(await check(step)).toBe('past');
  });

  it('leaves out blocks that have started or passed since, as an untick does, and undoes the rest', async () => {
    const { change, check, clock } = await setup();
    const step = await change([
      { type: 'task', id: 't', fields: { done_at: NOW } },
      { type: 'time_block', id: 'soon', fields: { cancelled: true } },
      { type: 'time_block', id: 'later', fields: { cancelled: true } },
    ]);
    clock.set('2026-11-05T09:30:00Z');
    expect(await check(step)).toEqual({ writes: step.reverse.writes.filter((r) => r.id !== 'soon') });
  });

  it('leaves out a block that has started since', async () => {
    const { change, check, db, clock } = await setup();
    const step = await change([
      { type: 'task', id: 't', fields: { done_at: NOW } },
      { type: 'time_block', id: 'later', fields: { cancelled: true } },
    ]);
    clock.set('2026-11-04T12:00:05Z');
    await transact(db, clock, (w) => w.set('time_block', 'later', { started_at: '2026-11-04T12:00:04Z' }));
    expect(await check(step)).toEqual({ writes: step.reverse.writes.filter((r) => r.id !== 'later') });
  });

  it('puts back blocks that had already passed or started when the change was made, as answering a missed block or a pause', async () => {
    const { change, check, clock } = await setup();
    const answered = await change([
      { type: 'task', id: 't', fields: { done_at: NOW } },
      { type: 'time_block', id: 'missed', fields: { cancelled: true } },
      { type: 'time_block', id: 'running', fields: { paused_at: NOW } },
    ]);
    clock.set('2026-11-04T12:00:05Z');
    expect(await check(answered)).toEqual(answered.reverse);
  });

  it('puts a block back at a time that had already gone by when it was moved', async () => {
    const { change, check, clock } = await setup();
    const step = await change([{ type: 'time_block', id: 'missed', fields: { start: '2026-11-06T09:00:00Z', end: '2026-11-06T10:00:00Z' } }]);
    clock.set('2026-11-04T12:00:05Z');
    expect(await check(step)).toEqual(step.reverse);
  });

  it('leaves out a pick of a week that has ended since, and puts back one of a week already over', async () => {
    const { change, check, clock } = await setup();
    const step = await change([
      { type: 'week_pick', id: 'last-week', fields: { deleted_at: NOW } },
      { type: 'week_pick', id: 'this-week', fields: { deleted_at: NOW } },
    ]);
    clock.set('2026-11-04T12:00:05Z');
    expect(await check(step)).toEqual(step.reverse);
    clock.set('2026-11-10T12:00:00Z');
    expect(await check(step)).toEqual({ writes: step.reverse.writes.filter((r) => r.id !== 'this-week') });
  });

  it('refuses as gone by when every write it would undo is to time that has gone by', async () => {
    const { change, check, clock } = await setup();
    const step = await change([{ type: 'time_block', id: 'soon', fields: { deleted_at: NOW } }]);
    clock.set('2026-11-05T09:30:00Z');
    expect(await check(step)).toBe('past');
  });
});
