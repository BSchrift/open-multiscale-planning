// Later in Pick tasks (core/later.ts): One offs' undated live ones under Not due this week, with any that came back on their day
// first and marked Back, then a closed Later group; each goal's backlog the same. Later tasks are never suggested and
// never need you. With the device's Later setting off, Pick is as it was.

import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../../../core/clock';
import { transact, updateSettings, weekPickId } from '../../../../core/records';
import type { Writer } from '../../../../core/records';
import { openTestDb } from '../../../../platform/node-sqlite';
import { loadPlanning, weekModel } from '../model';
import { seedWeek } from '../testing';
import { holdOrder, pickModel } from './model';
import type { PickTask, PickView } from './model';

// Monday Nov 2, 2pm in Chicago.
const NOW = '2026-11-02T20:00:00Z';
const WEEK = '2026-11-02';

async function load(seed: (w: Writer) => Promise<void>, later = true) {
  const clock = fixedClock(NOW, 'America/Chicago');
  const db = await openTestDb();
  await transact(db, clock, seed);
  const view = async () => {
    const data = await loadPlanning(db, clock, WEEK);
    const m = weekModel(data, clock, later);
    return { m, view: pickModel(data, m, clock, null, later) };
  };
  return { db, clock, ...(await view()), again: view };
}

const titles = (rows: readonly PickTask[]) => rows.map((r) => r.title);
const groups = (v: PickView) => v.oneOffs.groups.map((g) => [g.head, titles(g.rows)]);

async function seed(w: Writer) {
  await seedWeek(w);
  const oneOff = (id: string, title: string, estimate: number, mark: { later_on: string; later_until: string | null }) =>
    w.create('task', { kind: 'one_off', title, estimate_min: estimate, schedule: null, next_due: null, ...mark }, id);
  // Came back today, and on Thursday, so both say Back; and two still Later, one with a day to come back on.
  await oneOff('o3', 'Renew passport', 60, { later_on: '2026-10-20', later_until: '2026-11-02' });
  await oneOff('o4', 'Try the ramen place', 90, { later_on: '2026-10-25', later_until: null });
  await oneOff('o5', 'Sort the garage', 180, { later_on: '2026-10-25', later_until: '2026-12-01' });
  await oneOff('o6', 'Learn to juggle', 30, { later_on: '2026-10-01', later_until: '2026-10-29' });
  await w.create('objective', { title: 'Learn to bake bread', state: 'active', order: 1 }, 'g1');
  await w.create(
    'project',
    { objective_id: 'g1', title: 'Learn to bake bread, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' },
    'backlog:g1',
  );
  const backlogTask = (id: string, title: string, order: number, extra = {}) =>
    w.create('task', { kind: 'project', project_id: 'backlog:g1', title, estimate_min: 120, order, ...extra }, id);
  await backlogTask('k1', 'Watch a shaping video', 1);
  await backlogTask('k2', 'Try a sourdough class', 2, { later_on: '2026-10-25', later_until: null });
}

describe('Pick tasks with Later', () => {
  it("heads One offs' undated live ones Not due this week, Back ones first, then the Later group", async () => {
    const { view } = await load(seed);
    expect(groups(view)).toEqual([
      ['This week', ['Paint the fence']],
      ['Not due this week', ['Renew passport', 'Learn to juggle', 'Fix the gate']],
      ['Later', ['Try the ramen place', 'Sort the garage']],
    ]);
    const later = view.oneOffs.groups.find((g) => g.later)!;
    expect(later).toMatchObject({ key: 'later-mark', open: 2, counts: '2 tasks, 4h 30m' });
    const back = (title: string) => view.oneOffs.rows.find((r) => r.title === title)?.back;
    expect(back('Renew passport')).toEqual({ text: 'Back today', spoken: 'Back today' });
    expect(back('Learn to juggle')).toEqual({ text: 'Back since Thu', spoken: 'Back since Thursday' });
    expect(back('Fix the gate')).toBeUndefined();
    expect(back('Try the ramen place')).toBeUndefined();
  });

  it('splits each goal backlog into its live tasks and a Later group, counting only the live ones on its line', async () => {
    const { view } = await load(seed);
    const [bread] = view.backlogs;
    expect(titles(bread!.rows)).toEqual(['Watch a shaping video']);
    expect(titles(bread!.later)).toEqual(['Try a sourdough class']);
    expect(bread).toMatchObject({ open: 1, counts: '1 task, 2h', laterCounts: '1 task, 2h' });
  });

  it('lists a backlog whose only open tasks are Later, its line saying so', async () => {
    const { view } = await load(async (w) => {
      await seed(w);
      await w.set('task', 'k1', { later_on: '2026-10-25' });
    });
    expect(view.backlogs[0]).toMatchObject({ open: 0, counts: 'Later, 2 tasks, 4h' });
    expect(titles(view.backlogs[0]!.later)).toEqual(['Watch a shaping video', 'Try a sourdough class']);
  });

  it('never suggests a Later task to reach the One offs aim, where an undated one off is offered', async () => {
    const aim = async (w: Writer) => {
      await seed(w);
      await updateSettings(w, { one_offs_weekly_aim: 600 });
    };
    expect(Object.keys((await load(aim, false)).m.hints)).toEqual(expect.arrayContaining(['o4', 'o5']));
    const { view, m } = await load(aim);
    expect(Object.keys(m.hints)).not.toContain('o4');
    expect(Object.keys(m.hints)).not.toContain('o5');
    expect(Object.keys(m.hints)).toEqual(expect.arrayContaining(['o3', 'o6']));
    const later = view.oneOffs.groups.find((g) => g.later)!.rows;
    expect(later.every((r) => !r.hint && r.meta === '')).toBe(true);
    expect([...view.needYou.newTime, ...view.needYou.due].map((n) => n.title)).not.toContain('Try the ramen place');
  });

  it('reads a Later task picked this week by another device or a released app as live', async () => {
    const { view } = await load(async (w) => {
      await seed(w);
      await w.create('week_pick', { week_start: WEEK, task_id: 'o4', minutes: 90 }, weekPickId(WEEK, 'o4'));
    });
    expect(titles(view.oneOffs.groups.find((g) => g.later)!.rows)).toEqual(['Sort the garage']);
    expect(view.oneOffs.rows.find((r) => r.title === 'Try the ramen place')?.c.picked).toBe(true);
  });

  it('keeps a Later task picked here in the Later group while the step stays, as every row keeps its place', async () => {
    const { db, clock, view: entered, again } = await load(seed);
    await transact(db, clock, async (w) => {
      await w.create('week_pick', { week_start: WEEK, task_id: 'o4', minutes: 90 }, weekPickId(WEEK, 'o4'));
      await w.set('task', 'o4', { later_on: null, later_until: null });
    });
    const held = holdOrder((await again()).view, entered);
    expect(groups(held).at(-1)).toEqual(['Later', ['Try the ramen place', 'Sort the garage']]);
    expect(held.oneOffs.rows.find((r) => r.title === 'Try the ramen place')?.c.picked).toBe(true);
  });

  it('with the setting off, is Pick as it was: one Later or no date group, the marks unread', async () => {
    const { view } = await load(seed, false);
    expect(groups(view)).toEqual([
      ['This week', ['Paint the fence']],
      ['Later or no date', ['Fix the gate', 'Renew passport', 'Try the ramen place', 'Sort the garage', 'Learn to juggle']],
    ]);
    expect(view.oneOffs.rows.every((r) => !r.back)).toBe(true);
    expect(titles(view.backlogs[0]!.rows)).toEqual(['Watch a shaping video', 'Try a sourdough class']);
    expect(view.backlogs[0]!.later).toEqual([]);
  });
});
