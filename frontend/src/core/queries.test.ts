import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import initSqlJs from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { nodeSqliteDriver, openTestDb } from '../platform/node-sqlite';
import { sqliteWasmDriver } from '../platform/sqlite-wasm-driver';
import { sqlJsDriver } from '../platform/sqljs-driver';
import { INDEXES, openDb, refreshStatistics } from './db';
import type { Db } from './db';
import {
  blockRow,
  blocksInRange,
  completionsSince,
  deletedNotes,
  doneCompletions,
  doneTasks,
  finishedCount,
  finishedTasks,
  goalChanges,
  inboxCount,
  datedFirst,
  inboxTasks,
  metMilestones,
  needsNewTime,
  notesForDay,
  notesList,
  oneOffTasks,
  placedMinutes,
  projectTasks,
  tagCounts,
  tagList,
  tasksOfProject,
} from './queries';
import { addRecord, planProblems, queryFailures, seedLarge } from './queries-testing';
import { outcomeId } from './records';

const add = addRecord;

async function seedSmall(db: Db) {
  await db.transaction(async (tx) => {
    await add(tx, 'p1', 'project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' });
    await add(tx, 'p2', 'project', { title: 'Learn to bake bread', state: 'active', start: '2026-10-01', end: '2027-02-01' });
    await add(tx, 'p3', 'project', { title: 'Build a shed', state: 'active', start: '2026-10-01', end: '2026-11-20' });
    await add(tx, 'p4', 'project', { title: 'Plant a hedge', state: 'paused', start: '2026-10-01', end: '2026-12-01' });
    await add(tx, 'm1', 'milestone', { project_id: 'p1', title: 'Gather sources', due: '2026-10-18' });
    await add(tx, 'm2', 'milestone', { project_id: 'p1', title: 'First draft', due: '2026-11-09', stretch: '2026-11-01' });
    await add(tx, 'm3', 'milestone', { project_id: 'p2', title: 'Done early', due: '2026-09-01', met_at: '2026-09-01T10:00:00Z' });
    await add(tx, 'm4', 'milestone', { project_id: 'p2', title: 'First loaf', due: '2026-11-21' });
    await add(tx, 'm5', 'milestone', { project_id: 'p1', title: 'Undated in plan', stretch: '2026-11-01' });
    await add(tx, 't1', 'task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Read papers', estimate_min: 120, remaining_min: 120, order: 1 });
    await add(tx, 't2', 'task', { kind: 'project', project_id: 'p1', milestone_id: 'm2', title: 'Outline', estimate_min: 240, remaining_min: 240, order: 1 });
    await add(tx, 't3', 'task', { kind: 'project', project_id: 'p1', title: 'No milestone', estimate_min: 60, remaining_min: 60, order: 1 });
    await add(tx, 't4', 'task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 60, remaining_min: 60, order: 1 });
    await add(tx, 't5', 'task', { kind: 'inbox', title: 'Water the plants', order: 1 });
    await add(tx, 't6', 'task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Old', done_at: '2026-10-01T10:00:00Z' });
    await add(tx, 't7', 'task', { kind: 'one_off', title: 'Clean the windows', estimate_min: 60, order: 2 });
    await add(tx, 't8', 'task', { kind: 'one_off', title: 'Done last month', done_at: '2026-10-01T10:00:00Z' });
    await add(tx, 't9', 'task', { kind: 'one_off', title: 'Deleted since', done_at: '2026-10-02T10:00:00Z', deleted_at: '2026-10-03T10:00:00Z' });
    await add(tx, 'w1', 'week_pick', { week_start: '2026-11-02', task_id: 't1', minutes: 120 });
    await add(tx, 'w2', 'week_pick', { week_start: '2026-11-02', task_id: 't4', minutes: 60 });
    await add(tx, 'w3', 'week_pick', { week_start: '2026-11-02', task_id: 't2', minutes: 60, deleted_at: '2026-11-01T00:00:00Z' });
    await add(tx, 'w4', 'week_pick', { week_start: '2026-10-26', task_id: 't2', minutes: 60 });
    await add(tx, 'pr1', 'practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' });
    await add(tx, 'b1', 'time_block', { task_id: 't1', start: '2026-11-02T17:00:00Z', end: '2026-11-02T19:00:00Z' });
    await add(tx, 'b2', 'time_block', { practice_id: 'pr1', start: '2026-11-02T20:00:00Z', end: '2026-11-02T20:30:00Z' });
    await add(tx, 'b3', 'time_block', { task_id: 't2', start: '2026-10-29T17:00:00Z', end: '2026-10-29T18:00:00Z' });
    await add(tx, outcomeId('b3'), 'block_outcome', { result: 'partly', remaining_min: 30, logged_min: 30 });
    await add(tx, 'b4', 'time_block', { task_id: 't4', start: '2026-11-03T17:00:00Z', end: '2026-11-03T18:00:00Z', cancelled: true });
    await add(tx, 'b5', 'time_block', { task_id: 't7', start: '2026-11-04T17:00:00Z', end: '2026-11-04T18:00:00Z' });
    // The Inbox item's, next week: one taken off the calendar, then the two still on it.
    await add(tx, 'b6', 'time_block', { task_id: 't5', start: '2026-11-09T17:00:00Z', end: '2026-11-09T18:00:00Z', cancelled: true });
    await add(tx, 'b7', 'time_block', { task_id: 't5', start: '2026-11-11T17:00:00Z', end: '2026-11-11T18:00:00Z' });
    await add(tx, 'b8', 'time_block', { task_id: 't5', start: '2026-11-10T17:00:00Z', end: '2026-11-10T18:00:00Z' });
    await add(tx, 'c1', 'task_completion', { task_id: 't7', done_at: '2026-10-20T10:00:00Z' });
    await add(tx, 'c2', 'task_completion', { task_id: 't7', done_at: '2026-09-20T10:00:00Z', deleted_at: '2026-09-21T10:00:00Z' });
  });
}

const week = { from_utc: '2026-11-02T05:00:00Z', to_utc: '2026-11-09T05:00:00Z' };

function answers(open: () => Promise<Db>) {
  let db: Db;
  beforeAll(async () => {
    db = await open();
    await seedSmall(db);
  });

  it('inbox and its count share one filter', async () => {
    expect((await inboxTasks(db)).map((r) => r.title)).toEqual(['Water the plants']);
    expect(await inboxCount(db)).toBe(1);
  });

  it('an Inbox row carries the time of its first block still on the calendar, which hold to create gives it', async () => {
    expect(await inboxTasks(db)).toMatchObject([{ id: 't5', block_start: '2026-11-10T17:00:00Z', block_end: '2026-11-10T18:00:00Z' }]);
  });

  it('blocks in a range, with outcome and kind, skipping cancelled', async () => {
    const rows = await blocksInRange(db, week);
    expect(rows.map((r) => r.title)).toEqual(['Read papers', 'Piano practice', 'Clean the windows']);
    expect(rows.map((r) => r.task_kind)).toEqual(['project', null, 'one_off']);
    const last = await blocksInRange(db, { from_utc: '2026-10-26T05:00:00Z', to_utc: '2026-11-02T05:00:00Z' });
    expect(last[0]!.result).toBe('partly');
  });

  it('one block by its id, as the range has it, and none once it is off the calendar', async () => {
    const [, piano] = await blocksInRange(db, week);
    expect(await blockRow(db, 'b2')).toEqual(piano);
    expect((await blockRow(db, 'b3'))?.result).toBe('partly');
    expect(await blockRow(db, 'b4')).toBeUndefined();
    expect(await blockRow(db, 'nothing')).toBeUndefined();
  });

  it('placed time counts only what wasn’t picked, and only what is still to come', async () => {
    expect(await placedMinutes(db, { ...week, week_start: '2026-11-02', now: week.from_utc })).toBe(90);
    // Halfway through the 30 minute practice session.
    expect(await placedMinutes(db, { ...week, week_start: '2026-11-02', now: '2026-11-02T20:15:00Z' })).toBe(75);
  });

  it('queue is work answered partly or not, open, with no later block', async () => {
    const rows = await needsNewTime(db);
    expect(rows.map((r) => [r.title, r.result, r.remaining_min, r.block_id])).toEqual([['Outline', 'partly', 30, 'b3']]);
  });

  it('finished tasks, ten at a time or every one, with what a search finds them by', async () => {
    expect((await finishedTasks(db)).map((r) => [r.id, r.notes, r.tags])).toEqual([['c1', null, []]]);
    expect((await finishedTasks(db, { limit: -1 })).map((r) => r.id)).toEqual(['c1']);
    expect(await finishedTasks(db, { offset: 10 })).toEqual([]);
    expect(await finishedCount(db)).toBe(1);
  });

  it('one offs to list today, as whole records, and completions since a time', async () => {
    const tasks = await oneOffTasks(db, { since: '2026-10-02T05:00:00Z', this_week: '2026-10-19', now: '2026-10-21T15:00:00Z' });
    expect(tasks.map((t) => t.title)).toEqual(['Paint the fence', 'Clean the windows']);
    expect(tasks[0]).toMatchObject({ id: 't4', kind: 'one_off', estimate_min: 60 });
    expect((await oneOffTasks(db, { since: '2026-09-30T05:00:00Z', this_week: '2026-10-19', now: '2026-10-21T15:00:00Z' })).map((t) => t.id)).toContain('t8');
    expect((await completionsSince(db, { since: '2026-10-01T00:00:00Z' })).map((c) => c.id)).toEqual(['c1']);
    expect(await completionsSince(db, { since: '2026-10-21T00:00:00Z' })).toEqual([]);
  });

  it('finishes, completions and milestones done in a range, a deleted task’s finish too, and one project’s tasks', async () => {
    const october = { from_utc: '2026-10-01T05:00:00Z', to_utc: '2026-10-21T05:00:00Z' };
    expect((await doneTasks(db, october)).map((t) => t.id).sort()).toEqual(['t6', 't8', 't9']);
    expect((await doneTasks(db, october)).find((t) => t.id === 't9')).toMatchObject({ title: 'Deleted since', deleted_at: '2026-10-03T10:00:00Z' });
    expect(await doneTasks(db, week)).toEqual([]);
    expect((await doneCompletions(db, october)).map((c) => c.id)).toEqual(['c1']);
    expect((await doneCompletions(db, { from_utc: '2026-09-01T00:00:00Z', to_utc: '2026-10-01T00:00:00Z' })).map((c) => c.id)).toEqual([]);
    expect((await metMilestones(db, { from_utc: '2026-09-01T00:00:00Z', to_utc: '2026-09-02T00:00:00Z' })).map((m) => [m.id, m.title])).toEqual([['m3', 'Done early']]);
    expect((await tasksOfProject(db, 'p1')).map((t) => t.id).sort()).toEqual(['t1', 't2', 't3', 't6']);
  });

  it('tasks of active and paused projects, done ones too, as whole records', async () => {
    const tasks = await projectTasks(db);
    expect(tasks.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't6']);
    expect(tasks[0]).toMatchObject({ project_id: 'p1', milestone_id: 'm1', title: 'Read papers', estimate_min: 120 });
  });
}

describe('when each goal last changed', () => {
  it('is the newest field write to the goal or anything under it, on any device, but not an answer to Still a goal?', async () => {
    const db = await openTestDb();
    const at = (day: number) => `${String(Date.parse(`2026-10-${String(day).padStart(2, '0')}T12:00:00Z`))}-000000-dev`;
    await db.transaction(async (tx) => {
      await add(tx, 'g1', 'objective', { title: 'Learn to bake bread', state: 'active' }, at(1));
      await add(tx, 'p1', 'project', { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'dropped' }, at(2));
      await add(tx, 'm1', 'milestone', { project_id: 'p1', title: 'Make a starter' }, at(3));
      await add(tx, 't1', 'task', { kind: 'project', project_id: 'p1', title: 'Buy flour' }, at(4));
      await add(tx, 'b1', 'time_block', { task_id: 't1', start: '2026-10-05T15:00:00Z', end: '2026-10-05T16:00:00Z' }, at(5));
      await add(tx, outcomeId('b1'), 'block_outcome', { result: 'done' }, at(9));
      await add(tx, 'g2', 'objective', { title: 'Run a 10k', state: 'active' }, at(1));
      await add(tx, 'pr1', 'practice', { objective_id: 'g2', title: 'Stretch', state: 'active' }, at(2));
      await add(tx, 'b2', 'time_block', { practice_id: 'pr1', start: '2026-10-06T15:00:00Z', end: '2026-10-06T16:00:00Z' }, at(7));
      await add(tx, 'g3', 'objective', { title: 'Write a novel', state: 'active' }, at(3));
      await add(tx, 'c1', 'task_completion', { task_id: 't1', done_at: '2026-10-08T10:00:00Z' }, at(8));
      await add(tx, 't2', 'task', { kind: 'one_off', title: 'Paint the fence' }, at(20));
    });
    // Answering Still a goal? writes the goal's state, which isn't a change to the goal.
    await db.run('UPDATE records SET clocks = json_set(clocks, \'$.state\', :c, \'$.not_now_until\', :c) WHERE id = \'g3\'', { c: at(25) });
    expect(await goalChanges(db)).toEqual({ g1: Date.parse('2026-10-09T12:00:00Z'), g2: Date.parse('2026-10-07T12:00:00Z'), g3: Date.parse('2026-10-03T12:00:00Z') });
  });

  it('leaves out the expiry that archiving a goal, or undoing that, writes with its state', async () => {
    const db = await openTestDb();
    const at = (day: number) => `${String(Date.parse(`2026-10-${String(day).padStart(2, '0')}T12:00:00Z`))}-000000-dev`;
    await db.transaction(async (tx) => {
      await add(tx, 'g1', 'objective', { title: 'Learn Spanish', state: 'active' }, at(3));
    });
    await db.run('UPDATE records SET clocks = json_set(clocks, \'$.state\', :c, \'$.expires_at\', :c) WHERE id = \'g1\'', { c: at(25) });
    expect(await goalChanges(db)).toEqual({ g1: Date.parse('2026-10-03T12:00:00Z') });
  });

  it('leaves out a goal with no change but its answer to Still a goal?', async () => {
    const db = await openTestDb();
    const at = (day: number) => `${String(Date.parse(`2026-10-${String(day).padStart(2, '0')}T12:00:00Z`))}-000000-dev`;
    await db.transaction(async (tx) => {
      await add(tx, 'g1', 'objective', { title: 'Learn Spanish', state: 'active' }, at(3));
    });
    await db.run('UPDATE records SET clocks = json_object(\'state\', :c, \'expires_at\', :c) WHERE id = \'g1\'', { c: at(25) });
    expect(await goalChanges(db)).toEqual({});
  });
});

describe('query answers on node:sqlite', () => {
  answers(() => openTestDb());
});

describe('the queue and repeating one offs', () => {
  it('leaves out an occurrence finished since its block began, and brings it back if unticked', async () => {
    const db = await openTestDb();
    const weekly = { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-05' };
    await db.transaction(async (tx) => {
      await add(tx, 'r', 'task', { kind: 'one_off', title: 'Water the plants', schedule: weekly, next_due: '2026-11-02' });
      await add(tx, 'b', 'time_block', { task_id: 'r', start: '2026-11-02T08:00:00Z', end: '2026-11-02T08:30:00Z' });
      await add(tx, outcomeId('b'), 'block_outcome', { result: 'not' });
      await add(tx, 'before', 'task_completion', { task_id: 'r', done_at: '2026-10-26T18:00:00Z' });
    });
    expect((await needsNewTime(db)).map((r) => r.block_id)).toEqual(['b']);

    await db.transaction((tx) => add(tx, 'ticked', 'task_completion', { task_id: 'r', done_at: '2026-11-02T18:00:00Z' }));
    expect(await needsNewTime(db)).toEqual([]);

    await db.run(`UPDATE records SET data = json_set(data, '$.deleted_at', '2026-11-02T18:05:00Z') WHERE id = 'ticked'`);
    expect((await needsNewTime(db)).map((r) => r.block_id)).toEqual(['b']);
  });

  it('leaves out an occurrence whose row was dropped, and brings it back once that is undone', async () => {
    const db = await openTestDb();
    const weekly = { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-05' };
    await db.transaction(async (tx) => {
      await add(tx, 'r', 'task', { kind: 'one_off', title: 'Water the plants', schedule: weekly, next_due: '2026-11-09' });
      await add(tx, 'b', 'time_block', { task_id: 'r', start: '2026-11-02T08:00:00Z', end: '2026-11-02T08:30:00Z' });
      await add(tx, outcomeId('b'), 'block_outcome', { result: 'not', dropped_at: '2026-11-02T18:00:00Z' });
    });
    expect(await needsNewTime(db)).toEqual([]);

    await db.run(`UPDATE records SET data = json_set(data, '$.dropped_at', NULL) WHERE id = :id`, { id: outcomeId('b') });
    expect((await needsNewTime(db)).map((r) => r.block_id)).toEqual(['b']);
  });
});

describe('query answers on sql.js', () => {
  answers(async () => openDb(sqlJsDriver(new (await initSqlJs()).Database())));
});

describe('query answers on SQLite Wasm', () => {
  answers(async () => openDb(sqliteWasmDriver(new (await sqlite3InitModule()).oo1.DB(':memory:'))));
});

// Tags are a list, but a record can hold a value that isn't one: an encrypted space's ciphertext, as an app from before
// spaces pulls it. json_each on a string fails the whole query with malformed JSON, so no query may meet one.
function tagged(open: () => Promise<Db>) {
  let db: Db;
  const sealed = 'e1.ZXJyYW5kcw';
  beforeAll(async () => {
    db = await open();
    await db.transaction(async (tx) => {
      await add(tx, 'i1', 'task', { kind: 'inbox', title: 'Buy a bike lock', order: 1, tags: ['errands', 'bikes'] });
      await add(tx, 'i2', 'task', { kind: 'inbox', title: 'Sealed', order: 2, tags: sealed });
      await add(tx, 'i3', 'task', { kind: 'inbox', title: 'Untagged', order: 3 });
      await add(tx, 'o1', 'task', { kind: 'one_off', title: 'Sealed and done', done_at: '2026-11-03T10:00:00Z', tags: sealed });
      await add(tx, 'c1', 'task_completion', { task_id: 'o1', done_at: '2026-11-03T10:00:00Z' });
      await add(tx, 'n1', 'memo', { title: 'Gift ideas', saved_on: '2026-11-03', show_on: '2026-11-04', tags: ['gifts', 'café'] });
      await add(tx, 'n2', 'memo', { title: 'Sealed note', saved_on: '2026-11-02', show_on: '2026-11-04', tags: sealed });
      await add(tx, 'n3', 'memo', { title: 'Deleted note', saved_on: '2026-11-01', deleted_at: '2026-11-03T10:00:00Z', tags: ['errands'] });
    });
  });

  it('reads tags in the task and memo views only as a list, and NULL for anything else', async () => {
    expect(await db.all('SELECT id, tags FROM task ORDER BY id')).toEqual([
      { id: 'i1', tags: '["errands","bikes"]' },
      { id: 'i2', tags: null },
      { id: 'i3', tags: null },
      { id: 'o1', tags: null },
    ]);
    expect(await db.all('SELECT id, tags FROM memo ORDER BY id')).toEqual([
      { id: 'n1', tags: '["gifts","café"]' },
      { id: 'n2', tags: null },
      { id: 'n3', tags: '["errands"]' },
    ]);
  });

  it('gives Inbox rows and note rows their tags, and none for a value that is not a list', async () => {
    expect((await inboxTasks(db)).map((r) => [r.id, r.tags])).toEqual([
      ['i1', ['errands', 'bikes']],
      ['i2', []],
      ['i3', []],
    ]);
    expect((await notesList(db)).map((n) => [n.id, n.tags])).toEqual([
      ['n1', ['gifts', 'café']],
      ['n2', []],
    ]);
    expect((await notesForDay(db, '2026-11-04')).map((n) => n.tags)).toEqual([['gifts', 'café'], []]);
    expect((await deletedNotes(db)).map((n) => n.tags)).toEqual([['errands']]);
  });

  it('lists the tags on live records, past a value that is not a list', async () => {
    expect(await tagList(db)).toEqual([
      { tag: 'bikes', n: 1 },
      { tag: 'café', n: 1 },
      { tag: 'errands', n: 1 },
      { tag: 'gifts', n: 1 },
    ]);
  });

  it("counts each tag's live tasks and notes apart, for Settings, past a value that is not a list", async () => {
    await db.transaction((tx) => add(tx, 'o2', 'task', { kind: 'one_off', title: 'Done and tagged', done_at: '2026-11-03T10:00:00Z', tags: ['errands', 'gifts'] }));
    expect(await tagCounts(db)).toEqual([
      { tag: 'bikes', tasks: 1, notes: 0 },
      { tag: 'café', tasks: 0, notes: 1 },
      { tag: 'errands', tasks: 2, notes: 0 },
      { tag: 'gifts', tasks: 1, notes: 1 },
    ]);
    await db.transaction((tx) => tx.run("DELETE FROM records WHERE id = 'o2'"));
  });

  it('runs every query without failing on a record whose tags are ciphertext', async () => {
    expect(await queryFailures(db)).toEqual([]);
    expect((await finishedTasks(db)).map((r) => r.task_id)).toEqual(['o1']);
  });

  it('finds no finished task by a tag in ciphertext, and fails on none, with one tag or any or all of two', async () => {
    for (const filter of [{ tags: ['errands'], match: 'any' }, { tags: ['errands', 'bikes'], match: 'any' }, { tags: ['errands', 'bikes'], match: 'all' }] as const) {
      const tags = { tags: [...filter.tags], match: filter.match };
      expect(await finishedTasks(db, { tags })).toEqual([]);
      expect(await finishedCount(db, { tags })).toBe(0);
    }
  });
}

describe('finished tasks by tag', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openTestDb();
    await db.transaction(async (tx) => {
      const done = (id: string, title: string, at: string, tags?: unknown) => add(tx, id, 'task', { kind: 'one_off', title, done_at: at, ...(tags === undefined ? {} : { tags }) });
      await done('o1', 'Return the library books', '2026-11-03T10:00:00Z', ['errands', 'town']);
      await done('o2', 'Pick up the dry cleaning', '2026-11-04T10:00:00Z', ['errands']);
      await done('o3', 'Call the plumber', '2026-11-05T10:00:00Z', ['calls', 'town']);
      await done('o4', 'Read the article', '2026-11-06T10:00:00Z');
      for (const [c, task, at] of [['c1', 'o1', '2026-11-03'], ['c2', 'o2', '2026-11-04'], ['c3', 'o3', '2026-11-05'], ['c4', 'o4', '2026-11-06'], ['c5', 'o1', '2026-11-07']]) {
        await add(tx, c!, 'task_completion', { task_id: task, done_at: `${at}T10:00:00Z` });
      }
    });
  });
  const ids = async (tags: string[], match: 'any' | 'all', limit?: number) => (await finishedTasks(db, { limit, tags: { tags, match } })).map((r) => r.id);

  it('keeps those whose task has the tag, newest first, and counts them', async () => {
    expect(await ids(['errands'], 'any')).toEqual(['c5', 'c2', 'c1']);
    expect(await finishedCount(db, { tags: { tags: ['errands'], match: 'any' } })).toBe(3);
  });

  it('keeps those with any of two tags, or with both under All', async () => {
    expect(await ids(['errands', 'calls'], 'any')).toEqual(['c5', 'c3', 'c2', 'c1']);
    expect(await ids(['errands', 'town'], 'all')).toEqual(['c5', 'c1']);
    expect(await finishedCount(db, { tags: { tags: ['errands', 'town'], match: 'all' } })).toBe(2);
  });

  it('reads every one with the tags for a search, and no tags as every one', async () => {
    expect(await ids(['town'], 'any', -1)).toEqual(['c5', 'c3', 'c1']);
    expect((await finishedTasks(db, { tags: null })).map((r) => r.id)).toEqual(['c5', 'c4', 'c3', 'c2', 'c1']);
    expect(await finishedCount(db, { tags: { tags: [], match: 'any' } })).toBe(5);
  });
});

describe('tags on node:sqlite', () => {
  tagged(() => openTestDb());
});

describe('tags on sql.js', () => {
  tagged(async () => openDb(sqlJsDriver(new (await initSqlJs()).Database())));
});

describe('tags on SQLite Wasm', () => {
  tagged(async () => openDb(sqliteWasmDriver(new (await sqlite3InitModule()).oo1.DB(':memory:'))));
});

describe('Inbox rows with a day', () => {
  it('carry their day, deadline and time range, and list first, by day then start, the rest in their order', async () => {
    const db = await openDb(nodeSqliteDriver());
    const on = (from: string) => ({ schedule: { type: 'once', from }, next_due: from });
    await db.transaction(async (tx) => {
      await add(tx, 'i1', 'task', { kind: 'inbox', title: 'No day', order: 1 });
      await add(tx, 'i2', 'task', { kind: 'inbox', title: 'Buy a birthday card', order: 2, deadline: true, ...on('2026-12-11') });
      await add(tx, 'i3', 'task', { kind: 'inbox', title: 'Book a haircut', order: 3, ...on('2026-12-09') });
      await add(tx, 'i4', 'task', { kind: 'inbox', title: 'Pick up the parcel', order: 4, between_from: 900, between_to: 1020, ...on('2026-12-09') });
      await add(tx, 'i5', 'task', { kind: 'inbox', title: 'Sealed', order: 5, schedule: 'e1.ZXJyYW5kcw' });
    });
    expect((await inboxTasks(db)).map((r) => r.id)).toEqual(['i1', 'i2', 'i3', 'i4', 'i5']);
    const rows = datedFirst(await inboxTasks(db));
    expect(rows.map((r) => r.id)).toEqual(['i4', 'i3', 'i2', 'i1', 'i5']);
    expect(rows[0]).toMatchObject({ schedule: { type: 'once', from: '2026-12-09' }, between_from: 900, between_to: 1020 });
    expect(rows[2]).toMatchObject({ deadline: true });
    expect(rows[4]!.schedule).toBeNull();
  });
});

function plans(open: () => Promise<Db>) {
  let db: Db;
  beforeAll(async () => {
    db = await open();
    await seedLarge(db);
    await refreshStatistics(db);
  }, 120_000);

  it('every query uses its indexes, never scans, and runs on large data', async () => {
    expect(await planProblems(db)).toEqual([]);
  });
}

describe('query plans on node:sqlite', () => {
  plans(() => openTestDb());
});

describe('query plans on sql.js', () => {
  plans(async () => openDb(sqlJsDriver(new (await initSqlJs()).Database())));
});

describe('query plans on SQLite Wasm', () => {
  plans(async () => openDb(sqliteWasmDriver(new (await sqlite3InitModule()).oo1.DB(':memory:'))));
});

describe('query plans on an install from before the indexes made at open', () => {
  it('uses them as soon as an open has made them', async () => {
    const driver = nodeSqliteDriver();
    const db = await openDb(driver);
    await seedLarge(db);
    for (const name of Object.keys(INDEXES)) await db.run(`DROP INDEX ${name}`);
    await refreshStatistics(db);
    expect(await planProblems(db)).not.toEqual([]);
    expect(await planProblems(await openDb(driver))).toEqual([]);
  }, 120_000);
});
