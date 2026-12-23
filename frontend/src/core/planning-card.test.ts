import { describe, expect, it } from 'vitest';
import { fixedClock } from './clock';
import { cardWeek, planCard, weekPlanningId } from './planning';
import type { PlanCardInput, WeekPlanning } from './planning';
import type { BlockRow, QueueRow } from './queries';
import { queueItems } from './queue';
import { DEFAULT_SETTINGS, SETTINGS_ID } from './records';
import type { Task, TimeBlock } from './types';

// The week of Nov 16, 2026: Monday the 16th to Sunday the 22nd.
const WEEK = '2026-11-16';
const SUNDAY_BEFORE = fixedClock('2026-11-15T16:00:00Z');
const WEDNESDAY = fixedClock('2026-11-18T10:00:00Z');

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, kind: 'project', project_id: 'p1', title: id, ...extra });
const row = (id: string): QueueRow => ({
  id,
  title: id,
  kind: 'project',
  project_id: 'p1',
  block_id: `b-${id}`,
  block_start: '2026-11-12T17:00:00Z',
  block_end: '2026-11-12T18:00:00Z',
  answered_at: '2026-11-12T18:00:00Z',
  result: 'not',
  remaining_min: null,
});
const missedBlock = (id: string, day: string): BlockRow => ({
  id,
  start: `${day}T09:00:00Z`,
  end: `${day}T10:00:00Z`,
  tz: 'UTC',
  task_id: `t-${id}`,
  practice_id: null,
  started_at: null,
  ended_at: null,
  title: 'Paint the fence',
  task_kind: 'one_off',
  result: null,
});
const planning = (over: Partial<WeekPlanning> = {}): WeekPlanning => ({ week: WEEK, plan: null, task: null, blocks: [], ...over });
const input = (over: Partial<PlanCardInput> = {}): PlanCardInput => ({
  planning: planning(),
  inbox: 0,
  queue: [],
  picks: [],
  blocks: [],
  away: [],
  tasks: [task('t1')],
  practices: [],
  settings: { ...DEFAULT_SETTINGS, id: SETTINGS_ID },
  ...over,
});

describe('cardWeek', () => {
  it('is this week until Friday, then next week', () => {
    expect(cardWeek(fixedClock('2026-11-19T22:00:00Z'))).toBe(WEEK);
    expect(cardWeek(fixedClock('2026-11-20T08:00:00Z'))).toBe('2026-11-23');
    expect(cardWeek(SUNDAY_BEFORE)).toBe(WEEK);
  });
});

describe('planCard', () => {
  it("before the week, names it and counts the Inbox, what needs a new time and the one offs due", () => {
    const queue = queueItems([row('a'), row('b'), row('c'), row('d')], [], [], SUNDAY_BEFORE);
    const dueThatWeek = (id: string): Task => task(id, { kind: 'one_off', project_id: null, schedule: { type: 'once', from: '2026-11-18' } });
    const card = planCard(input({ inbox: 3, queue, tasks: [dueThatWeek('o1'), dueThatWeek('o2'), task('o3', { kind: 'one_off', project_id: null })] }), SUNDAY_BEFORE);
    expect(card).toMatchObject({ state: 'card', title: 'Plan Nov 16 to 22', before: true, counts: ['3 to sort in Inbox', '4 need a new time', '2 one offs due'] });
  });

  it('once the week is under way, names the days left and leads with them, the Inbox joining when there is one', () => {
    const blocks = ['2026-11-16', '2026-11-17'].flatMap((d, i) => [missedBlock(`m${i}a`, d), missedBlock(`m${i}b`, d), missedBlock(`m${i}c`, d)]);
    expect(planCard(input({ blocks }), WEDNESDAY)).toMatchObject({ title: 'Plan Nov 18 to 22', before: false, counts: ['5 days left', '6 to answer'] });
    expect(planCard(input({ blocks, inbox: 2 }), WEDNESDAY)?.counts).toEqual(['5 days left', '2 to sort in Inbox', '6 to answer']);
  });

  it('on Monday names the whole week, with what waits for it', () => {
    const queue = queueItems([row('a')], [], [], fixedClock('2026-11-16T09:00:00Z'));
    expect(planCard(input({ queue }), fixedClock('2026-11-16T09:00:00Z'))).toMatchObject({ title: 'Plan Nov 16 to 22', before: false, counts: ['1 needs a new time'] });
  });

  it('after a gap, counts the missed work Start planning marks, a task once, and holds its blocks', () => {
    const gap = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'].map((d, i) => ({ ...missedBlock(`g${i}`, d), task_id: `t-${i % 3}` }));
    const card = planCard(input({ blocks: gap }), WEDNESDAY);
    expect(card?.counts).toEqual(['5 days left', '3 to answer']);
    expect(card?.gap.map((b) => b.id)).toEqual(['g0', 'g1', 'g2', 'g3']);
    expect(planCard(input({ blocks: [missedBlock('m', '2026-11-17')] }), WEDNESDAY)?.gap).toEqual([]);
  });

  it('is one line once the week is skipped', () => {
    const skipped = planning({ plan: { id: `plan:${WEEK}`, week_start: WEEK, planning_skipped_at: '2026-11-16T09:00:00Z' } });
    expect(planCard(input({ planning: skipped }), WEDNESDAY)).toMatchObject({ state: 'skipped', title: 'Nov 16 to 22 not planned' });
  });

  it('gives way to the set time while planning is still to come, and to the Now card while it is under way', () => {
    const t = task(weekPlanningId(WEEK), { kind: 'planning', project_id: null });
    const block = (start: string, end: string): TimeBlock => ({ id: 'pb', task_id: t.id, start, end, tz: 'UTC' });
    expect(planCard(input({ planning: planning({ task: t, blocks: [block('2026-11-18T17:00:00Z', '2026-11-18T17:30:00Z')] }) }), WEDNESDAY)?.state).toBe('set');
    expect(planCard(input({ planning: planning({ task: t, blocks: [block('2026-11-18T09:50:00Z', '2026-11-18T10:20:00Z')] }) }), WEDNESDAY)).toBeNull();
  });

  it('is gone once the week is planned', () => {
    const planned = planning({ plan: { id: `plan:${WEEK}`, week_start: WEEK, finished_at: '2026-11-15T18:00:00Z' } });
    expect(planCard(input({ planning: planned }), WEDNESDAY)).toBeNull();
  });

  it('waits until there is something to plan, with no title-only card on an empty account', () => {
    expect(planCard(input({ tasks: [] }), SUNDAY_BEFORE)).toBeNull();
    expect(planCard(input({ tasks: [], inbox: 1 }), SUNDAY_BEFORE)?.counts).toEqual(['1 to sort in Inbox']);
    expect(planCard(input({ tasks: [], practices: [{ state: 'active' }] }), SUNDAY_BEFORE)).toMatchObject({ state: 'card', counts: [] });
    expect(planCard(input({ tasks: [task('done', { done_at: '2026-11-01T10:00:00Z' })] }), SUNDAY_BEFORE)).toBeNull();
  });
});
