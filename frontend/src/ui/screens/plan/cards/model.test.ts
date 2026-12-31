import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../../../core/clock';
import { status } from '../../../../core/status';
import type { PlanContext, ProjectPlan, Stretch } from '../../../../core/plan';
import type { Milestone, Objective, Practice, Project, Task } from '../../../../core/types';
import type { PlanData } from '../data';
import type { StretchRow } from '../model';
import { fine, goalCards, inCurrentPlan, isActive, monthsNamed, needALook, NO_GOAL, saidPlan, spanOf, todayAt, wrong } from './model';

const ST: Stretch = { start: '2026-10-01', end: '2026-12-31' };
const ON = '2026-11-02';
const ctx: PlanContext = { settings: { plan_cadence: { every: 1, unit: 'quarters', anchor: '2026-10-01' }, plan_stretch: { last_planned: '2026-10-01' } } as never, clock: fixedClock('2026-11-02T20:00:00Z'), away: [] };

type Dated = Partial<Milestone> & { due?: string | null };
/** A project as a row, with a task done of two unless it's said otherwise. */
function row(id: string, fields: Partial<Project>, milestones: Dated[] = [], tasks: Partial<Task>[] = [{ done_at: '2026-10-20T15:00:00Z' }, {}]): StretchRow {
  const project = { id, title: id, state: 'active', start: '2026-10-01', end: '2026-12-15', ...fields } as Project;
  const plan = {
    project,
    milestones: milestones.map((m, i) => ({ id: `${id}-m${i}`, project_id: id, title: `Milestone ${i}`, due: null, ...m }) as Milestone),
    tasks: tasks.map((t, i) => ({ id: `${id}-t${i}`, kind: 'project', project_id: id, title: `Task ${i}`, estimate_min: 60, ...t }) as Task),
  } as ProjectPlan;
  return { plan, st: status(plan, ctx), tasks: 0, next: { text: '', late: false }, early: [], marks: [], span: '' };
}

describe('what is in the current plan', () => {
  it.each([
    ['one that ends in the stretch', row('a', { end: '2026-12-31' }), true],
    ['one that ends after it, with a milestone due in it', row('a', { end: '2027-03-01' }, [{ due: '2026-12-31' }]), true],
    ['one that ends after it, with nothing due in it', row('a', { end: '2027-03-01' }, [{ due: '2027-01-01' }]), false],
    ['one that only starts later', row('a', { start: '2027-01-10', end: '2027-03-01' }), false],
    ['one paused, dated in it', row('a', { state: 'paused', end: '2026-12-01' }), true],
    ['one paused, with a milestone due in it', row('a', { state: 'paused', end: '2027-03-01' }, [{ due: '2026-12-01' }]), true],
    ['one paused, all of it later', row('a', { state: 'paused', end: '2027-03-01' }), false],
    ['one still open from before it', row('a', { start: '2026-07-01', end: '2026-09-20' }), true],
    ['one with a milestone still late from before it', row('a', { start: '2026-07-01', end: '2027-03-01' }, [{ due: '2026-09-20' }]), true],
  ])('%s', (_, r, inPlan) => {
    expect(inCurrentPlan(r, ST)).toBe(inPlan);
  });
});

const goal = (id: string, fields: Partial<Objective> = {}) => ({ id, title: id, state: 'active', ...fields }) as Objective;
const practice = (id: string, objective_id: string | null, state = 'active') => ({ id, objective_id, title: id, state }) as Practice;
const cardsOf = (data: Partial<PlanData>, rows: StretchRow[]) => goalCards({ objectives: [], practices: [], backlogs: [], plans: rows.map((r) => r.plan), ...data } as unknown as PlanData, rows, ST);
const ids = (rows: StretchRow[]) => rows.map((r) => r.plan.project.id);

describe('the goals’ cards', () => {
  it('come in the goals’ order, without the dropped ones, whose projects and practices count as having no goal', () => {
    const cards = cardsOf(
      { objectives: [goal('g2', { order: 2 }), goal('g3', { state: 'archived', order: 0 }), goal('g1', { order: 1 })], practices: [practice('r1', 'g1'), practice('r2', 'g3'), practice('r3', null), practice('r4', 'g1', 'ended')] },
      [row('a', { objective_id: 'g1' }), row('b', { objective_id: 'g3' }), row('c', {})],
    );
    expect(cards.map((c) => c.key)).toEqual(['g1', 'g2', NO_GOAL]);
    expect(ids(cards[0]!.now)).toEqual(['a']);
    expect(cards[0]!.practices.map((p) => p.id)).toEqual(['r1']);
    expect(ids(cards[2]!.now)).toEqual(['b', 'c']);
    expect(cards[2]!.practices.map((p) => p.id)).toEqual(['r2', 'r3']);
    expect(cards.map(isActive)).toEqual([true, false, true]);
  });

  it('put what’s late first, then by end date, and future projects by when they start', () => {
    const [card] = cardsOf({}, [
      row('ends last', { end: '2026-12-30' }),
      row('ends first', { end: '2026-12-01' }),
      row('past its end', { end: '2026-10-30' }),
      row('starts last', { start: '2027-03-01', end: '2027-04-01' }),
      row('starts first', { start: '2027-01-10', end: '2027-05-01' }),
    ]);
    expect(ids(card!.now)).toEqual(['past its end', 'ends first', 'ends last']);
    expect(ids(card!.future)).toEqual(['starts first', 'starts last']);
  });

  it('keep done and dropped projects apart, wherever they end', () => {
    const [card] = cardsOf({ plans: [row('done', { state: 'finished' }).plan, row('dropped', { state: 'dropped' }).plan, row('open', {}).plan] }, [row('open', {})]);
    expect(card!.closed.map((p) => p.project.id)).toEqual(['done', 'dropped']);
  });
});

describe('what needs a look', () => {
  const overdue = row('overdue', {}, [{ due: '2026-10-20' }]);
  const ended = row('ended', { end: '2026-10-30' });
  const behind = row('behind', { end: '2026-11-10' }, [], [{}, {}, {}]);
  const empty = row('empty', {}, [], []);
  const onTrack = row('on track', {});
  const waiting = row('waiting', {}, [], [{ done_at: '2026-10-20T15:00:00Z' }]);
  const paused = row('paused', { state: 'paused' });
  const soon = row('soon', { start: '2026-11-20' }, [], [{}]);
  const all = [onTrack, waiting, empty, behind, paused, ended, soon, overdue];

  it('is what’s late, behind, without tasks or with none open, in that order, and each is counted in a word', () => {
    expect(ids(needALook(all))).toEqual(['ended', 'overdue', 'behind', 'empty', 'waiting']);
    expect(wrong(all).map((c) => c.text)).toEqual(['2 late', '1 behind', '1 no tasks', '1 with no open tasks']);
    expect(fine(all)).toEqual(['1 on track', '1 not started', '1 paused']);
    expect(wrong([onTrack, paused])).toEqual([]);
    // None open isn't wrong, only worth a look, so a paused one never says it.
    expect(wrong([row('off', { state: 'paused' }, [], [{ done_at: '2026-10-20T15:00:00Z' }])])).toEqual([]);
  });

  it('is said in the plan card’s name, the counts first and then which ones', () => {
    expect(saidPlan(all)).toBe('8 projects: 2 late, 1 behind, 1 no tasks, 1 with no open tasks, 1 on track, 1 not started, 1 paused. ended, past end date; overdue, overdue; behind, behind; empty, no tasks; waiting, no open tasks.');
    expect(saidPlan([onTrack])).toBe('1 project: 1 on track.');
    expect(saidPlan([])).toBe('No projects.');
  });
});

describe('where a bar sits', () => {
  it('runs from start to end within the stretch, filled as far as its work is done', () => {
    // The stretch's 92 days: Oct 1 to 15 is the first 15, and half the project's work is done.
    const s = spanOf(row('a', { start: '2026-10-01', end: '2026-10-15' }), ST);
    expect(s.left).toBe(0);
    expect(s.width).toBeCloseTo((15 / 92) * 100, 5);
    expect(s).toMatchObject({ fill: 50, before: false, after: false });
  });

  it('is open where the project runs on past the stretch, and its fill counts what was done before it', () => {
    const s = spanOf(row('a', { start: '2026-08-17', end: '2027-02-14' }), ST);
    expect(s).toMatchObject({ left: 0, width: 100, before: true, after: true });
    // Half of its 182 days is Nov 15, 46 days into the stretch's 92.
    expect(s.fill).toBeCloseTo(50, 0);
  });

  it('is a stub at the start for a project that was over before the stretch', () => {
    expect(spanOf(row('a', { start: '2026-07-01', end: '2026-09-20' }), ST)).toMatchObject({ left: 0, before: true, after: false });
  });

  it('names the months there’s room for between the ends and Today', () => {
    expect(monthsNamed(ST, ON).map((m) => m.month)).toEqual(['2026-12-01']);
    expect(monthsNamed(ST, '2026-11-18').map((m) => m.month)).toEqual(['2026-11-01', '2026-12-01']);
    // The middle of the day.
    expect(todayAt(ST, '2026-10-01')).toBeCloseTo((0.5 / 92) * 100, 5);
  });
});
