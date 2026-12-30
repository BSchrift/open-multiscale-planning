import { expect, it } from 'vitest';
import { fixedClock } from './clock';
import { EXAMPLE_ID, exampleProject, makeExample } from './example';
import { applyPlanChange } from './plan';
import type { RecordWrite } from './plan';
import { listRecords, transact } from './records';
import { openTestDb } from '../platform/node-sqlite';
import { loadProcess } from '../ui/screens/process/data';

const clock = fixedClock('2026-11-02T15:00:00Z');
const offered = async (db: Awaited<ReturnType<typeof openTestDb>>, tutorial = true) => (await loadProcess(db, clock, undefined, tutorial)).groups.flatMap((g) => g.dests.map((d) => ({ title: d.title, unmade: !!d.unmade })));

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

it('is made as one project however many devices choose it, and one Undo takes it back, to be chosen again', async () => {
  const db = await openTestDb();
  let undo: RecordWrite | undefined;
  const make = () => transact(db, clock, async (w) => void (undo = await makeExample(w, exampleProject('2026-11-02', '2026-12-31'), '2026-11-02T15:00:00Z')));
  await make();
  await make();
  expect(await listRecords(db, 'project')).toMatchObject([{ id: EXAMPLE_ID, title: 'Example project', state: 'active', start: '2026-11-02', end: '2026-12-31' }]);
  // Nothing in it that nobody put there.
  for (const type of ['task', 'milestone', 'time_block', 'week_pick', 'objective'] as const) expect(await listRecords(db, type)).toEqual([]);
  expect(await offered(db)).toEqual([{ title: 'Example project', unmade: false }]);
  await transact(db, clock, async (w) => void (await applyPlanChange(w, { writes: [undo!] })));
  expect(await offered(db)).toEqual([{ title: 'Example project', unmade: true }]);
  await make();
  expect(await offered(db)).toEqual([{ title: 'Example project', unmade: false }]);
});
