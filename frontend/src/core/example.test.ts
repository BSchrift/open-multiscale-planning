import { expect, it } from 'vitest';
import { fixedClock } from './clock';
import type { Db } from './db';
import { exampleProject, isExample, makeExample, sparingExample, unmakeExample } from './example';
import { applyPlanChange } from './plan';
import { getRecord, listRecords, transact } from './records';
import type { Writer } from './records';
import { checkUndo, recorded } from './undo';
import type { Recorded } from './undo';
import { openTestDb } from '../platform/node-sqlite';
import { loadProcess } from '../ui/screens/process/data';

const clock = fixedClock('2026-11-02T15:00:00Z');
const plan = exampleProject(clock, '2026-12-31');
const offered = async (db: Db, tutorial = true) => (await loadProcess(db, clock, undefined, tutorial)).groups.flatMap((g) => g.dests.map((d) => ({ title: d.title, unmade: !!d.unmade })));

/** Puts a new task in Example project as Process does, in one change with one Undo. */
async function choose(db: Db, title: string): Promise<Recorded & { task: string; project: string }> {
  const task = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title }));
  let project = '';
  const change = await transact(db, clock, async (w) => {
    const example = await makeExample(w, plan);
    project = example.id;
    const { writes } = await applyPlanChange(w, { writes: [{ type: 'task', id: task, fields: { kind: 'project', project_id: project } }] });
    return recorded(w.sql, { writes: [...writes, ...(example.made ? [unmakeExample(project, '2026-11-02T15:00:00Z')] : [])] });
  });
  return { ...change, task, project };
}
/** Undone on the card, and from the undo history once Process has closed, which refuses a change it can't undo whole. */
const undone: Record<string, (db: Db, change: Recorded) => Promise<boolean>> = {
  'on the card': (db, { reverse }) => transact(db, clock, async (w) => !!(await applyPlanChange(w, await sparingExample(w.sql, reverse)))),
  'from the undo history': (db, { reverse, wrote }) =>
    transact(db, clock, async (w) => {
      const checked = await checkUndo(w, reverse, wrote, clock, clock.now());
      return typeof checked !== 'string' && !!(await applyPlanChange(w, checked));
    }),
};
const live = async (db: Db) => (await listRecords(db, 'project')).map((p) => p.title);

it('is a row, and no record, while the tutorial is on and there is no project', async () => {
  const db = await openTestDb();
  expect(await offered(db)).toEqual([{ title: 'Example project', unmade: true }]);
  expect(await offered(db, false)).toEqual([]);
  expect(await listRecords(db, 'project')).toEqual([]);
});

it('goes once there is a project, whatever has become of it', async () => {
  for (const state of ['active', 'paused', 'finished'] as const) {
    const db = await openTestDb();
    await transact(db, clock, async (w) => void (await w.create('project', { title: 'Paint the kitchen', state, start: '2026-11-02', end: '2026-12-31' })));
    expect((await offered(db)).map((d) => d.title)).not.toContain('Example project');
  }
});

it('has an id no other device has, so making it here writes over nothing there', () => {
  expect(isExample(plan.project.id)).toBe(true);
  expect(plan.project.id.length).toBeGreaterThan('example-'.length + 30);
});

it.each(Object.keys(undone))('is made with what goes in it, and one Undo %s takes back both, to be chosen again', async (how) => {
  const db = await openTestDb();
  const first = await choose(db, 'Choose a paint color');
  expect(await listRecords(db, 'project')).toMatchObject([{ id: first.project, title: 'Example project', state: 'active', start: '2026-11-02', end: '2026-12-31' }]);
  // Nothing in it that nobody put there.
  for (const type of ['milestone', 'time_block', 'week_pick', 'objective'] as const) expect(await listRecords(db, type)).toEqual([]);
  expect(await offered(db)).toEqual([{ title: 'Example project', unmade: false }]);
  expect(await undone[how]!(db, first)).toBe(true);
  expect(await offered(db)).toEqual([{ title: 'Example project', unmade: true }]);
  expect(await getRecord(db, 'task', first.task)).toMatchObject({ kind: 'inbox' });
  await choose(db, 'Call the plumber');
  expect(await offered(db)).toEqual([{ title: 'Example project', unmade: false }]);
});

it.each(Object.keys(undone))('uses one another device made, as it is by now, and Undo %s takes back only what went in it', async (how) => {
  const db = await openTestDb();
  // It came as the menu was open, after it was offered here.
  await transact(db, clock, async (w) => {
    await w.create('project', { title: 'Repaint the hall', state: 'active', start: '2026-10-01', end: '2027-01-31' }, 'example-from-the-phone');
    await w.create('task', { kind: 'project', project_id: 'example-from-the-phone', title: 'Buy brushes' });
  });
  const change = await choose(db, 'Choose a paint color');
  expect(change.project).toBe('example-from-the-phone');
  expect(await listRecords(db, 'project')).toMatchObject([{ title: 'Repaint the hall', start: '2026-10-01', end: '2027-01-31' }]);
  expect(await undone[how]!(db, change)).toBe(true);
  expect(await live(db)).toEqual(['Repaint the hall']);
  expect((await listRecords(db, 'task')).map((t) => [t.title, t.kind])).toEqual([['Buy brushes', 'project'], ['Choose a paint color', 'inbox']]);
});

it.each(Object.keys(undone))('is left by Undo %s where it holds anything else, or has been renamed', async (how) => {
  const after: Record<string, (w: Writer, id: string) => Promise<unknown>> = {
    'Paint the hall': (w, id) => w.set('project', id, { title: 'Paint the hall' }),
    'Example project': (w, project_id) => w.create('task', { kind: 'project', project_id, title: 'Buy brushes' }),
    'Example project, with a milestone': (w, project_id) => w.create('milestone', { project_id, title: 'Hall done' }),
  };
  for (const [name, change] of Object.entries(after)) {
    const db = await openTestDb();
    const made = await choose(db, 'Choose a paint color');
    await transact(db, clock, async (w) => void (await change(w, made.project)));
    const whole = await undone[how]!(db, made);
    expect(await live(db)).toEqual([name.split(',')[0]]);
    // On the card the task still goes back. Later it stays where it is, and the toast says why.
    expect(whole).toBe(how === 'on the card');
    expect((await getRecord(db, 'task', made.task))!.kind).toBe(whole ? 'inbox' : 'project');
  }
});
