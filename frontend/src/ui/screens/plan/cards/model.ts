// PROTOTYPE: Plan as cards. What the three options draw from: the goals still held, each with its projects in the
// current plan and its future ones, and where each project's bar sits on the stretch.

import { backlogId } from '../../../../core/backlog';
import { addDays, dayNumber, formatDate } from '../../../../core/dates';
import { msInPlan } from '../../../../core/plan';
import type { ProjectPlan, Stretch } from '../../../../core/plan';
import { isOpenTask } from '../../../../core/tasks';
import type { LocalDate, Objective, Practice, Task } from '../../../../core/types';
import { axisMonths, axisPercent } from '../../../components/TimelineBar';
import type { PlanData } from '../data';
import type { StretchRow } from '../model';
import { plural } from '../Timeline';

export type Option = 1 | 2 | 3;

/** Which arrangement to draw: ?option=1 (thin bars, the default), 2 (a lane per goal) or 3 (named bars). */
export const planOption = (): Option => {
  const n = Number(new URLSearchParams(location.search).get('option'));
  return n === 2 || n === 3 ? n : 1;
};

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

/** What's late first, then by end date, so a goal's bars step down towards the stretch's end. */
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
  /** Open tasks with no project. */
  tasks: Task[];
  backlog: ProjectPlan | undefined;
}

/** Every goal still held, in its order, then what has no goal, if anything hasn't. */
export function goalCards(data: PlanData, rows: readonly StretchRow[], stretch: Stretch): GoalCard[] {
  const goals = data.objectives.filter((g) => g.state !== 'archived').sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const ids = new Set(goals.map((g) => g.id));
  const home = (id: string | null | undefined) => (id && ids.has(id) ? id : NO_GOAL);
  const going = data.practices.filter((p) => p.state !== 'ended');
  const card = (goal: Objective | null): GoalCard => {
    const key = goal?.id ?? NO_GOAL;
    const mine = rows.filter((r) => home(r.plan.project.objective_id) === key);
    const backlog = goal ? data.backlogs.find((b) => b.project.id === backlogId(goal.id)) : undefined;
    return {
      key,
      goal,
      title: goal?.title ?? 'No goal',
      now: inOrder(mine.filter((r) => inCurrentPlan(r, stretch))),
      future: mine.filter((r) => !inCurrentPlan(r, stretch)).toSorted((a, b) => (a.plan.project.start < b.plan.project.start ? -1 : 1)),
      closed: data.plans.filter((p) => p.project.state !== 'active' && p.project.state !== 'paused' && home(p.project.objective_id) === key),
      practices: going.filter((p) => home(p.objective_id) === key),
      tasks: backlog?.tasks.filter(isOpenTask) ?? [],
      backlog,
    };
  };
  const loose = card(null);
  return [...goals.map(card), ...(loose.now.length + loose.future.length + loose.practices.length ? [loose] : [])];
}

/** What a project's pill can say is wrong, worst first, and how a card counts it. */
const WRONG = [
  { pill: 'Overdue', words: 'overdue', tone: 'red' },
  { pill: 'Past end date', words: 'past end', tone: 'red' },
  { pill: 'Behind', words: 'behind', tone: 'amber' },
  { pill: 'No tasks', words: 'no tasks', tone: 'amber' },
] as const;

export interface Count {
  text: string;
  tone: 'red' | 'amber';
}

/** "2 overdue", "4 behind": what's wrong among some projects, worst first. */
export const wrong = (rows: readonly StretchRow[]): Count[] =>
  WRONG.flatMap(({ pill, words, tone }) => {
    const n = rows.filter((r) => r.st.pill === pill).length;
    return n ? [{ text: `${n} ${words}`, tone }] : [];
  });

/** Every state among some projects in words, "2 overdue, 4 behind, 7 on track", since the bars say it by look alone. */
const states = (rows: readonly StretchRow[]) =>
  [
    ...wrong(rows).map((c) => c.text),
    ...['On track', 'Paused', 'Not started'].flatMap((pill) => {
      const n = rows.filter((r) => r.st.pill === pill).length;
      return n ? [`${n} ${pill.toLowerCase()}`] : [];
    }),
  ].join(', ');

export const futureText = (n: number) => plural(n, 'future project');

/** The projects something is wrong with, worst first, by name. */
export const needALook = (rows: readonly StretchRow[]) => WRONG.flatMap(({ pill }) => rows.filter((r) => r.st.pill === pill));

/** The plan card's name past its own words: what its bars show, and which projects need a look. */
export const saidPlan = (rows: readonly StretchRow[]) => {
  if (!rows.length) return 'No projects.';
  const look = needALook(rows);
  return `${plural(rows.length, 'project')}: ${states(rows)}.${look.length ? ` ${look.map((r) => `${r.plan.project.title}, ${r.st.pill.toLowerCase()}`).join('; ')}.` : ''}`;
};

const endOf = ({ plan: { project }, st }: StretchRow) => `${st.ended ? 'was due to end' : 'ends'} ${formatDate(project.end)}`;

/** A goal card's name past its title and its own words: each project's state and end, which its bars show. */
export const saidGoal = (card: GoalCard) =>
  [
    card.now.length ? `${plural(card.now.length, 'project')}: ${card.now.map((r) => `${r.plan.project.title}, ${r.st.pill.toLowerCase()}, ${endOf(r)}`).join('; ')}.` : 'No projects in this stretch.',
    card.future.length && `${plural(card.future.length, 'future project')}.`,
  ]
    .filter(Boolean)
    .join(' ');

/** A project's bar on the stretch, in percents of its width, with how much of the bar is work done. */
export interface Span {
  left: number;
  width: number;
  /** Share of the bar filled, 0 to 100: short of today's line, a project is behind. */
  fill: number;
  /** Where the work that's late ends, from the fill: all that's left once a project is late, or as far as today when it's behind. */
  owed: number;
  /** Runs on past the stretch's start or end. */
  before: boolean;
  after: boolean;
}

const share = (n: number) => Math.max(0, Math.min(100, n));

export function spanOf({ plan: { project }, st }: StretchRow, stretch: Stretch, on: LocalDate): Span {
  const from = project.start > stretch.start ? project.start : stretch.start;
  const to = project.end < stretch.end ? project.end : stretch.end;
  // Over before the stretch began: a stub at its start.
  if (to < from) return { left: 0, width: 1.5, fill: st.pct, owed: 100, before: true, after: false };
  const days = dayNumber(to) - dayNumber(from) + 1;
  const all = dayNumber(project.end) - dayNumber(project.start) + 1;
  const reached = dayNumber(project.start) + (all * st.pct) / 100;
  const left = axisPercent(stretch, from);
  const fill = share(((reached - dayNumber(from)) / days) * 100);
  return {
    left,
    width: axisPercent(stretch, addDays(to, 1)) - left,
    fill,
    owed: owedOf(st, fill, share(((dayNumber(on) + 0.5 - dayNumber(from)) / days) * 100)),
    before: project.start < stretch.start,
    after: project.end > stretch.end,
  };
}

const owedOf = (st: StretchRow['st'], fill: number, now: number) => (st.tone === 'red' ? 100 : st.pill === 'Behind' ? Math.max(fill, now) : fill);

/** A project's share of work done and late, for a short piece with no dates. */
export const pieceOf = ({ st }: StretchRow) => ({ fill: st.pct, owed: owedOf(st, st.pct, st.expected) });

/** How a project's bar is drawn, by its state. */
export const lookOf = ({ st }: StretchRow) => (st.pill === 'No tasks' ? 'is-empty' : st.pill === 'Paused' ? 'is-paused' : st.tone === 'red' ? 'is-late' : st.tone === 'amber' ? 'is-behind' : '');

/** The middle of today on the stretch. */
export const todayAt = (stretch: Stretch, on: LocalDate) => (axisPercent(stretch, on) + axisPercent(stretch, addDays(on, 1))) / 2;

/** The months named over a timeline, less one that its first or last day, or Today's word, leaves no room for. */
export function monthsNamed(stretch: Stretch, on: LocalDate, roomPercent: number) {
  const at = todayAt(stretch, on);
  return axisMonths(stretch)
    .map((month) => ({ month, left: axisPercent(stretch, month) }))
    .filter(({ left }) => left >= roomPercent && left <= 100 - 2 * roomPercent && (left + roomPercent < at - roomPercent * 0.6 || left > at + roomPercent * 0.6));
}

/** Things with a start and an end put in as few lines as they fit, each on the first line with room, gap apart. */
export function pack<T extends { from: number; to: number }>(items: readonly T[], gap: number): T[][] {
  const lines: T[][] = [];
  for (const item of items) {
    const line = lines.find((l) => l.every((o) => item.from >= o.to + gap || item.to + gap <= o.from));
    if (line) line.push(item);
    else lines.push([item]);
  }
  return lines;
}
