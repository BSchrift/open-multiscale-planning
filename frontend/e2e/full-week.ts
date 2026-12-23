// A week with something on every screen: goals, a project with a milestone, a practice, tagged Inbox items, a block under
// way and two missed the day before. The accessibility gate and the checks that every screen fits open with it.

import type { Seed } from './seed';

export const NOW = new Date('2026-11-04T20:10:00Z'); // Wednesday 2:10pm in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November.
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const block = (id: string, task: string, day: number, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: task, start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...extra },
});
export const WEEK: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active', order: 1 } },
  { type: 'objective', id: 'g2', fields: { title: 'Stay fit', state: 'active', order: 2 } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Sourdough', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Bake for friends', estimate_min: 60, tags: ['home'] } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', title: 'Try a rye loaf', estimate_min: 120 } },
  { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p1', title: 'Order a banneton', estimate_min: 15 } },
  { type: 'practice', id: 'pr', fields: { title: 'Piano', target_min: 30, per: 'day', state: 'active', objective_id: 'g2' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Book the car service', estimate_min: 15, tags: ['errands', 'calls'] } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] } },
  { type: 'task', id: 'i3', fields: { kind: 'inbox', title: 'Email Dana about the offsite', tags: ['work'] } },
  // Under way now, so nothing asks whether it's started; one to come; two missed yesterday, behind Review.
  block('b1', 't2', 4, '13:30', '15:00', { started_at: at(4, '13:30') }),
  block('b2', 't3', 4, '16:00', '16:30'),
  block('b3', 't1', 3, '10:00', '11:00'),
  block('b4', 't3', 3, '13:00', '13:30'),
  block('b5', 't1', 5, '10:00', '11:00'),
];
