// PROTOTYPE: Plan as cards. A made-up account the size of a real one: 6 goals, 16 projects in the stretch (3 behind, 2
// overdue, 1 past its end date, 1 with no tasks, 1 paused, 1 not started), 5 future ones, 2 with no goal, 9 practices.

import { expect } from './platform';
import type { Page } from '@playwright/test';
import { openSeeded, screenStill, seed, settled } from './seed';
import type { Seed } from './seed';

// Wednesday Nov 18, 2026, 10:12am. The stretch is Oct 1 to Dec 31.
export const NOW = new Date('2026-11-18T16:12:00Z');

const goal = (id: string, title: string, order: number, fields = {}): Seed => ({ type: 'objective', id, fields: { title, state: 'active', order, ...fields } });
const project = (id: string, objective_id: string | null, title: string, start: string, end: string, fields = {}): Seed => ({
  type: 'project',
  id,
  fields: { objective_id, title, state: 'active', start, end, ...fields },
});
const milestone = (id: string, project_id: string, title: string, due: string | null, fields = {}): Seed => ({ type: 'milestone', id, fields: { project_id, title, due, ...fields } });
const done = { done_at: '2026-11-05T16:00:00Z' };
const met = { met_at: '2026-10-28T16:00:00Z' };
/** Tasks for a project, the first few done. */
const tasks = (p: string, m: string | null, titles: string[], doneCount = 0): Seed[] =>
  titles.map((title, i) => ({
    type: 'task',
    id: `${p}-${m ?? 'x'}-${i}`,
    fields: { kind: 'project', project_id: p, milestone_id: m, title, estimate_min: [30, 60, 45, 90][i % 4]!, ...(i < doneCount ? done : {}) },
  }));
const backlog = (g: string, title: string, names: string[]): Seed[] => [
  project(`backlog:${g}`, g, `${title}, No project`, '2026-10-01', '2027-03-31'),
  ...names.map((t, i): Seed => ({ type: 'task', id: `${g}-own-${i}`, fields: { kind: 'project', project_id: `backlog:${g}`, milestone_id: null, title: t, estimate_min: [30, 20, 60][i % 3]!, order: i + 1 } })),
];
const block = (id: string, of: { practice_id: string } | { task_id: string }, start: string, end: string, result?: string): Seed[] => [
  { type: 'time_block', id, fields: { ...of, start, end, tz: 'America/Chicago' } },
  ...(result ? [{ type: 'block_outcome', id: `outcome:${id}`, fields: { result, answered_at: end } }] : []),
];
const oneOff = (id: string, title: string, from: string, estimate_min: number): Seed => ({
  type: 'task',
  id,
  fields: { kind: 'one_off', title, estimate_min, schedule: { type: 'once', from }, next_due: from },
});
const practice = (id: string, objective_id: string | null, title: string, target_min: number, fields: Record<string, unknown>): Seed => ({
  type: 'practice',
  id,
  fields: { ...(objective_id ? { objective_id } : {}), title, target_min, per: 'day', state: 'active', ...fields },
});

export const RECORDS: Seed[] = [
  goal('g1', 'Renovate the house', 1),
  goal('g2', 'Speak Spanish', 2),
  goal('g3', 'Run a half marathon', 3),
  goal('g4', 'Cook more at home', 4),
  goal('g5', 'Tidy up the finances', 5),
  goal('g6', 'Learn to sail', 6),
  goal('g7', 'Play the ukulele', 7, { state: 'archived' }),

  project('p01', 'g1', 'Kitchen renovation', '2026-10-05', '2026-12-18', { weekly_aim: 240 }),
  milestone('p01a', 'p01', 'Choose a contractor', '2026-10-23', met),
  milestone('p01b', 'p01', 'Order the cabinets', '2026-11-12'),
  milestone('p01c', 'p01', 'Fit the worktop', '2026-12-07'),
  ...tasks('p01', 'p01a', ['Compare three quotes', 'Sign the contract'], 2),
  ...tasks('p01', 'p01b', ['Measure the alcove', 'Pick the handles', 'Send the order'], 1),
  ...tasks('p01', 'p01c', ['Choose the stone', 'Book the fitter', 'Clear the old units']),
  project('p02', 'g1', 'Paint the spare room', '2026-11-09', '2026-12-04'),
  milestone('p02a', 'p02', 'Walls prepared', '2026-11-21'),
  ...tasks('p02', 'p02a', ['Fill the cracks', 'Tape the skirting'], 1),
  ...tasks('p02', null, ['First coat', 'Second coat']),
  project('p03', 'g1', 'Fix the garden fence', '2026-10-12', '2026-12-30', { state: 'paused' }),
  milestone('p03a', 'p03', 'Posts in', '2026-12-05'),
  ...tasks('p03', 'p03a', ['Buy four posts', 'Dig the holes', 'Set the posts'], 1),
  project('p14', 'g1', 'Insulate the loft', '2026-10-19', '2026-12-11'),
  milestone('p14a', 'p14', 'Boards lifted', '2026-11-25'),
  ...tasks('p14', 'p14a', ['Clear the boxes', 'Measure the joists', 'Order the rolls', 'Lay the rolls', 'Refit the hatch'], 2),
  project('f1', 'g1', 'Re-tile the bathroom', '2027-01-11', '2027-03-26'),
  ...tasks('f1', null, ['Choose the tiles', 'Find a tiler']),
  project('f2', 'g1', 'Build the bookshelves', '2027-02-08', '2027-04-30'),
  project('c1', 'g1', 'Clear the gutters', '2026-10-01', '2026-10-30', { state: 'finished' }),

  project('p04', 'g2', 'Finish the B1 course', '2026-10-01', '2026-12-16', { weekly_aim: 180 }),
  milestone('p04a', 'p04', 'Units 1 to 6', '2026-11-06', met),
  milestone('p04b', 'p04', 'Units 7 to 10', '2026-11-27'),
  ...tasks('p04', 'p04a', ['Unit 5', 'Unit 6', 'Mid-course test'], 3),
  ...tasks('p04', 'p04b', ['Unit 7', 'Unit 8', 'Unit 9', 'Unit 10']),
  project('p05', 'g2', 'Plan the trip to Valencia', '2026-10-26', '2026-12-11'),
  milestone('p05a', 'p05', 'Flights booked', '2026-11-25'),
  ...tasks('p05', 'p05a', ['Agree the dates', 'Compare flights', 'Book the flights'], 2),
  ...tasks('p05', null, ['Find a flat', 'List places to eat']),
  project('f3', 'g2', 'Start the B2 course', '2027-01-04', '2027-06-25'),

  project('p06', 'g3', 'Follow the training plan', '2026-10-12', '2027-04-11', { weekly_aim: 60 }),
  milestone('p06a', 'p06', 'Run 10 km', '2026-11-29'),
  milestone('p06b', 'p06', 'Run 15 km', '2027-01-31'),
  ...tasks('p06', 'p06a', ['Write weeks 5 to 8', 'Buy running socks', 'Map a flat 10 km route', 'Log week 5'], 2),
  project('p07', 'g3', 'Enter two spring races', '2026-11-09', '2026-12-20'),

  project('p08', 'g4', 'Clear out the pantry', '2026-10-19', '2026-11-13'),
  ...tasks('p08', null, ['Empty the top shelves', 'Label the jars', 'Donate the spare tins'], 2),
  project('p09', 'g4', 'Twelve dinners by heart', '2026-10-01', '2026-12-31'),
  milestone('p09a', 'p09', 'Six dinners', '2026-11-20'),
  ...tasks('p09', 'p09a', ['Dal and rice', 'Roast chicken', 'Mushroom risotto', 'Fish tacos'], 3),
  project('p10', 'g4', 'Winter supper for ten', '2026-12-01', '2026-12-19'),
  ...tasks('p10', null, ['Plan the menu', 'Send the invitations']),

  project('p11', 'g5', 'File the tax return', '2026-11-02', '2027-01-29'),
  milestone('p11a', 'p11', 'Receipts sorted', '2026-12-11'),
  ...tasks('p11', 'p11a', ['Download the statements', 'Scan the receipts', 'List the deductions'], 1),
  project('p17', 'g5', 'Switch banks', '2026-10-12', '2026-12-04'),
  milestone('p17a', 'p17', 'New account open', '2026-11-13'),
  ...tasks('p17', 'p17a', ['Compare accounts', 'Send the forms'], 1),
  ...tasks('p17', null, ['Move the direct debits', 'Close the old account']),
  project('f4', 'g5', 'Review the pensions', '2027-01-18', '2027-02-26'),

  project('p19', 'g6', 'Day skipper theory', '2026-10-05', '2026-12-12'),
  milestone('p19a', 'p19', 'Charts and tides', '2026-11-28'),
  ...tasks('p19', 'p19a', ['Read chapters 1 to 4', 'Buoyage quiz', 'Tidal heights', 'Plot three courses', 'Practice paper'], 3),
  project('f5', 'g6', 'Charter weekend', '2027-03-01', '2027-05-16'),

  project('p12', null, 'Sort the family photos', '2026-10-15', '2026-12-28'),
  ...tasks('p12', null, ['Scan the shoebox', 'Pick fifty to print', 'Order the album', 'Back up the drive'], 1),
  project('p20', null, 'Learn to touch type', '2026-11-09', '2026-12-11'),
  ...tasks('p20', null, ['Home row', 'Top row', 'Numbers'], 1),

  ...backlog('g1', 'Renovate the house', ['Replace the porch light', 'Bleed the radiators', 'Ask about the loft hatch']),
  ...backlog('g2', 'Speak Spanish', ['Find a conversation group', 'Renew the library card']),
  ...backlog('g4', 'Cook more at home', ['Descale the kettle']),

  practice('r1', 'g2', 'Spanish conversation', 45, { days: [0, 2], preferred_times: [1110] }),
  practice('r2', 'g2', 'Vocabulary cards', 15, { days: [0, 1, 2, 3, 4] }),
  practice('r3', 'g3', 'Easy run', 120, { per: 'week', sessions: 3 }),
  practice('r4', 'g3', 'Long run', 90, { days: [6], preferred_times: [540] }),
  practice('r5', 'g5', 'Weekly money review', 30, { days: [4] }),
  practice('r6', 'g4', 'Sunday cooking', 90, { days: [6], preferred_times: [960] }),
  practice('r7', 'g6', 'Knots', 10, { days: [1, 3] }),
  practice('r8', null, 'Stretching', 10, { days: [0, 1, 2, 3, 4, 5, 6] }),
  practice('r9', null, 'Read before bed', 20, { days: [0, 1, 2, 3, 4, 5, 6] }),

  { type: 'memo', id: 'n1', fields: { title: 'Phrases to practise with the group', saved_on: '2026-11-02', home: { type: 'objective', id: 'g2' } } },
  { type: 'memo', id: 'n2', fields: { title: 'Paint colours we liked', saved_on: '2026-11-09', home: { type: 'objective', id: 'g1' } } },

  { type: 'week_plan', id: 'week:2026-11-16', fields: { week_start: '2026-11-16', finished_at: '2026-11-16T14:00:00Z' } },
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  ...block('b1', { practice_id: 'r1' }, '2026-11-17T00:30:00Z', '2026-11-17T01:15:00Z', 'done'),
  ...block('b2', { practice_id: 'r2' }, '2026-11-16T14:00:00Z', '2026-11-16T14:15:00Z', 'done'),
  ...block('b3', { practice_id: 'r2' }, '2026-11-17T14:00:00Z', '2026-11-17T14:15:00Z', 'done'),
  ...block('b4', { practice_id: 'r3' }, '2026-11-17T13:00:00Z', '2026-11-17T13:40:00Z', 'done'),
  ...block('b5', { practice_id: 'r8' }, '2026-11-17T12:30:00Z', '2026-11-17T12:40:00Z', 'done'),
  ...block('w1', { task_id: 'p04-p04b-0' }, '2026-11-16T16:00:00Z', '2026-11-16T17:00:00Z', 'done'),
  ...block('w2', { task_id: 'p04-p04b-1' }, '2026-11-19T16:00:00Z', '2026-11-19T17:00:00Z'),
  ...block('w3', { task_id: 'p01-p01b-1' }, '2026-11-17T18:00:00Z', '2026-11-17T19:30:00Z'),
  ...block('w4', { task_id: 'p01-p01b-2' }, '2026-11-19T18:00:00Z', '2026-11-19T18:45:00Z'),
  ...block('w5', { task_id: 'p09-p09a-3' }, '2026-11-20T23:00:00Z', '2026-11-21T00:00:00Z'),

  oneOff('o1', 'Renew passport', '2026-11-20', 45),
  oneOff('o2', 'Dentist check-up', '2026-12-03', 60),
  oneOff('o3', 'Return the drill', '2026-11-18', 20),
  oneOff('o4', 'Send birthday card', '2026-11-24', 10),
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Look into heat pumps' } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Gift ideas' } },
];

/** Names as long as real ones, for version 3: on short bars, on bars that start late, and one of about 60 letters in the middle. */
const LONG: Record<string, string> = {
  g5: 'Keep the family finances in order',
  p01: 'Replace the kitchen lights and sockets',
  p02: 'Paint the spare room and fix the skirting',
  p14: 'Insulate the loft and box in the pipes',
  p05: 'Plan the trip to Valencia with the cousins',
  p08: 'Clear out the pantry and the hall cupboard',
  p10: 'Winter supper for all the neighbours',
  p11: "Send the accountant last year's receipts",
  p12: 'Sort the family photos into one album',
  p20: 'Learn to touch type without looking, fifteen minutes every morning',
};
/** The longest is on a short bar with little room either side, and as far along as it should be. */
const LATER: Record<string, Record<string, unknown>> = { p20: { start: '2026-11-01', end: '2026-11-29' }, 'p20-x-1': done };
const named = (records: readonly Seed[]) =>
  records.map((r) => ({ ...r, fields: { ...r.fields, ...(r.id && LONG[r.id] ? { title: LONG[r.id] } : {}), ...(r.id ? LATER[r.id] : {}) } }));
export const LONG_RECORDS = named(RECORDS);

/** Nine more projects in the stretch, two of them behind, one late and the rest on track: 25 in all. */
export const MORE_RECORDS: Seed[] = [
  ...LONG_RECORDS,
  ...(
    [
      ['q1', 'g1', 'Rehang the doors upstairs', '2026-10-12', '2026-12-18', 5, 3],
      ['q2', 'g2', 'Read three short novels in Spanish', '2026-10-05', '2026-12-22', 5, 1],
      ['q3', 'g3', 'Strength sessions twice a week', '2026-10-19', '2026-12-27', 5, 2],
      ['q4', 'g4', 'Grow herbs on the kitchen windowsill', '2026-11-02', '2026-12-11', 5, 3],
      ['q5', 'g5', 'Move the savings to a better account', '2026-10-12', '2026-12-16', 5, 1],
      ['q6', 'g6', 'Book the practical course for spring', '2026-11-09', '2026-12-18', 4, 1],
      ['q7', null, 'Make a photo book for the grandparents', '2026-11-11', '2026-12-14', 4, 1],
      ['q8', 'g1', 'Get quotes for the new boiler', '2026-10-26', '2026-12-04', 5, 3],
      ['q9', null, 'Renew the passports before Easter', '2026-10-05', '2026-11-13', 4, 2],
    ] as const
  ).flatMap(([id, g, title, start, end, count, finished]) => [
    project(id, g, title, start, end),
    ...tasks(id, null, Array.from({ length: count }, (_, i) => `${title}, part ${i + 1}`), finished),
  ]),
];

export const OPTIONS = [1, 2, 3] as const;
export const LABEL = { 1: '1-thin-bars', 2: '2-goal-lanes', 3: '3-named-bars' };

/** The page shown. */
export const shown = (page: Page) => page.locator('.pane[aria-hidden="false"]');

export async function openPlan(page: Page, records: readonly Seed[], option: number) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, []);
  await page.goto(`/?option=${option}`);
  await seed(page, [{ type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } }, ...records]);
  await settled(page);
  // Desktop's question about the block that was missed would stand over the page.
  if (records.length && page.viewportSize()!.width > 500) await page.getByRole('button', { name: 'Answer later' }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
  await screenStill(page);
}
