// What Week's model works out once, however long the history: it's worked out again after every change, on Today too.
// Asking the device for its zone builds a formatter, and the lists that leave a task with a day to that day's band asked
// for every task on every draw: on a long history, seconds of each in the slowed-down page of
// e2e/stack/history-journey.spec.ts.

import { describe, expect, it, vi } from 'vitest';
import { ensureBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import { dayFields } from '../../../core/dayList';
import { instantMs, toInstant } from '../../../core/dates';
import { applyPlanChange, gatherPlans } from '../../../core/plan';
import { inboxIds } from '../../../core/queries';
import { outcomeId, setWeekPick, transact } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { saveTask } from '../../../core/tasks';
import { openTestDb } from '../../../platform/node-sqlite';
import { loadPlanning, weekModel as planningModel } from '../planning/model';
import { pickModel } from '../planning/pick/model';
import { loadWeek, noDayRows, weekModel } from './data';

it("reads the device's zone once, however many tasks its lists check", async () => {
  const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
  const db = await openTestDb();
  await transact(db, clock, async (w) => {
    for (let i = 0; i < 10; i++) {
      await w.create('task', { kind: 'one_off', title: `Errand ${i}`, estimate_min: 30 });
      await w.create('task', { kind: 'one_off', title: `Dated errand ${i}`, estimate_min: 30, ...dayFields('2026-11-04') });
    }
  });
  const device = { now: clock.now, zone: vi.fn(clock.zone) };
  const model = weekModel(await loadWeek(db, clock, '2026-11-02'), device);
  // Each draw asks for the list to add from again.
  expect(model.addList().flatMap((g) => g.rows)).toHaveLength(10);
  model.addList();
  expect(device.zone).toHaveBeenCalledTimes(1);
});

// Each card's suggested times say which days are tight, which adds up a day's open time minute by minute. Added up again
// for every card, a year's 42 missed tasks took the model from 11 to 73 ms on a developer's Mac, after every change.
it("adds up each day's open time once, however many cards of missed work wait", async () => {
  // Late on Sunday, so no time is left this week and each card is offered next week's first.
  for (const now of ['2026-11-04T20:00:00Z', '2026-11-09T04:45:00Z']) {
    const minutesTested = async (missed: number) => {
      const clock = fixedClock('2026-11-02T14:00:00Z', 'America/Chicago');
      const db = await openTestDb();
      await transact(db, clock, async (w) => {
        for (let i = 0; i < missed; i++) {
          const id = await w.create('task', { kind: 'one_off', title: `Errand ${i}`, estimate_min: 30 });
          const start = `2026-11-02T${15 + (i % 2)}:${i < 2 ? '00' : '30'}:00.000Z`;
          const block = await w.create('time_block', { task_id: id, start, end: toInstant(instantMs(start) + 30 * 60_000), tz: 'America/Chicago' });
          await w.create('block_outcome', { result: 'not', answered_at: '2026-11-02T18:00:00.000Z' }, outcomeId(block));
        }
      });
      clock.set(now);
      const data = await loadWeek(db, clock, '2026-11-02');
      let tested = 0;
      const [asleep] = data.settings.availability;
      Object.defineProperty(asleep!, 'one_offs', { get: () => (tested++, true) });
      const model = weekModel(data, clock);
      expect(model.waiting.filter((x) => x.carried)).toHaveLength(missed);
      expect(model.waiting.every((x) => x.offers.length > 0)).toBe(true);
      return tested;
    };
    // A card still looks for its own time in each day, but never over a whole day's minutes again.
    expect((await minutesTested(4)) - (await minutesTested(1))).toBeLessThan(3 * 24 * 60);
  }
});

// A deadline says when a task must be done by. It never plans it, and never stops it being planned.
describe('a task with a deadline', () => {
  const MON = '2026-11-02';
  const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
  const read = async (seed: (w: Writer) => Promise<unknown>) => {
    const db = await openTestDb();
    await transact(db, clock, seed);
    const data = await loadWeek(db, clock, MON);
    return { data, model: weekModel(data, clock) };
  };
  const task = (w: Writer, id: string, due: string, fields: object = {}) =>
    w.create('task', { kind: 'one_off', title: id, estimate_min: 60, ...dayFields(due, null, { deadline: true }), ...fields }, id);
  const missed = async (w: Writer, id: string) => {
    await w.create('time_block', { task_id: id, start: '2026-11-02T15:00:00Z', end: '2026-11-02T15:30:00Z', tz: 'America/Chicago' }, `b-${id}`);
    await w.create('block_outcome', { result: 'not', answered_at: '2026-11-02T16:00:00Z' }, outcomeId(`b-${id}`));
  };

  it('is in the week it was added to, however far off it is due, saying when', async () => {
    const { model } = await read(async (w) => {
      await task(w, 'far', '2026-11-23');
      await task(w, 'near', '2026-11-04');
      for (const id of ['far', 'near']) await setWeekPick(w, MON, id, 60);
    });
    expect(model.waiting.map((x) => [x.id, 'due' in x && x.due]).sort()).toEqual([['far', 'Due Mon Nov 23'], ['near', 'Due Wed']]);
  });

  it('comes back to the week when its block is missed', async () => {
    const { model } = await read(async (w) => (await task(w, 'far', '2026-11-23'), missed(w, 'far')));
    expect(model.waiting).toMatchObject([{ id: 'far', carried: { result: 'not' } }]);
  });

  it('is offered times up to it, not from it', async () => {
    const { model, data } = await read((w) => task(w, 'fri', '2026-11-06'));
    const dates = model.itemFor(data.records.tasks.find((t) => t.id === 'fri')!).offers.map((o) => o.date);
    expect(dates.length).toBeGreaterThan(0);
    expect(dates.every((d) => d <= '2026-11-06')).toBe(true);
    expect(dates[0]! < '2026-11-06').toBe(true);
  });

  it("isn't the week's until it's added to it or given a day in it, and only then counts", async () => {
    const due = await read((w) => task(w, 'fri', '2026-11-06'));
    expect(due.model.waiting).toEqual([]);
    expect(due.model.numbers.planned.total).toBe(0);
    expect(due.model.days['2026-11-06']!.map((r) => [r.task.id, r.reason])).toEqual([['fri', 'deadline']]);
    const planned = await read((w) => task(w, 'fri', '2026-11-06', { planned_for: { from: '2026-11-04' } }));
    expect(planned.model.numbers.planned.total).toBe(60);
    expect(planned.model.days['2026-11-04']!.map((r) => [r.task.id, r.reason, r.due])).toEqual([['fri', 'own', '2026-11-06']]);
    expect(planned.model.days['2026-11-06']).toEqual([]);
  });
});

// The week of Mon Nov 2, 2026, seen from its Monday at 2pm in Chicago.
describe('the tasks a day\'s list offers under No day yet', () => {
  const MON = '2026-11-02';
  const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
  const read = async (seed: (w: Writer) => Promise<unknown>, week = MON) => {
    const db = await openTestDb();
    await transact(db, clock, seed);
    const data = await loadWeek(db, clock, week);
    const model = weekModel(data, clock);
    return { model, rows: noDayRows(model.noDay, [...data.blocks, ...data.ahead], MON) };
  };
  const seed = async (w: Writer) => {
    await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    const block = (id: string, task_id: string, start: string, end: string) => w.create('time_block', { task_id, start, end, tz: 'America/Chicago' }, id);
    const pick = async (id: string, fields: object, minutes: number, week = MON) => {
      await w.create('task', { kind: 'one_off', title: id, estimate_min: minutes, ...fields }, id);
      await setWeekPick(w, week, id, minutes);
    };
    await pick('notes', { kind: 'project', project_id: 'p' }, 45);
    await pick('gate', {}, 30);
    await pick('dated', dayFields('2026-11-04'), 30);
    await pick('placed', {}, 30);
    await block('b1', 'placed', '2026-11-03T15:00:00Z', '2026-11-03T15:30:00Z');
    // Two of its three hours placed.
    await pick('slides', { kind: 'project', project_id: 'p' }, 180);
    await block('b2', 'slides', '2026-11-03T16:00:00Z', '2026-11-03T18:00:00Z');
    await pick('next', {}, 30, '2026-11-09');
    // Not picked for any week, so it isn't waiting.
    await w.create('task', { kind: 'one_off', title: 'someday' }, 'someday');
    // Missed, and a repeat's missed time.
    await w.create('task', { kind: 'one_off', title: 'bank', estimate_min: 15 }, 'bank');
    await block('b3', 'bank', '2026-11-02T15:00:00Z', '2026-11-02T15:15:00Z');
    await w.create('block_outcome', { result: 'not', answered_at: '2026-11-02T16:00:00Z' }, outcomeId('b3'));
    await w.create('task', { kind: 'one_off', title: 'plants', estimate_min: 15, schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-28' }, next_due: '2026-11-04' }, 'plants');
    await block('b4', 'plants', '2026-10-28T15:00:00Z', '2026-10-28T15:15:00Z');
    await w.create('block_outcome', { result: 'not', answered_at: '2026-10-28T16:00:00Z' }, outcomeId('b4'));
    await w.create('practice', { title: 'Piano', target_min: 90, per: 'week', sessions: 3, state: 'active' }, 'piano');
    await w.create('practice', { title: 'Run', target_min: 30, per: 'day', days: [3], state: 'active' }, 'run');
  };

  it("are Unscheduled's, all but practices' sessions, which take a time rather than a day", async () => {
    const { model, rows } = await read(seed);
    expect(model.noDay.map((x) => x.id).sort()).toEqual(['bank', 'gate', 'notes', 'plants', 'slides']);
    expect(model.waiting.filter((x) => !model.noDay.includes(x)).every((x) => x.practice)).toBe(true);
    expect(model.toSchedule.count).toBe(rows.length + model.waiting.reduce((n, x) => n + (x.sessions ?? 0), 0));
  });

  it('say what didn\'t get done and what is partly placed, and take a day unless they repeat or have a block', async () => {
    const { rows } = await read(seed);
    const of = (id: string) => rows.find((r) => r.task.id === id);
    expect(of('notes')).toMatchObject({ canHaveDay: true, news: '' });
    expect(of('bank')).toMatchObject({ canHaveDay: true, news: 'Not done today' });
    expect(of('plants')).toMatchObject({ canHaveDay: false, news: 'Not done Oct 28' });
    expect(of('slides')).toMatchObject({ canHaveDay: false, news: '1h of 3h left' });
  });

  it("are the week shown's", async () => {
    expect((await read(seed, '2026-11-09')).rows.map((r) => r.task.id)).toEqual(['next']);
  });
});

it("counts a task picked for this week in the week of the day it's then given", async () => {
  const [WEEK, NEXT] = ['2026-11-02', '2026-11-09'];
  const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
  const db = await openTestDb();
  await transact(db, clock, async (w) => {
    await w.create('task', { kind: 'one_off', title: 'Fix the gate', estimate_min: 60 }, 'gate');
    await setWeekPick(w, WEEK, 'gate', 60);
  });
  const planned = async () => {
    const [here, next] = [weekModel(await loadWeek(db, clock, WEEK), clock), weekModel(await loadWeek(db, clock, NEXT), clock)];
    return { here: here.numbers.planned.total, unscheduled: here.toSchedule.count, next: next.numbers.planned.total };
  };
  const give = (day: string) => transact(db, clock, (w) => saveTask(w, 'gate', dayFields(day), clock));
  expect(await planned()).toEqual({ here: 60, unscheduled: 1, next: 0 });
  const undo = await give('2026-11-11');
  expect(await planned()).toEqual({ here: 0, unscheduled: 0, next: 60 });
  await transact(db, clock, (w) => applyPlanChange(w, undo));
  expect(await planned()).toEqual({ here: 60, unscheduled: 1, next: 0 });
  // Next week and back: the day alone puts it in this week.
  await give('2026-11-11');
  await give('2026-11-05');
  expect(await planned()).toEqual({ here: 60, unscheduled: 0, next: 0 });
});

// Thursday, Nov 19, 2026, in the week of Mon Nov 16, planned on Sunday evening.
describe('work passed over when the week was planned', () => {
  const [WEEK, NEXT] = ['2026-11-16', '2026-11-23'];
  const clock = fixedClock('2026-11-19T16:00:00Z', 'America/Chicago');
  const SUNDAY = '2026-11-16T00:00:00Z';
  const finish = (w: Writer, week: string, at: string) => w.create('week_plan', { week_start: week, finished_at: at }, `week:${week}`);
  /** A task whose hour on `day` was answered Not done that evening. */
  const missed = async (w: Writer, id: string, day: string, fields: object = { kind: 'one_off' }) => {
    await w.create('task', { kind: 'one_off', title: id, estimate_min: 60, ...fields }, id);
    await w.create('time_block', { task_id: id, start: `${day}T15:00:00Z`, end: `${day}T16:00:00Z`, tz: 'America/Chicago' }, `b-${id}`);
    await w.create('block_outcome', { result: 'not', answered_at: `${day}T23:00:00Z` }, outcomeId(`b-${id}`));
  };
  const repeat = { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-04' } as const;
  /** Six tasks missed before the plan and left out of it, one of each kind that can be. */
  const PASSED = ['errand', 'chapter', 'paused', 'backlog', 'repeat', 'months-old'];
  const passedOver = async (w: Writer) => {
    await w.create('objective', { title: 'Write a book', state: 'active' }, 'goal');
    await w.create('project', { title: 'Draft one', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'draft');
    await w.create('project', { title: 'Kitchen', state: 'paused', start: '2026-10-01', end: '2026-12-31' }, 'kitchen');
    await missed(w, 'errand', '2026-11-12');
    await missed(w, 'chapter', '2026-11-12', { kind: 'project', project_id: 'draft' });
    await missed(w, 'paused', '2026-11-12', { kind: 'project', project_id: 'kitchen' });
    await missed(w, 'backlog', '2026-11-12', { kind: 'project', project_id: await ensureBacklog(w, 'goal', clock) });
    await missed(w, 'repeat', '2026-11-11', { kind: 'one_off', schedule: repeat, next_due: '2026-11-25' });
    await missed(w, 'months-old', '2026-09-10');
  };
  const read = async (seed: (w: Writer) => Promise<unknown>, at = clock) => {
    const db = await openTestDb();
    await transact(db, at, seed);
    const data = await loadWeek(db, at, WEEK);
    const model = weekModel(data, at);
    return { model, ids: model.waiting.map((x) => x.id).sort(), noDay: noDayRows(model.noDay, [...data.blocks, ...data.ahead], '2026-11-19').map((r) => r.task.id).sort() };
  };

  it("isn't unscheduled this week, nor in its count or time, while picks, what's missed since and practices are", async () => {
    const { model, ids, noDay } = await read(async (w) => {
      await finish(w, WEEK, SUNDAY);
      await passedOver(w);
      await missed(w, 'since', '2026-11-18');
      await missed(w, 'again', '2026-11-12');
      await setWeekPick(w, WEEK, 'again', 60);
      await w.create('task', { kind: 'one_off', title: 'picked', estimate_min: 30 }, 'picked');
      await setWeekPick(w, WEEK, 'picked', 30);
      await w.create('practice', { title: 'Piano', target_min: 60, per: 'week', sessions: 2, state: 'active' }, 'piano');
    });
    expect(ids).toEqual(['again', 'piano', 'picked', 'since']);
    expect(noDay).toEqual(['again', 'picked', 'since']);
    expect(model.toSchedule).toEqual({ count: 5, minutes: 210 });
    expect(PASSED.some((id) => model.cards.some((x) => x.id === id) || model.unscheduled.some((x) => x.id === id))).toBe(false);
  });

  it('is still there to add to the week, under One offs or its project, and takes a time from its popup', async () => {
    const { model } = await read(async (w) => {
      await finish(w, WEEK, SUNDAY);
      await passedOver(w);
    });
    const under = Object.fromEntries(model.addGroups.map((g) => [g.name, g.rows.map((r) => r.task.id).sort()]));
    expect(under['One offs']).toEqual(['errand', 'months-old', 'repeat']);
    expect(under['Draft one']).toEqual(['chapter']);
    expect(under['Write a book, No project']).toEqual(['backlog']);
    expect(under['Needs a new time']).toBeUndefined();
    const errand = model.addGroups.flatMap((g) => g.rows).find((r) => r.task.id === 'errand')!.task;
    expect(model.canChoose('errand')).toBe(true);
    expect(model.itemFor(errand).offers.length).toBeGreaterThan(0);
  });

  // What leaves the week's list is still found: in Pick tasks, or in the one place its kind lives.
  it("waits in Pick tasks' Needs a new time, or where its kind lives", async () => {
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await finish(w, WEEK, SUNDAY);
      await passedOver(w);
      const dated = (id: string, fields: object) => w.create('task', { kind: 'one_off', title: id, estimate_min: 20, ...fields }, id);
      await dated('dated', dayFields('2026-11-12'));
      await dated('due', dayFields('2026-11-13', null, { deadline: true }));
      await dated('dated-chapter', { kind: 'project', project_id: 'draft', ...dayFields('2026-11-12') });
      await dated('note', { kind: 'inbox', ...dayFields('2026-11-12') });
    });
    for (const week of [WEEK, NEXT]) {
      const plan = await loadPlanning(db, clock, week);
      const view = pickModel(plan, planningModel(plan, clock), clock);
      expect(view.newTime.rows.map((r) => r.c.task.id).sort()).toEqual(['backlog', 'chapter', 'dated', 'dated-chapter', 'due', 'errand', 'repeat']);
      // Missed 4 weeks ago or more, it's a one off like any other.
      expect(view.oneOffs.rows.map((r) => r.c.task.id)).toEqual(['months-old']);
    }
    // A paused project's is in its project, and an Inbox item is in the Inbox.
    const { records } = await loadWeek(db, clock, WEEK);
    expect(gatherPlans(records.projects, records.milestones, records.tasks).find((p) => p.project.id === 'kitchen')!.tasks.map((t) => t.id)).toEqual(['paused']);
    expect(await inboxIds(db)).toEqual(['note']);
  });

  it("waits until the week is planned, when it was missed since the last one was", async () => {
    const before = async (w: Writer) => {
      await finish(w, '2026-11-09', '2026-11-09T00:00:00Z');
      await missed(w, 'errand', '2026-11-12');
      await missed(w, 'older', '2026-11-05');
    };
    expect((await read(before)).ids).toEqual(['errand']);
    expect((await read(async (w) => (await before(w), finish(w, WEEK, SUNDAY)))).ids).toEqual([]);
  });

  it("is offered next week's first time in its popup too, once nothing fits this one", async () => {
    const late = fixedClock('2026-11-23T03:30:00Z', 'America/Chicago'); // Sunday at 9:30pm, too late for an hour.
    const { model } = await read(async (w) => (await finish(w, WEEK, SUNDAY), missed(w, 'since', '2026-11-18')), late);
    const task = model.waiting.find((x) => x.id === 'since')!.task!;
    expect(model.itemFor(task).offers.map((o) => o.date)).toEqual([NEXT]);
  });

  it("stays in this week's once next week is planned without it", async () => {
    const friday = fixedClock('2026-11-20T22:00:00Z', 'America/Chicago');
    const { ids } = await read(async (w) => {
      await finish(w, WEEK, SUNDAY);
      await missed(w, 'since', '2026-11-18');
      await finish(w, NEXT, '2026-11-20T21:00:00Z');
    }, friday);
    expect(ids).toEqual(['since']);
  });

  describe("missed work's suggested times", () => {
    const offered = async (seed: (w: Writer) => Promise<unknown>, at = clock) => {
      const { model } = await read(async (w) => (await finish(w, WEEK, SUNDAY), await missed(w, 'since', '2026-11-18'), seed(w)), at);
      return model.waiting.find((x) => x.id === 'since')!.offers.map((o) => o.date);
    };
    const late = fixedClock('2026-11-23T03:30:00Z', 'America/Chicago'); // Sunday at 9:30pm, too late for an hour.

    it("come before its milestone is due, not just on the emptiest day", async () => {
      const dates = await offered(async (w) => {
        await w.create('project', { title: 'Bread', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
        await w.create('milestone', { project_id: 'p', title: 'A starter that rises', due: '2026-11-20' }, 'm');
        await w.set('task', 'since', { kind: 'project', project_id: 'p', milestone_id: 'm' });
        for (const day of ['2026-11-19', '2026-11-20']) await w.create('time_block', { task_id: 'x', start: `${day}T22:00:00Z`, end: `${day}T23:00:00Z`, tz: 'America/Chicago' });
      });
      expect(dates[0]! <= '2026-11-20').toBe(true);
    });

    it("are next week's first once nothing fits this one, off the days Shift days kept free", async () => {
      expect(await offered(async () => undefined, late)).toEqual([NEXT]);
      expect(await offered((w) => w.create('week_plan', { week_start: NEXT, kept_free_days: [NEXT] }, `week:${NEXT}`), late)).toEqual(['2026-11-24']);
    });
  });

  // Once a row of its own on Today, "4 need a new time".
  describe('a task whose day went by last week', () => {
    const LAST = '2026-11-09';
    const left = async (w: Writer) => {
      await w.create('project', { title: 'Draft one', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'draft');
      const dated = (id: string, fields: object) => w.create('task', { kind: 'one_off', title: id, estimate_min: 20, ...fields }, id);
      await dated('day', dayFields('2026-11-12'));
      await dated('run', dayFields('2026-11-10', '2026-11-13'));
      await dated('deadline', dayFields('2026-11-13', null, { deadline: true }));
      await dated('hours', dayFields('2026-11-13', null, { between: { from: 900, to: 1020 } }));
      await dated('chapter', { kind: 'project', project_id: 'draft', ...dayFields('2026-11-12') });
      await dated('note', { kind: 'inbox', ...dayFields('2026-11-12') });
      // From the week before that, when last week's plan passed it over.
      await dated('older', dayFields('2026-11-05'));
    };
    const ALL = ['chapter', 'day', 'deadline', 'hours', 'note', 'run'];

    it('is unscheduled until this week is planned, saying the day it had, and takes a day again', async () => {
      const { model, ids, noDay } = await read(async (w) => {
        await finish(w, LAST, '2026-11-09T00:00:00Z');
        await left(w);
      });
      expect(ids).toEqual(ALL);
      expect(noDay).toEqual(ALL);
      expect(model.toSchedule).toEqual({ count: 6, minutes: 120 });
      const line = (id: string) => model.waiting.find((x) => x.id === id)!.line;
      expect([line('day'), line('run'), line('deadline')]).toEqual(['20m · Was for Thu Nov 12', '20m · Was for Fri Nov 13', '20m · Was due Fri Nov 13']);
    });

    it("isn't once the week is planned without it, and with no plan at all every one is", async () => {
      expect((await read(async (w) => (await left(w), finish(w, WEEK, SUNDAY)))).ids).toEqual([]);
      expect((await read(left)).ids).toEqual([...ALL, 'older'].sort());
    });

    it('is there once, when its time last week was answered Not done or it was picked again', async () => {
      const { ids } = await read(async (w) => {
        await finish(w, LAST, '2026-11-09T00:00:00Z');
        await missed(w, 'errand', '2026-11-12', dayFields('2026-11-12'));
        await w.create('task', { kind: 'one_off', title: 'again', estimate_min: 20, ...dayFields('2026-11-12') }, 'again');
        await setWeekPick(w, WEEK, 'again', 20);
      });
      expect(ids).toEqual(['again', 'errand']);
    });
  });
});
