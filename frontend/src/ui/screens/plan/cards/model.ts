// What Plan's cards draw from: the goals still held, each with its projects in the current plan and its future ones, and
// where each project's bar sits on the stretch.

import { backlogId } from '../../../../core/backlog';
import { addDays, dayNumber } from '../../../../core/dates';
import { msInPlan } from '../../../../core/plan';
import type { ProjectPlan, Stretch } from '../../../../core/plan';
import type { LocalDate, Objective, Practice } from '../../../../core/types';
import { plural } from '../../../../core/words';
import { axisMonths, axisPercent } from '../../../components/TimelineBar';
import type { PlanData } from '../data';
import type { StretchRow } from '../model';

/** The current plan's card and view, and what has no goal, among the goals' ids. */
export const PLAN = 'plan';
export const NO_GOAL = 'nogoal';

/**
 * Whether a project still going is in a stretch's plan: it ends by the stretch's end, or has a milestone in it. That's
 * core/plan's doneInPlan and msInPlan, less two of their limits: a paused project dated in the stretch stays in view, and
 * so does one still open from before it. Everything else ends after the stretch with nothing due in it: a future project.
 */
export function inCurrentPlan({ plan, st }: StretchRow, stretch: Stretch): boolean {
  const { project } = plan;
  return project.end <= stretch.end || !!st.late || plan.milestones.some((m) => msInPlan({ ...plan, project: { ...project, state: 'active' } }, m, stretch));
}

const needsYou = (r: StretchRow) => !!r.st.late || !!r.st.ended;

/** What's late first, then by end date. */
const inOrder = (rows: StretchRow[]) =>
  rows.toSorted((a, b) => Number(needsYou(b)) - Number(needsYou(a)) || (a.plan.project.end < b.plan.project.end ? -1 : a.plan.project.end > b.plan.project.end ? 1 : 0));

export interface GoalCard {
  /** The goal's id, or NO_GOAL. */
  key: string;
  goal: Objective | null;
  title: string;
  /** Projects in the current plan. */
  now: StretchRow[];
  future: StretchRow[];
  /** Done and dropped projects. */
  closed: ProjectPlan[];
  practices: Practice[];
  /** Its tasks with no project. */
  backlog: ProjectPlan | undefined;
}

export const isGoing = ({ project }: ProjectPlan) => project.state === 'active' || project.state === 'paused';

/** Every goal still held, in its order, then what has no goal, which has a card only when something has none. */
export function goalCards(data: PlanData, rows: readonly StretchRow[], stretch: Stretch): GoalCard[] {
  const goals = data.objectives.filter((g) => g.state !== 'archived').sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const ids = new Set(goals.map((g) => g.id));
  const home = (id: string | null | undefined) => (id && ids.has(id) ? id : NO_GOAL);
  const card = (goal: Objective | null): GoalCard => {
    const key = goal?.id ?? NO_GOAL;
    const mine = rows.filter((r) => home(r.plan.project.objective_id) === key);
    return {
      key,
      goal,
      title: goal?.title ?? 'No goal',
      now: inOrder(mine.filter((r) => inCurrentPlan(r, stretch))),
      future: mine.filter((r) => !inCurrentPlan(r, stretch)).toSorted((a, b) => (a.plan.project.start < b.plan.project.start ? -1 : 1)),
      closed: data.plans.filter((p) => !isGoing(p) && home(p.project.objective_id) === key),
      practices: data.practices.filter((p) => p.state !== 'ended' && home(p.objective_id) === key),
      backlog: goal ? data.backlogs.find((b) => b.project.id === backlogId(goal.id)) : undefined,
    };
  };
  return [...goals.map(card), card(null)];
}

/** Whether anything is under a goal that keeps it going. Its own tasks don't: only practices and projects do. */
export const isActive = (card: GoalCard) => card.now.length + card.future.length + card.practices.length > 0;

/** How a project's bar is drawn, by its state. */
export type Look = 'is-late' | 'is-behind' | 'is-empty' | 'is-paused' | '';

export const lookOf = ({ st }: StretchRow): Look =>
  st.pill === 'No tasks' ? 'is-empty' : st.pill === 'Paused' ? 'is-paused' : st.tone === 'red' ? 'is-late' : st.tone === 'amber' ? 'is-behind' : '';

/** What can be wrong with a project, worst first. Overdue and past its end date are both late on a card: the view says which. */
const WRONG = [
  { look: 'is-late', words: 'late' },
  { look: 'is-behind', words: 'behind' },
  { look: 'is-empty', words: 'no tasks' },
] as const;

/** "3 late", "3 behind", "1 no tasks". */
export const wrong = (rows: readonly StretchRow[]) =>
  WRONG.flatMap(({ look, words }) => {
    const n = rows.filter((r) => lookOf(r) === look).length;
    return n ? [{ look, text: `${n} ${words}` }] : [];
  });

/** "9 on track", "1 not started", "1 paused": the ones nothing is wrong with. */
export const fine = (rows: readonly StretchRow[]) =>
  ['On track', 'Not started', 'Paused'].flatMap((pill) => {
    const n = rows.filter((r) => r.st.pill === pill).length;
    return n ? [`${n} ${pill.toLowerCase()}`] : [];
  });

/** The projects something is wrong with, worst first. */
export const needALook = (rows: readonly StretchRow[]) => WRONG.flatMap(({ look }) => rows.filter((r) => lookOf(r) === look));

export const futureText = (n: number) => plural(n, 'future project');

/** The plan card's name past its own words: what its bars show, and which projects need a look. */
export function saidPlan(rows: readonly StretchRow[]): string {
  if (!rows.length) return 'No projects.';
  const states = [...wrong(rows).map((c) => c.text), ...fine(rows)].join(', ');
  const look = needALook(rows).map((r) => `${r.plan.project.title}, ${r.st.pill.toLowerCase()}`);
  return `${plural(rows.length, 'project')}: ${states}.${look.length ? ` ${look.join('; ')}.` : ''}`;
}

/** A project's bar on the stretch, in percents of its width, with how much of the bar is work done. */
export interface Span {
  left: number;
  width: number;
  /** Share of the bar filled, 0 to 100: short of today's line, a project is behind. */
  fill: number;
  /** Runs on past the stretch's start or end. */
  before: boolean;
  after: boolean;
}

const share = (n: number) => Math.max(0, Math.min(100, n));

export function spanOf({ plan: { project }, st }: StretchRow, stretch: Stretch): Span {
  const from = project.start > stretch.start ? project.start : stretch.start;
  const to = project.end < stretch.end ? project.end : stretch.end;
  // Over before the stretch began: a stub at its start.
  if (to < from) return { left: 0, width: 1.5, fill: st.pct, before: true, after: false };
  const days = dayNumber(to) - dayNumber(from) + 1;
  const all = dayNumber(project.end) - dayNumber(project.start) + 1;
  const reached = dayNumber(project.start) + (all * st.pct) / 100;
  const left = axisPercent(stretch, from);
  return {
    left,
    width: axisPercent(stretch, addDays(to, 1)) - left,
    fill: share(((reached - dayNumber(from)) / days) * 100),
    before: project.start < stretch.start,
    after: project.end > stretch.end,
  };
}

/** The middle of today on the stretch. */
export const todayAt = (stretch: Stretch, on: LocalDate) => (axisPercent(stretch, on) + axisPercent(stretch, addDays(on, 1))) / 2;

/** What a month's name, or Today's, takes of a timeline's width. */
const ROOM = 10;

/** The months named over a timeline, less one that its first or last day, or Today's word, leaves no room for. */
export function monthsNamed(stretch: Stretch, on: LocalDate) {
  const at = todayAt(stretch, on);
  return axisMonths(stretch)
    .map((month) => ({ month, left: axisPercent(stretch, month) }))
    .filter(({ left }) => left >= ROOM && left <= 100 - 2 * ROOM && (left + ROOM < at - ROOM * 0.6 || left > at + ROOM * 0.6));
}
