// The account Plan's tests start from.

import { outcomeId, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';

// The harness clock is Monday Nov 2, 2026, 2pm in Chicago. Calendar quarters: this stretch is Oct 1 to Dec 31, the
// next Jan 1 to Mar 31. seed has planned this stretch; unplanned never has.
export async function seed(w: Writer) {
  await unplanned(w);
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
}

export async function unplanned(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2');
  await w.create('objective', { title: 'Paint the house', state: 'active' }, 'g3');
  await w.create('project', { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-10-25' }, 'm1');
  await w.create('milestone', { project_id: 'p1', title: 'First loaf', due: '2027-01-20' }, 'm2');
  await w.create('milestone', { project_id: 'p1', title: 'Share a loaf', due: '2027-05-01' }, 'm3');
  const task = (id: string, project_id: string, milestone_id: string | null, title: string, estimate_min: number) =>
    w.create('task', { kind: 'project', project_id, milestone_id, title, estimate_min }, id);
  await task('t1', 'p1', 'm1', 'Feed the starter', 60);
  await task('t2', 'p1', 'm2', 'Shape the dough', 120);
  await task('t3', 'p1', 'm3', 'Invite friends', 60);
  await w.create('project', { objective_id: 'g2', title: 'Train for the race', state: 'active', start: '2026-09-01', end: '2026-10-20' }, 'p2');
  await task('t4', 'p2', null, 'Run three times a week', 180);
  await w.create('project', { objective_id: 'g2', title: 'Fix the bike', state: 'paused', start: '2026-09-01', end: '2027-06-30' }, 'p3');
  await w.create('task', { kind: 'one_off', title: 'Clean the windows', schedule: { type: 'once', from: '2027-01-10' }, next_due: '2027-01-10' }, 'o1');
  await w.create('task', { kind: 'one_off', title: 'Fix the gate', schedule: { type: 'once' } }, 'o2');
  await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] }, 'pr1');
  // Two hours on the project last week, its first block: a pace of 2h a week, over that one week.
  await w.create('time_block', { task_id: 't1', start: '2026-10-27T15:00:00.000Z', end: '2026-10-27T17:00:00.000Z', tz: 'America/Chicago' }, 'b1');
  await w.create('block_outcome', { result: 'done', answered_at: '2026-10-27T17:00:00.000Z' }, outcomeId('b1'));
}
