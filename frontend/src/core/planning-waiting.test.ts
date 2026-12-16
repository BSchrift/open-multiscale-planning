import { describe, expect, it } from 'vitest';
import { fixedClock } from './clock';
import { weekWaiting } from './planning';
import type { BlockRow, QueueRow } from './queries';
import { queueItems } from './queue';
import type { AwayPeriod, WeekPick, WeekPlan } from './types';

// Sunday, Dec 13: next week starts on the 14th.
const clock = fixedClock('2026-12-13T18:00:00Z');
const NEXT = '2026-12-14';

const row = (id: string, over: Partial<QueueRow> = {}): QueueRow => ({
  id,
  title: 'Write the report',
  kind: 'project',
  project_id: 'p1',
  block_id: `b-${id}`,
  block_start: '2026-12-11T17:00:00Z',
  block_end: '2026-12-11T18:00:00Z',
  answered_at: '2026-12-11T18:00:00Z',
  result: 'not',
  remaining_min: null,
  ...over,
});
const pick = (week_start: string, task_id: string, over: Partial<WeekPick> = {}): WeekPick => ({ id: `pick:${week_start}:${task_id}`, week_start, task_id, minutes: 60, ...over });
const block = (id: string, start: string, end: string, over: Partial<BlockRow> = {}): BlockRow => ({
  id,
  start,
  end,
  tz: 'UTC',
  task_id: `task-${id}`,
  practice_id: null,
  started_at: null,
  ended_at: null,
  title: 'Paint the fence',
  task_kind: 'one_off',
  result: null,
  ...over,
});

const waiting = (
  over: { rows?: QueueRow[]; plans?: WeekPlan[]; picks?: WeekPick[]; blocks?: BlockRow[]; away?: AwayPeriod[]; week?: string } = {},
) => {
  const picks = over.picks ?? [];
  return weekWaiting(over.week ?? NEXT, {
    queue: queueItems(over.rows ?? [], over.plans ?? [], picks, clock),
    picks,
    blocks: over.blocks ?? [],
    away: over.away ?? [],
    clock,
  });
};

describe('what waits for a week', () => {
  it('counts the tasks that need a new time', () => {
    expect(waiting({ rows: [row('t1'), row('t2', { result: 'partly', remaining_min: 30 })] }).need).toBe(2);
    expect(waiting()).toEqual({ need: 0, missed: 0 });
  });

  it('leaves out tasks passed over at the last planning, which ask "Still want this?"', () => {
    // This week was planned on the 12th, after the task's Not done answer, and it wasn't picked.
    const plans = [{ id: 'week:2026-12-07', week_start: '2026-12-07', finished_at: '2026-12-12T10:00:00Z' }];
    expect(waiting({ rows: [row('t1'), row('t2', { answered_at: '2026-12-12T12:00:00Z' })], plans }).need).toBe(1);
  });

  it('leaves out tasks already picked for that week, but not those picked for another', () => {
    expect(waiting({ rows: [row('t1'), row('t2')], picks: [pick(NEXT, 't1')] }).need).toBe(1);
    expect(waiting({ rows: [row('t1')], picks: [pick('2026-12-21', 't1')] }).need).toBe(1);
    expect(waiting({ rows: [row('t1')], picks: [pick(NEXT, 't1', { deleted_at: '2026-12-13T09:00:00Z' })] }).need).toBe(1);
  });

  it('counts a task once', () => {
    expect(waiting({ rows: [row('t1'), row('t1', { block_id: 'b2' })] }).need).toBe(1);
  });

  it('counts the blocks the check-in asks about: ended in the last 7 days with no answer', () => {
    const blocks = [
      block('m1', '2026-12-12T17:00:00Z', '2026-12-12T18:00:00Z'),
      block('m2', '2026-12-07T17:00:00Z', '2026-12-07T18:00:00Z'),
      // Answered, more than 7 days ago, planning, and still to come.
      block('a', '2026-12-12T15:00:00Z', '2026-12-12T16:00:00Z', { result: 'done' }),
      block('old', '2026-12-05T17:00:00Z', '2026-12-05T18:00:00Z'),
      block('plan', '2026-12-12T19:00:00Z', '2026-12-12T19:30:00Z', { task_id: 'planning:2026-12-14', task_kind: 'planning' }),
      block('later', '2026-12-13T19:00:00Z', '2026-12-13T20:00:00Z'),
    ];
    expect(waiting({ blocks }).missed).toBe(2);
  });

  it('leaves out blocks on away dates', () => {
    const blocks = [block('m1', '2026-12-12T17:00:00Z', '2026-12-12T18:00:00Z'), block('m2', '2026-12-10T17:00:00Z', '2026-12-10T18:00:00Z')];
    expect(waiting({ blocks, away: [{ id: 'a1', start: '2026-12-12', end: '2026-12-12' }] }).missed).toBe(1);
  });
});
