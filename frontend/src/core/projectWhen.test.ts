import { describe, expect, it } from 'vitest';
import { createTestPlatform } from '../platform/testing';
import { fixedClock } from './clock';
import type { ProjectPlan } from './plan';
import { projectWhen, projectWhens } from './projectWhen';
import { transact } from './records';
import type { Milestone, Project, Settings } from './types';

const ON = Date.parse('2026-11-04T18:00:00Z');
const quarters = { plan_cadence: { every: 1, unit: 'quarters' }, plan_stretch: {} } as Settings;
const none = { plan_cadence: null, plan_stretch: {} } as Settings;
const plan = (fields: Partial<Project>, milestones: Partial<Milestone>[] = []): ProjectPlan => ({
  project: { id: 'p', title: 'Garden shed', state: 'active', start: '2026-10-01', end: '2026-12-15', ...fields } as Project,
  milestones: milestones.map((m, i) => ({ id: `m${i}`, project_id: 'p', title: `Step ${i}`, ...m }) as Milestone),
  tasks: [],
});
const say = (p: ProjectPlan, settings = quarters, stretch?: { start: string; end: string }) => projectWhen(p, { settings, clock: fixedClock(ON) }, stretch);

describe('when a project is, in a word or two', () => {
  it('says This stretch by the rule Plan and a goal list it by', () => {
    expect(say(plan({}))).toBe('This stretch');
    // Ending later, but with a milestone in the stretch, or one still open from before it.
    expect(say(plan({ end: '2027-06-30' }, [{ due: '2026-12-01' }]))).toBe('This stretch');
    expect(say(plan({ end: '2027-06-30' }, [{ due: '2026-10-20' }]))).toBe('This stretch');
    // Past its end and not marked done, it's still on this stretch's plan.
    expect(say(plan({ end: '2026-09-20', start: '2026-07-01' }))).toBe('This stretch');
  });
  it('says Next stretch, then the date it starts, or ends once it has started', () => {
    expect(say(plan({ start: '2027-01-04', end: '2027-03-01' }))).toBe('Next stretch');
    expect(say(plan({ end: '2027-08-01' }, [{ due: '2027-02-01' }]))).toBe('Next stretch');
    expect(say(plan({ start: '2027-04-05', end: '2027-08-01' }))).toBe('Starts Apr 5');
    expect(say(plan({ end: '2027-08-01' }))).toBe('Ends Aug 1');
  });
  it('says Paused whatever its dates', () => {
    expect(say(plan({ state: 'paused' }))).toBe('Paused');
    expect(say(plan({ state: 'paused', start: '2027-04-05', end: '2027-08-01' }))).toBe('Paused');
  });
  it('goes by dates alone for someone who plans in no stretches', () => {
    expect(say(plan({}), none)).toBe('Ends Dec 15');
    expect(say(plan({ start: '2026-12-01' }), none)).toBe('Starts Dec 1');
    expect(say(plan({ start: '2026-08-01', end: '2026-10-20' }), none)).toBe('Ended Oct 20');
  });
  it('speaks for the stretch being planned, when one is', () => {
    const next = { start: '2027-01-01', end: '2027-03-31' };
    expect(say(plan({ start: '2027-01-04', end: '2027-03-01' }), quarters, next)).toBe('This stretch');
    expect(say(plan({}), quarters, next)).toBe('Ends Dec 15');
  });
});

describe('projectWhens', () => {
  it('has every project still going, backlogs left out, and counts a milestone whose tasks are all done as reached', async () => {
    const { db } = await createTestPlatform();
    const clock = fixedClock(ON);
    const long = { start: '2026-10-01', end: '2027-08-01' };
    await transact(db, clock, async (w) => {
      await w.create('settings', { plan_cadence: { every: 1, unit: 'quarters' } }, 'settings');
      await w.create('project', { title: 'Garden shed', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'shed');
      await w.create('project', { title: 'Paint', state: 'finished', start: '2026-10-01', end: '2026-12-15' }, 'paint');
      await w.create('project', { title: 'Undated', state: 'active' }, 'undated');
      await w.create('project', { title: 'Reached', state: 'active', ...long }, 'reached');
      await w.create('milestone', { project_id: 'reached', title: 'Plans drawn', due: '2026-09-20' }, 'm1');
      await w.create('task', { kind: 'project', project_id: 'reached', milestone_id: 'm1', title: 'Draw', done_at: '2026-09-18T12:00:00Z' }, 't1');
      await w.create('project', { title: 'Late', state: 'active', ...long }, 'late');
      await w.create('milestone', { project_id: 'late', title: 'Plans drawn', due: '2026-09-20' }, 'm2');
      await w.create('task', { kind: 'project', project_id: 'late', milestone_id: 'm2', title: 'Draw' }, 't2');
    });
    expect(Object.fromEntries(await projectWhens(db, clock))).toEqual({ shed: 'This stretch', reached: 'Ends Aug 1', late: 'This stretch' });
  });
});
