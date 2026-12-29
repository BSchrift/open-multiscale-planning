// A made-up week of baking bread and doing up a kitchen, with short blocks close together: three quarter hours before a
// long block, two half hours together, one short block alone, and eight quarter hours in a row on Friday.

import type { Seed } from './seed';

export const ZONE = 'America/Chicago';
/** Thursday Dec 10, 9:40am in Chicago, with the 9am block under way. */
export const NOW = new Date('2026-12-10T15:40:00Z');
const WEEK = '2026-12-07';
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in December.
  return new Date(Date.UTC(2026, 11, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const slug = (title: string) => `t-${title.toLowerCase().replaceAll(' ', '-')}`;
const task = (title: string, kind: 'project' | 'one_off', min: number): Seed => ({ type: 'task', id: slug(title), fields: { kind, ...(kind === 'project' ? { project_id: 'kitchen' } : {}), title, estimate_min: min } });
/** A block of a task, or of the practice Feed the starter. */
export const block = (id: string, day: number, from: string, to: string, what: string, more: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { ...(what === 'Feed the starter' ? { practice_id: 'sourdough' } : { task_id: slug(what) }), start: at(day, from), end: at(day, to), tz: ZONE, ...more },
});
const done = (id: string, day: number, time: string): Seed => ({ type: 'block_outcome', id: `outcome:${id}`, fields: { result: 'done', answered_at: at(day, time) } });

const ROW = ['Weigh the flour', 'Order the yeast', 'Choose the tap', 'Shape the loaves', 'Score the loaves', 'Book the electrician', 'Send the floor plan', 'Sharpen the bread knife'];
const quarter = (from: number, i: number) => `${from + Math.floor(i / 4)}:${String((i % 4) * 15).padStart(2, '0')}`;

export const RECORDS: Seed[] = [
  { type: 'project', id: 'kitchen', fields: { title: 'New kitchen', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'practice', id: 'sourdough', fields: { title: 'Feed the starter', target_min: 15, per: 'day', state: 'active' } },
  task('Measure the worktop', 'project', 90),
  task('Weigh the flour', 'one_off', 15),
  task('Order the yeast', 'one_off', 15),
  task('Order the cabinet doors and handles', 'project', 90),
  task('Call the plumber about the sink', 'project', 30),
  task('Choose the tap', 'project', 30),
  task('Shape the loaves', 'one_off', 15),
  task('Score the loaves', 'one_off', 15),
  task('Book the electrician', 'project', 15),
  task('Send the floor plan', 'project', 15),
  task('Sharpen the bread knife', 'one_off', 15),
];
export const PLANNED: Seed = { type: 'week_plan', id: `week:${WEEK}`, fields: { week_start: WEEK, finished_at: at(7, '07:00') } };
export const BLOCKS: Seed[] = [
  block('knife', 10, '7:00', '7:15', 'Sharpen the bread knife'),
  done('knife', 10, '7:15'),
  block('worktop', 10, '9:00', '10:15', 'Measure the worktop', { started_at: at(10, '9:00') }),
  block('starter', 10, '11:00', '11:15', 'Feed the starter'),
  block('flour', 10, '11:15', '11:30', 'Weigh the flour'),
  block('yeast', 10, '11:30', '11:45', 'Order the yeast'),
  block('doors', 10, '11:45', '13:15', 'Order the cabinet doors and handles'),
  block('plumber', 10, '14:00', '14:30', 'Call the plumber about the sink'),
  block('tap', 10, '14:30', '15:00', 'Choose the tap'),
  block('loaves', 10, '16:00', '16:15', 'Shape the loaves'),
  ...ROW.map((what, i) => block(`row${i}`, 11, quarter(10, i), quarter(10, i + 1), what)),
];
export const SAMPLE: Seed[] = [PLANNED, ...RECORDS, ...BLOCKS];
/** The names on each block, as its card shows them. */
export const NAMES = { starter: 'Feed the starter', flour: 'Weigh the flour', yeast: 'Order the yeast', doors: 'Order the cabinet doors and handles', plumber: 'Call the plumber about the sink', tap: 'Choose the tap', loaves: 'Shape the loaves' };
