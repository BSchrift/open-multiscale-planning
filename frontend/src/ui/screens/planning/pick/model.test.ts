// Pick's rule for this stretch, on the proposal's sample week: filters hide only what can wait. Each walk case from
// "How nothing gets missed" has a test here; the focus and layout parts are in pick.test.tsx and the e2e run.

import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../../../core/clock';
import { outcomeId, transact, updateSettings, weekPickId, weekPlanId } from '../../../../core/records';
import { closeTask, tickOneOff } from '../../../../core/tasks';
import type { Writer } from '../../../../core/records';
import { openTestDb } from '../../../../platform/node-sqlite';
import { loadFit, loadPlanning, weekFit, weekModel } from '../model';
import { holdOrder, needWords, pickModel } from './model';
import type { PickView } from './model';
import type { TagFilter } from '../../../../core/tags';

// Monday Nov 16, 2pm in Chicago. This stretch is Oct 1 to Dec 31, planned.
const NOW = '2026-11-16T20:00:00Z';
const WEEK = '2026-11-16';

async function viewOf(seed: (w: Writer) => Promise<void>, now = NOW, week = WEEK, tags: TagFilter | null = null): Promise<PickView> {
  const clock = fixedClock(now, 'America/Chicago');
  const db = await openTestDb();
  await transact(db, clock, seed);
  const data = await loadPlanning(db, clock, week);
  return pickModel(data, weekModel(data, clock), clock, tags);
}

const pick = (w: Writer, week: string, task: string, minutes: number) => w.create('week_pick', { week_start: week, task_id: task, minutes }, weekPickId(week, task));
const task = (w: Writer, id: string, project: string, milestone: string | null, title: string, estimate: number | null, extra = {}) =>
  w.create('task', { kind: 'project', project_id: project, milestone_id: milestone, title, estimate_min: estimate, ...extra }, id);

/** The proposal's sample week, near enough: every way a task could go unseen has a project here. */
async function sample(w: Writer) {
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
  // Overdue from the last stretch: its milestone was due Sep 28, and nothing of it is in this stretch's plan.
  await w.create('project', { title: 'Sort the photo albums', state: 'active', start: '2026-07-01', end: '2027-01-31' }, 'photo');
  await w.create('milestone', { project_id: 'photo', title: 'Scan the 1990s albums', due: '2026-09-28' }, 'scan');
  await task(w, 'p1', 'photo', 'scan', 'Scan the first box', 60, { done_at: '2026-09-20T15:00:00Z' });
  await task(w, 'p2', 'photo', 'scan', 'Scan the last box', 90);
  // In this stretch: an overdue milestone, one later in it, and one with no date.
  await w.create('project', { title: 'Write the quarterly report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
  await w.create('milestone', { project_id: 'report', title: 'Gather notes', due: '2026-11-09' }, 'notes');
  await w.create('milestone', { project_id: 'report', title: 'Draft chapters', due: '2026-11-27' }, 'draft');
  await w.create('milestone', { project_id: 'report', title: 'Print and bind' }, 'print');
  await task(w, 'r1', 'report', 'notes', 'Collect the sources', 120);
  await task(w, 'r2', 'report', 'notes', 'Interview the finance team', 60);
  await task(w, 'r3', 'report', 'draft', 'Write chapter one', 240);
  await task(w, 'r4', 'report', 'draft', 'Make the charts', null);
  await task(w, 'r5', 'report', 'print', 'Get a print quote', 30);
  await pick(w, WEEK, 'r1', 120);
  // In this stretch, with a milestone after it, and a task that wasn't done in its block last week.
  await w.create('project', { title: 'Kitchen renovation', state: 'active', start: '2026-09-01', end: '2027-03-31' }, 'kitchen');
  await w.create('milestone', { project_id: 'kitchen', title: 'Pick the cabinets', due: '2026-11-30' }, 'cabinets');
  await w.create('milestone', { project_id: 'kitchen', title: 'Book the fitters', due: '2027-01-15' }, 'fitters');
  await task(w, 'k1', 'kitchen', 'cabinets', 'Visit the showroom', 120, { done_at: '2026-10-10T15:00:00Z', estimate_min: 400 });
  await task(w, 'k2', 'kitchen', 'cabinets', 'Get three quotes', 90);
  await task(w, 'k3', 'kitchen', 'cabinets', 'Measure the walls', 60);
  await task(w, 'k4', 'kitchen', 'fitters', 'Ask neighbours for fitter recommendations', 30);
  await w.create('time_block', { task_id: 'k3', start: '2026-11-12T23:00:00Z', end: '2026-11-13T00:00:00Z', tz: 'America/Chicago' }, 'tbk3');
  await w.create('block_outcome', { result: 'not', answered_at: '2026-11-13T00:05:00Z' }, outcomeId('tbk3'));
  // Outside this stretch, but a task of it is in the week.
  await w.create('project', { title: 'Build the garden shed', state: 'active', start: '2026-09-01', end: '2027-04-30' }, 'shed');
  await w.create('milestone', { project_id: 'shed', title: 'Lay the base', due: '2027-02-06' }, 'base');
  await w.create('milestone', { project_id: 'shed', title: 'Raise the walls', due: '2027-03-20' }, 'walls');
  await task(w, 's1', 'shed', 'base', 'Draw the plans', 120);
  await task(w, 's2', 'shed', 'base', 'Order the timber', 30);
  await task(w, 's3', 'shed', 'walls', 'Buy the cladding', 60);
  await task(w, 's4', 'shed', 'walls', 'Book a helper', 30);
  await pick(w, WEEK, 's1', 60);
  // Outside this stretch, on track, and nothing of it needs you.
  await w.create('project', { title: 'Write a cookbook', state: 'active', start: '2026-06-01', end: '2027-05-31' }, 'cookbook');
  await w.create('milestone', { project_id: 'cookbook', title: 'Draft ten recipes', due: '2027-03-01' }, 'recipes');
  await task(w, 'c0', 'cookbook', null, 'Plan the book', 900, { done_at: '2026-08-01T15:00:00Z' });
  for (const [id, title, minutes] of [['c1', 'List the recipes', 60], ['c2', 'Test the bread recipe', 120], ['c3', 'Photograph the dishes', 180], ['c4', 'Find a printer', 30]] as const) {
    await task(w, id, 'cookbook', 'recipes', title, minutes);
  }
  // Behind pace outside this stretch, with an undated milestone and a task with no estimate.
  await w.create('project', { title: 'Learn the guitar', state: 'active', start: '2026-05-01', end: '2027-01-31' }, 'guitar');
  await w.create('milestone', { project_id: 'guitar', title: 'Learn three songs' }, 'songs');
  await task(w, 'g1', 'guitar', 'songs', 'Practise the chords', 30);
  await task(w, 'g2', 'guitar', 'songs', 'Learn the first song', 60);
  await task(w, 'g3', 'guitar', 'songs', 'Record it', null);
  // Made since this stretch was planned, and in no stretch's plan yet.
  await w.create('project', { title: 'Plan the garden', state: 'active', start: '2026-09-01', end: '2027-02-28', added_on: '2026-11-10' }, 'garden');
  await task(w, 'pg1', 'garden', null, 'Choose the beds', 60);
  await task(w, 'pg2', 'garden', null, 'Measure the plot', null);
  // Paused, so it can't be planned now.
  await w.create('project', { title: 'Learn Spanish', state: 'paused', start: '2026-03-01', end: '2027-03-01' }, 'spanish');
  await task(w, 'sp1', 'spanish', null, 'Book a tutor', 60);
  // One offs: one this week, one due this week but not in it, one with no date; and two still in the Inbox.
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 45, schedule: { type: 'once', from: '2026-11-18' } }, 'o1');
  await w.create('task', { kind: 'one_off', title: 'Pay the water bill', estimate_min: 20, schedule: { type: 'once', from: '2026-11-20' } }, 'o2');
  await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once' } }, 'o3');
  await pick(w, WEEK, 'o1', 45);
  await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Fix the shelf' }, 'i2');
}

const project = (v: PickView, title: string) => v.projects.find((p) => p.plan.project.title === title)!;
const group = (v: PickView, title: string, head: RegExp) => project(v, title).groups.find((g) => head.test(g.head))!;
const titles = (rows: readonly { title: string }[]) => rows.map((r) => r.title);

describe('Pick: what this stretch means', () => {
  it("filters only once this stretch is planned, and says why it doesn't otherwise", async () => {
    const v = await viewOf(sample);
    expect(v.filter).toBe(true);
    expect(v.stretches).toEqual([{ start: '2026-10-01', end: '2026-12-31' }]);

    const unplanned = await viewOf(async (w) => {
      await sample(w);
      await updateSettings(w, { plan_stretch: {} });
    });
    expect(unplanned.filter).toBe(false);
    expect(unplanned.why).toEqual({ unplanned: { start: '2026-10-01', end: '2026-12-31' } });
    expect(unplanned.projects.every((p) => p.shown && !p.reason && p.groups.every((g) => !g.folded))).toBe(true);

    const none = await viewOf(async (w) => {
      await sample(w);
      await updateSettings(w, { plan_cadence: null });
    });
    expect(none.filter).toBe(false);
    expect(none.why).toBe('no cadence');
    expect(none.stretch).toBeUndefined();
  });

  it('walk case 1: work that needs you from outside this stretch shows, with the reason, first by date', async () => {
    const v = await viewOf(sample);
    const photo = v.projects[0]!;
    expect(photo.plan.project.title).toBe('Sort the photo albums');
    expect(photo).toMatchObject({ inStretch: false, shown: true });
    expect(photo.reason).toMatchObject({ long: 'Overdue, from last stretch', short: 'Overdue, last stretch', sr: 'overdue from the last stretch, outside this stretch' });
    expect(group(v, 'Sort the photo albums', /^Scan the 1990s albums/)).toMatchObject({ must: true, folded: false, short: 'Scan the 1990s albums, overdue' });
    expect(titles(group(v, 'Sort the photo albums', /^Scan/).rows)).toEqual(['Scan the last box']);
  });

  it('walk case 2: with the next stretch planned early, both plans count, and only work in neither folds, under its own date', async () => {
    const v = await viewOf(
      async (w) => {
        await updateSettings(w, { plan_stretch: { last_planned: '2027-01-01' } });
        await w.create('project', { title: 'Kitchen renovation', state: 'active', start: '2026-09-01', end: '2027-06-30' }, 'kitchen');
        await w.create('milestone', { project_id: 'kitchen', title: 'Fit the worktops', due: '2026-12-20' }, 'tops');
        await w.create('milestone', { project_id: 'kitchen', title: 'Book the fitters', due: '2027-01-15' }, 'fitters');
        await w.create('milestone', { project_id: 'kitchen', title: 'Order the appliances', due: '2027-04-10' }, 'apps');
        await task(w, 'k1', 'kitchen', 'tops', 'Choose the worktop', 60);
        await task(w, 'k2', 'kitchen', 'fitters', 'Ask neighbours for fitter recommendations', 30);
        await task(w, 'k3', 'kitchen', 'apps', 'Pick the fridge', 120);
      },
      '2026-12-07T20:00:00Z',
      '2026-12-07',
    );
    expect(v.stretches).toEqual([{ start: '2026-10-01', end: '2026-12-31' }, { start: '2027-01-01', end: '2027-03-31' }]);
    expect(v.stretch).toEqual({ start: '2026-10-01', end: '2026-12-31' });
    const k = project(v, 'Kitchen renovation');
    expect(k.groups.map((g) => [g.head, g.folded])).toEqual([
      ['Fit the worktops, due Dec 20', false],
      ['Book the fitters, due Jan 15', false],
      ['Order the appliances, due Apr 10', true],
    ]);
    expect(k.groups[2]!.counts).toBe('1 task, 2h');
  });

  it('walk case 3: a milestone with no date never folds in a stretch project; elsewhere a new one shows, tagged New milestone', async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      await w.create('project', { title: 'Build a pond', state: 'active', start: '2026-08-01', end: '2027-05-31' }, 'pond');
      await w.create('milestone', { project_id: 'pond', title: 'Dig the hole', due: '2027-04-01' }, 'dig');
      await w.create('milestone', { project_id: 'pond', title: 'Paint the liner', added_on: '2026-11-12' }, 'liner');
      await task(w, 'pd0', 'pond', null, 'Draw the pond', 600, { done_at: '2026-09-01T15:00:00Z' });
      await task(w, 'pd1', 'pond', 'dig', 'Hire a digger', 60);
      await task(w, 'pd2', 'pond', 'liner', 'Choose a colour', 15);
    });
    expect(group(v, 'Write the quarterly report', /^Print and bind/)).toMatchObject({ outside: false, folded: false });
    const pond = project(v, 'Build a pond');
    expect(pond).toMatchObject({ shown: true, reason: { long: 'New milestone, outside this stretch', short: 'New milestone' } });
    expect(pond.groups.map((g) => [g.head.split(',')[0], g.folded])).toEqual([
      ['Dig the hole', true],
      ['Paint the liner', false],
    ]);
  });

  it('walk case 4: a project behind pace outside this stretch shows in place with the reason, its tasks folded with a count', async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      await w.create('project', { title: 'Learn to sail', state: 'active', start: '2026-09-01', end: '2027-03-31' }, 'sail');
    });
    const guitar = project(v, 'Learn the guitar');
    expect(guitar.status.pill).toBe('Behind');
    expect(guitar).toMatchObject({ inStretch: false, shown: true, more: 3, reason: { long: 'Behind pace, outside this stretch', short: 'Behind pace' } });
    expect(guitar.groups).toHaveLength(1);
    expect(guitar.groups[0]).toMatchObject({ folded: true, counts: '3 tasks, 1h 30m, 1 with no estimate' });
    // No tasks shows the same way.
    expect(project(v, 'Learn to sail')).toMatchObject({ shown: true, reason: { short: 'No tasks' } });
  });

  it('walk case 5: a task that needs a new time is in one group above the projects, once, and counts in "need you" until it is answered', async () => {
    const v = await viewOf(sample);
    expect(v.newTime.rows.map((r) => [r.title, r.where, r.missed])).toEqual([['Measure the walls', 'Kitchen renovation', 'Missed Thu Nov 12 · 1h']]);
    expect(v.newTime.minutes).toBe(60);
    expect(project(v, 'Kitchen renovation').groups.flatMap((g) => titles(g.rows))).not.toContain('Measure the walls');
    expect(titles(v.needYou.newTime)).toEqual(['Measure the walls']);

    const kept = await viewOf(async (w) => {
      await sample(w);
      await pick(w, WEEK, 'k3', 60);
    });
    // Answered, it stays in the group, and counts toward its project's time in the week.
    expect(titles(kept.newTime.rows)).toEqual(['Measure the walls']);
    expect(project(kept, 'Kitchen renovation').planned).toBe(60);
    expect(kept.needYou.newTime).toEqual([]);
  });

  it('Needs a new time takes One offs too, Partly says the time left, and one passed over at the last planning says so', async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      await w.create('task', { kind: 'one_off', title: 'Book the gas check', estimate_min: 30, schedule: { type: 'once' } }, 'o4');
      await w.create('time_block', { task_id: 'o4', start: '2026-11-13T22:00:00Z', end: '2026-11-13T22:30:00Z', tz: 'America/Chicago' }, 'tbo4');
      await w.create('block_outcome', { result: 'not', answered_at: '2026-11-13T23:00:00Z' }, outcomeId('tbo4'));
      await task(w, 'k5', 'kitchen', 'cabinets', 'Sand the doors', 180);
      await w.create('time_block', { task_id: 'k5', start: '2026-11-10T16:00:00Z', end: '2026-11-10T18:00:00Z', tz: 'America/Chicago' }, 'tbk5');
      await w.create('block_outcome', { result: 'partly', remaining_min: 60, answered_at: '2026-11-10T18:05:00Z' }, outcomeId('tbk5'));
      await task(w, 'g4', 'guitar', 'songs', 'Restring it', 30);
      await w.create('time_block', { task_id: 'g4', start: '2026-11-03T23:00:00Z', end: '2026-11-03T23:30:00Z', tz: 'America/Chicago' }, 'tbg4');
      await w.create('block_outcome', { result: 'not', answered_at: '2026-11-04T00:00:00Z' }, outcomeId('tbg4'));
      // Finished after Restring it was answered, without it.
      await w.create('week_plan', { week_start: '2026-11-09', finished_at: '2026-11-08T20:00:00Z' }, weekPlanId('2026-11-09'));
    });
    expect(v.newTime.rows.map((r) => [r.title, r.where, r.missed])).toEqual([
      ['Restring it', 'Learn the guitar', 'Ignored at last planning · 30m'],
      ['Sand the doors', 'Kitchen renovation', 'Partly Tue Nov 10 · 1h left'],
      ['Measure the walls', 'Kitchen renovation', 'Missed Thu Nov 12 · 1h'],
      ['Book the gas check', 'One offs', 'Missed Fri Nov 13 · 30m'],
    ]);
    expect(v.oneOffs.rows.map((r) => r.title)).not.toContain('Book the gas check');
    expect(titles(v.needYou.newTime)).toEqual(['Restring it', 'Sand the doors', 'Measure the walls', 'Book the gas check']);
  });

  it('a task leaves Needs a new time once its missed block is 4 weeks old, and is an ordinary task in its project', async () => {
    const missedOn = (start: string) => async (w: Writer) => {
      await sample(w);
      await w.create('time_block', { task_id: 'k2', start, end: start.replace('T16', 'T17'), tz: 'America/Chicago' }, 'tbk2');
      await w.create('block_outcome', { result: 'not', answered_at: start.replace('T16', 'T18') }, outcomeId('tbk2'));
    };
    // Oct 20 is 27 days before Monday Nov 16; Oct 19 is 28.
    const young = await viewOf(missedOn('2026-10-20T16:00:00Z'));
    expect(titles(young.newTime.rows)).toEqual(['Get three quotes', 'Measure the walls']);
    const old = await viewOf(missedOn('2026-10-19T16:00:00Z'));
    expect(titles(old.newTime.rows)).toEqual(['Measure the walls']);
    expect(titles(group(old, 'Kitchen renovation', /^Pick the cabinets/).rows)).toContain('Get three quotes');
    expect(titles(old.needYou.newTime)).toEqual(['Measure the walls']);
  });

  it('a project with no aim, nothing suggested and nothing that needs you is quiet, for Other projects, in this stretch or not', async () => {
    const v = await viewOf(sample);
    // Behind pace and new since you planned aren't things to answer, so those are too; one with a task in the week isn't.
    expect(v.projects.filter((p) => p.quiet).map((p) => p.plan.project.title).sort()).toEqual(['Kitchen renovation', 'Learn the guitar', 'Plan the garden', 'Write a cookbook']);
  });

  it("lists this stretch's own projects and what needs you first, then the rest, each part soonest first", async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      // In this stretch, but its first date is after the guitar's and the garden's.
      await w.create('project', { title: 'Repaint the hall', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'hall');
      await w.create('milestone', { project_id: 'hall', title: 'Choose the paint', stretch: '2026-10-01' }, 'paint');
      await task(w, 'h1', 'hall', 'paint', 'Buy testers', 30);
    });
    expect(v.projects.map((p) => p.plan.project.title)).toEqual([
      'Sort the photo albums',
      'Write the quarterly report',
      'Kitchen renovation',
      'Build the garden shed',
      'Repaint the hall',
      'Learn the guitar',
      'Plan the garden',
      'Write a cookbook',
    ]);
  });

  it('two overdue milestones are listed once, for the line over the list', async () => {
    const v = await viewOf(sample);
    expect(v.overdue.map((o) => [o.milestone.title, o.plan.project.title, o.due])).toEqual([
      ['Scan the 1990s albums', 'Sort the photo albums', '2026-09-28'],
      ['Gather notes', 'Write the quarterly report', '2026-11-09'],
    ]);
  });

  it("joins what's left from before the week to Needs a new time, with its old date, as Today's row says", async () => {
    const on = (from: string) => ({ schedule: { type: 'once' as const, from }, next_due: from });
    const v = await viewOf(async (w) => {
      await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
      await task(w, 'old', 'p', null, 'Read the chapter 2 notes', 30, on('2026-11-12'));
      await task(w, 'now', 'p', null, 'Outline chapter 3', 30, on('2026-11-17'));
      // On the calendar this week, so not left.
      await task(w, 'placed', 'p', null, 'Draft the summary', 30, on('2026-11-10'));
      await w.create('time_block', { task_id: 'placed', start: '2026-11-18T15:00:00Z', end: '2026-11-18T15:30:00Z' }, 'b');
      await w.create('task', { kind: 'one_off', title: 'Pay the gas bill', estimate_min: 10, deadline: true, ...on('2026-11-11') }, 'gas');
    });
    expect(v.newTime.rows.map((r) => [r.title, r.where, r.missed])).toEqual([
      ['Read the chapter 2 notes', 'Write the report', 'Was for Thu Nov 12 · 30m'],
      ['Pay the gas bill', 'One offs', 'Was due Wed Nov 11 · 10m'],
    ]);
    expect(v.newTime.rows[0]!.meta).toMatch(/Needs a new time: Was for Thu Nov 12/);
    expect(titles(v.needYou.newTime)).toEqual(['Read the chapter 2 notes', 'Pay the gas bill']);
    expect(v.needYou.newTime[1]!.why).toBe('was due Wed Nov 11 · 10m');
  });

  it('walk case 6: every fold names its milestone and date, and counts tasks and time', async () => {
    const v = await viewOf(sample);
    expect(group(v, 'Kitchen renovation', /^Book the fitters/)).toMatchObject({ head: 'Book the fitters, due Jan 15', folded: true, counts: '1 task, 30m' });
    // A milestone with a task in the week shows whole; the other folds.
    expect(group(v, 'Build the garden shed', /^Lay the base/)).toMatchObject({ must: true, folded: false });
    expect(titles(group(v, 'Build the garden shed', /^Lay the base/).rows)).toEqual(['Draw the plans', 'Order the timber']);
    expect(group(v, 'Build the garden shed', /^Raise the walls/)).toMatchObject({ head: 'Raise the walls, due Mar 20', folded: true, counts: '2 tasks, 1h 30m' });
    expect(project(v, 'Build the garden shed').reason).toMatchObject({ long: 'In this week, outside this stretch', sr: '1 task in this week, outside this stretch' });
    // Nothing of the cookbook needs you, so the toggle hides it whole, and counts it by project.
    expect(project(v, 'Write a cookbook')).toMatchObject({ shown: false, more: 4 });
    expect(v.outside.n).toBe(1 + 2 + 3 + 4);
    expect(v.outside.folded).toBe(1 + 2 + 3);
    expect(v.outside.where).toEqual([
      { id: 'kitchen', title: 'Kitchen renovation', n: 1, hidden: false },
      { id: 'shed', title: 'Build the garden shed', n: 2, hidden: false },
      { id: 'guitar', title: 'Learn the guitar', n: 3, hidden: false },
      { id: 'cookbook', title: 'Write a cookbook', n: 4, hidden: true },
    ]);
    expect(v.outside.earliest).toBe('2027-01-15');
  });

  it('walk case 9: a new project shows whole, tagged, until it joins a stretch; with no added_on it is not new', async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      await w.create('project', { title: 'Plan a party', state: 'active', start: '2026-09-01', end: '2027-02-28' }, 'party');
      await task(w, 'pp0', 'party', null, 'Book the hall', 600, { done_at: '2026-09-10T15:00:00Z' });
      await task(w, 'pp1', 'party', null, 'Write the list', 30);
      await w.create('project', { title: 'Learn to knit', state: 'active', start: '2026-09-01', end: '2027-02-28', added_on: '2026-11-11' }, 'knit');
      await w.create('milestone', { project_id: 'knit', title: 'A scarf', stretch: '2027-01-01' }, 'scarf');
      await task(w, 'kn0', 'knit', null, 'Learn the stitches', 600, { done_at: '2026-09-10T15:00:00Z' });
      await task(w, 'kn1', 'knit', 'scarf', 'Buy the wool', 30);
    });
    const garden = project(v, 'Plan the garden');
    expect(garden).toMatchObject({ shown: true, whole: true, reason: { long: 'New since you planned this stretch', short: 'New', tone: 'new' } });
    expect(garden.groups.map((g) => [g.head, g.folded])).toEqual([['Project end, Feb 28', false]]);
    // Older projects have no added_on, which never counts as new.
    expect(project(v, 'Plan a party')).toMatchObject({ shown: false, whole: false });
    // One with a milestone tagged to a stretch has joined planning, so it isn't new.
    expect(project(v, 'Learn to knit')).toMatchObject({ shown: false, whole: false });
  });

  it('walk case 10: no estimate shows on the row, folds count it, and the count before Continue takes it by its date', async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      await w.create('task', { kind: 'one_off', title: 'Book the venue', schedule: { type: 'once', from: '2026-11-19' } }, 'o9');
    });
    expect(group(v, 'Write the quarterly report', /^Draft chapters/).rows.find((r) => r.title === 'Make the charts')).toBeTruthy();
    expect(group(v, 'Learn the guitar', /^Learn three songs/).counts).toMatch(/, 1 with no estimate$/);
    expect(titles(v.needYou.due)).toContain('Book the venue');
  });

  it('walk case 11: One offs always show, as This week and Later or no date, and Inbox items are counted', async () => {
    const v = await viewOf(sample);
    expect(v.oneOffs.groups.map((g) => [g.head, titles(g.rows)])).toEqual([
      ['This week', ['Renew the passport', 'Pay the water bill']],
      ['Later or no date', ['Paint the fence']],
    ]);
    expect(v.inbox).toBe(2);
  });

  it('walk case 12: one number before Continue for everything that needs you and is not in the week or answered', async () => {
    const v = await viewOf(sample);
    expect(titles(v.needYou.questions)).toEqual(['Scan the 1990s albums', 'Gather notes']);
    expect(v.needYou.questions.map((q) => q.where)).toEqual(['Sort the photo albums', 'Write the quarterly report']);
    expect(titles(v.needYou.newTime)).toEqual(['Measure the walls']);
    // An overdue milestone counts once: its tasks aren't counted again as overdue.
    expect(titles(v.needYou.due)).toEqual(['Pay the water bill']);
    const words = needWords(v.needYou);
    expect(words).toMatchObject({
      n: 4,
      line: '1 needs a new time, 2 overdue, 1 due.',
      short: '1 needs a new time, 2 overdue, 1 due',
      link: 'Show the 4 that need you: 1 needs a new time, 2 overdue, 1 due.',
      next: 'Continue to scheduling, 4 need you',
    });

    const pastEnd = await viewOf(async (w) => {
      await sample(w);
      await w.create('project', { title: 'Replace the bed', state: 'active', start: '2026-08-01', end: '2026-11-06' }, 'bed');
    });
    expect(needWords(pastEnd.needYou).short).toBe('1 needs a new time, 2 overdue, 1 past its end, 1 due');

    const none = needWords({ questions: [], newTime: [], due: [] });
    expect(none).toMatchObject({ n: 0, line: 'Everything due or overdue is in the week, and nothing is waiting for an answer.', next: 'Continue to scheduling' });
  });

  it('a project past its end date is a question that names it as a project', async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      await w.create('project', { title: 'Replace the bed', state: 'active', start: '2026-08-01', end: '2026-11-06' }, 'bed');
    });
    expect(v.needYou.questions.find((q) => q.title === 'Replace the bed')).toMatchObject({ where: 'Project past its end date', why: 'ended Nov 6' });
  });

  it('counts planned milestones with no tasks yet, as stretch planning does', async () => {
    const v = await viewOf(async (w) => {
      await sample(w);
      await w.create('milestone', { project_id: 'report', title: 'Send it out', due: '2026-12-10' }, 'send');
    });
    expect(v.noTasks).toBe(1);
  });
});

describe("Pick: the aim meter's sum", () => {
  // A project aiming at 4h this week, and one task in it with an hour on Tuesday's calendar.
  const withBlock = (share: number | null) => async (w: Writer) => {
    await w.create('project', { title: 'Fix up the bike', state: 'active', start: '2026-10-01', end: '2026-12-31', weekly_aim: 240 }, 'bike');
    await task(w, 'b1', 'bike', null, 'Replace the chain', 120);
    await w.create('time_block', { task_id: 'b1', start: '2026-11-17T15:00:00Z', end: '2026-11-17T16:00:00Z', tz: 'America/Chicago' }, 'tbb1');
    if (share != null) await pick(w, WEEK, 'b1', share);
  };

  it("counts a task's time on this week's calendar toward its project's aim, even with a 0m share", async () => {
    expect(project(await viewOf(withBlock(0)), 'Fix up the bike').aim?.got).toBe(60);
  });

  it('counts the larger of its share and its time on the calendar, never both, since placed time comes out of the share', async () => {
    expect(project(await viewOf(withBlock(null)), 'Fix up the bike').aim?.got).toBe(60);
    expect(project(await viewOf(withBlock(30)), 'Fix up the bike').aim?.got).toBe(60);
    expect(project(await viewOf(withBlock(90)), 'Fix up the bike').aim?.got).toBe(90);
  });
});

describe("Pick: Does it fit and the week's shape", () => {
  // A project task with a share and an hour on Tuesday's calendar, and a one off with a 0m share and 30m on Wednesday's.
  async function figures(share: number) {
    const clock = fixedClock(NOW, 'America/Chicago');
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await w.create('project', { title: 'Fix up the bike', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'bike');
      await task(w, 'b1', 'bike', null, 'Replace the chain', 120);
      await w.create('time_block', { task_id: 'b1', start: '2026-11-17T15:00:00Z', end: '2026-11-17T16:00:00Z', tz: 'America/Chicago' }, 'tbb1');
      await pick(w, WEEK, 'b1', share);
      await w.create('task', { kind: 'one_off', title: 'Return the library books', estimate_min: 30, schedule: { type: 'once' } }, 'o9');
      await w.create('time_block', { task_id: 'o9', start: '2026-11-18T15:00:00Z', end: '2026-11-18T15:30:00Z', tz: 'America/Chicago' }, 'tbo9');
      await pick(w, WEEK, 'o9', 0);
    });
    const data = await loadPlanning(db, clock, WEEK);
    const model = weekModel(data, clock);
    const view = pickModel(data, model, clock);
    const fit = weekFit(await loadFit(db, clock, WEEK), clock);
    return { used: model.use.used, fit: fit.use.used, project: project(view, 'Fix up the bike').planned, oneOffs: view.oneOffs.planned };
  }

  it("counts a picked task's time on this week's calendar, even with a 0m share", async () => {
    expect(await figures(0)).toEqual({ used: 90, fit: 90, project: 60, oneOffs: 30 });
  });

  it('counts the larger of its share and its time on the calendar, never both', async () => {
    expect(await figures(30)).toEqual({ used: 90, fit: 90, project: 60, oneOffs: 30 });
    expect(await figures(90)).toEqual({ used: 120, fit: 120, project: 90, oneOffs: 30 });
  });

  it('counts no practice sessions on days away', async () => {
    const clock = fixedClock(NOW, 'America/Chicago');
    const db = await openTestDb();
    // Wednesday to Friday, away Thursday and Friday: only Wednesday's half hour is still to place.
    await transact(db, clock, async (w) => {
      await w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [2, 3, 4], preferred_times: [7 * 60], state: 'active' }, 'run');
      await w.create('away_period', { start: '2026-11-19', end: '2026-11-20' });
    });
    expect(weekFit(await loadFit(db, clock, WEEK), clock).numbers.planned.practice).toBe(30);
    expect(weekModel(await loadPlanning(db, clock, WEEK), clock).numbers.planned.practice).toBe(30);
  });
});

describe("Pick's lists with the tag filter", () => {
  async function tagged(w: Writer) {
    await sample(w);
    await w.set('task', 'r3', { tags: ['writing'] });
    await w.set('task', 'k2', { tags: ['calls', 'kitchen'] });
    await w.set('task', 'k3', { tags: ['kitchen'] });
    await w.set('task', 's2', { tags: ['calls'] });
    await w.set('task', 'o3', { tags: ['calls', 'weekend'] });
  }
  const rowsOf = (v: PickView) => [...v.newTime.rows, ...v.projects.flatMap((p) => p.groups.flatMap((g) => g.rows)), ...v.backlogs.flatMap((b) => b.rows), ...v.oneOffs.rows];
  const calls: TagFilter = { tags: ['calls'], match: 'any' };

  it("keeps only the tasks with the chosen tags in its lists, and leaves out projects with none of them", async () => {
    const all = await viewOf(tagged);
    const v = await viewOf(tagged, NOW, WEEK, calls);
    expect(titles(rowsOf(v)).sort()).toEqual(['Get three quotes', 'Order the timber', 'Paint the fence']);
    expect(v.projects.filter((p) => p.listed).map((p) => p.plan.project.title).sort()).toEqual(['Build the garden shed', 'Kitchen renovation']);
    expect(all.projects.every((p) => p.listed)).toBe(true);
    // Headline counts follow what shows: nothing picked has the tag, and what needs you is among what shows.
    expect(v.planned).toEqual([]);
    expect(titles(v.needYou.newTime)).toEqual([]);
    expect(all.needYou.questions.length).toBeGreaterThan(0);
    expect(v.needYou.questions).toEqual([]);
    // The picker's counts come from every task Pick lists.
    expect(v.tagged).toEqual({ total: rowsOf(all).length, shown: 3, here: new Map([['writing', 1], ['calls', 3], ['kitchen', 2], ['weekend', 1]]) });
  });

  it("leaves the week's time as it was: what's planned for each project and for One offs", async () => {
    const all = await viewOf(tagged);
    const v = await viewOf(tagged, NOW, WEEK, calls);
    const planned = (x: PickView) => Object.fromEntries(x.projects.map((p) => [p.plan.project.title, p.planned]));
    expect(planned(v)).toEqual(planned(all));
    expect(v.oneOffs.planned).toBe(all.oneOffs.planned);
    expect(all.oneOffs.planned).toBeGreaterThan(0);
  });

  it('shows the tasks with every chosen tag under All', async () => {
    const v = await viewOf(tagged, NOW, WEEK, { tags: ['calls', 'kitchen'], match: 'all' });
    expect(titles(rowsOf(v))).toEqual(['Get three quotes']);
    expect(v.tagged.shown).toBe(1);
  });
});

describe('Pick: rows hold still while you stay on the step', () => {
  // Paint the hall ranks first by its milestone on Nov 20. Tape the edges wasn't done in its block last week, so it
  // needs a new time. Fix the bike's milestone is Dec 1. Water the plants repeats, due this week; Stay fit's backlog
  // has one task.
  async function moving(w: Writer) {
    await w.create('project', { title: 'Paint the hall', state: 'active', start: '2026-10-01', end: '2027-01-31' }, 'hall');
    await w.create('milestone', { project_id: 'hall', title: 'Buy the paint', due: '2026-11-20' }, 'paint');
    await w.create('milestone', { project_id: 'hall', title: 'Paint the walls', due: '2026-12-20' }, 'walls');
    await task(w, 'h1', 'hall', 'paint', 'Choose a colour', 30);
    await task(w, 'h2', 'hall', 'walls', 'Sand the walls', 120);
    await task(w, 'h3', 'hall', 'walls', 'Tape the edges', 60);
    await w.create('time_block', { task_id: 'h3', start: '2026-11-12T23:00:00Z', end: '2026-11-13T00:00:00Z', tz: 'America/Chicago' }, 'tbh3');
    await w.create('block_outcome', { result: 'not', answered_at: '2026-11-13T00:05:00Z' }, outcomeId('tbh3'));
    await w.create('project', { title: 'Fix the bike', state: 'active', start: '2026-10-01', end: '2027-01-31' }, 'bike');
    await w.create('milestone', { project_id: 'bike', title: 'Ride again', due: '2026-12-01' }, 'ride');
    await task(w, 'k1', 'bike', 'ride', 'Patch the tyre', 30);
    await w.create('task', { kind: 'one_off', title: 'Water the plants', estimate_min: 15, schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-17' }, next_due: '2026-11-17' }, 'o1');
    await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once' } }, 'o2');
    await w.create('objective', { title: 'Stay fit', state: 'active', order: 1 }, 'fit');
    await w.create('project', { objective_id: 'fit', title: 'Stay fit, No project', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'backlog:fit');
    await task(w, 'f1', 'backlog:fit', null, 'Get a bike fit', 60);
  }

  /** Pick as the step was entered, and again after a change, from one database. */
  async function enterThen(change: (w: Writer, clock: ReturnType<typeof fixedClock>) => Promise<unknown>) {
    const clock = fixedClock(NOW, 'America/Chicago');
    const db = await openTestDb();
    await transact(db, clock, moving);
    const view = async () => {
      const data = await loadPlanning(db, clock, WEEK);
      return pickModel(data, weekModel(data, clock), clock);
    };
    const was = await view();
    await transact(db, clock, (w) => change(w, clock));
    return { was, now: await view() };
  }

  /** Every list's order: each project's groups and their rows, One offs' parts, and each backlog's rows. */
  const order = (v: PickView) => [
    `new time: ${v.newTime.rows.map((r) => r.c.task.id).join(' ')}`,
    ...v.projects.map((p) => `${p.plan.project.id}: ${p.groups.map((g) => `${g.key} ${g.rows.map((r) => r.c.task.id).join(' ')}`).join(', ')}`),
    `one offs: ${v.oneOffs.groups.map((g) => `${g.key} ${g.rows.map((r) => r.c.task.id).join(' ')}`).join(', ')}`,
    ...v.backlogs.map((b) => `${b.goalId}: ${b.rows.map((r) => r.c.task.id).join(' ')}`),
  ];
  const entered = [
    'new time: h3',
    'hall: paint h1, walls h2',
    'bike: ride k1',
    'one offs: week o1, later o2',
    'fit: f1',
  ];

  it('keeps a project where it was when its first milestone is reached', async () => {
    const { was, now } = await enterThen((w, clock) => closeTask(w, 'h1', 'done', clock));
    expect(order(was)).toEqual(entered);
    // Live, the hall now ranks by Dec 20, after the bike.
    expect(now.projects.map((p) => p.plan.project.id)).toEqual(['bike', 'hall']);
    expect(order(holdOrder(now, was))).toEqual(entered);
    expect(holdOrder(now, was).projects[0]!.groups[0]!.rows[0]).toMatchObject({ title: 'Choose a colour', done: true });
  });

  it('keeps a task that needed a new time in its group, once done, rather than back in its project', async () => {
    const { was, now } = await enterThen((w, clock) => closeTask(w, 'h3', 'done', clock));
    expect(order(now).slice(0, 2)).toEqual(['new time: ', 'hall: paint h1, walls h2 h3']);
    const held = holdOrder(now, was);
    expect(order(held)).toEqual(entered);
    expect(held.newTime.rows[0]).toMatchObject({ title: 'Tape the edges', done: true, where: 'Paint the hall' });
  });

  it("keeps a repeating one off in this week's part once ticked, though its next date is next week", async () => {
    const { was, now } = await enterThen((w, clock) => tickOneOff(w, 'o1', clock));
    expect(order(now)[3]).toBe('one offs: later o1 o2');
    expect(order(holdOrder(now, was))).toEqual(entered);
  });

  it("keeps a backlog listed once its last open task is done, the task struck through in it", async () => {
    const { was, now } = await enterThen((w, clock) => closeTask(w, 'f1', 'done', clock));
    expect(order(holdOrder(now, was))).toEqual(entered);
    expect(now.backlogs[0]!.rows[0]).toMatchObject({ title: 'Get a bike fit', done: true });
  });

  it('keeps a quiet project quiet once time is added to it, so it stays under Other projects; one added since never is', async () => {
    const clock = fixedClock(NOW, 'America/Chicago');
    const db = await openTestDb();
    await transact(db, clock, sample);
    const view = async () => {
      const data = await loadPlanning(db, clock, WEEK);
      return pickModel(data, weekModel(data, clock), clock);
    };
    const was = await view();
    await transact(db, clock, async (w) => {
      await pick(w, WEEK, 'k2', 90);
      await w.create('project', { title: 'Fix the gate', state: 'active', start: '2026-11-01', end: '2027-02-28' }, 'gate');
    });
    const now = await view();
    const kitchen = (v: PickView) => project(v, 'Kitchen renovation').quiet;
    expect([kitchen(was), kitchen(now), kitchen(holdOrder(now, was))]).toEqual([true, false, true]);
    expect(project(holdOrder(now, was), 'Fix the gate').quiet).toBe(false);
  });

  it('puts a task added since where it goes, after what comes before it', async () => {
    const { was, now } = await enterThen(async (w, clock) => {
      await closeTask(w, 'h1', 'done', clock);
      await task(w, 'h4', 'hall', 'paint', 'Buy brushes', 15);
    });
    expect(order(holdOrder(now, was))).toEqual(['new time: h3', 'hall: paint h1 h4, walls h2', 'bike: ride k1', 'one offs: week o1, later o2', 'fit: f1']);
  });
});
