// The wording and shapes the Plan page, the flow and the More line share. Domain rules stay in core/plan.

import type { Pace } from '../../../core/analytics';
import type { Clock } from '../../../core/clock';
import { addDays, diffDays, formatDate, formatMinutes, formatWeekday, formatWeekRange, localDate, today } from '../../../core/dates';
import { status } from '../../../core/status';
import {
  currentStretch,
  doneInPlan,
  effectiveDue,
  hasMilestones,
  msInPlan,
  msLate,
  msReached,
  nextStretch,
  planMinutes,
  plannable,
  plannedIds,
  planningDue,
  planningOpens,
  planStretch,
  sortedMilestones,
  withNoEstimate,
} from '../../../core/plan';
import type { CadenceSettings, PlanChange, PlanContext, ProjectPlan, Stretch } from '../../../core/plan';
import type { Writer } from '../../../core/records';
import { missedBlocks } from '../../../core/reminders';
import { spansAhead } from '../../../core/slots';
import { aimMinutes } from '../../../core/weekNumbers';
import { dayWhen, deadlineOf, onceOverlaps, soonestDay } from '../../../core/schedule';
import { isOpenTask } from '../../../core/tasks';
import type { LocalDate, Milestone, Minutes, Task } from '../../../core/types';
import type { ProjectStatus } from '../../../core/status';
import type { DiamondState } from '../../components/MilestoneDiamond';
import { weekModel } from '../week/data';
import type { PlanData, PlanWeek } from './data';
import type { PlanFlow } from './flowState';

export const range = (st: Stretch) => `${formatDate(st.start)} to ${formatDate(st.end)}`;

/** 'Thu Dec 24' */
export const dayDate = (d: LocalDate) => `${formatWeekday(d)} ${formatDate(d)}`;

/**
 * Writes one planning change and keeps its reverse for the Undo line and What changed. Resolves to whether it saved.
 * goingOn, as a slider moves, keeps the first reverse, so Undo goes back to before it began.
 */
/** Text is what the change says, or for one whose words depend on what it did, made from the change once it's written. */
export type Act = (key: string, text: string | ((done: PlanChange) => string), build: (w: Writer) => Promise<PlanChange>, goingOn?: boolean) => Promise<boolean>;

export function planContext(data: PlanData, clock: Clock, planning: boolean): PlanContext {
  return { settings: data.settings, clock, away: data.away, planning };
}

/** 'Jan 20', or 'by Mar 31' when undated. */
export function msWhen(plan: ProjectPlan, m: Milestone, ctx: PlanContext): string {
  return `${m.due ? '' : 'by '}${formatDate(effectiveDue(plan, m, ctx))}`;
}

export interface Where {
  cur: Stretch | null;
  next: Stretch;
  due: boolean;
  /** The next stretch has been planned. */
  planned: boolean;
  /** No stretch has started yet, so planning starts by asking how often. */
  first: boolean;
  /** Never planned, so this plan is for the stretch that holds today rather than the next. */
  firstPlan: boolean;
  lineText: string;
  lineCta: string;
  moreLine: string;
}

/**
 * A first plan's dates until Finish or Change saves them: from the day planning began, or today, to the end of the
 * stretch that holds today. Once its dates are set, that stretch.
 */
export function firstStretch(settings: CadenceSettings, cur: Stretch, on: LocalDate, flow: PlanFlow): Stretch {
  const begun = flow.begunOn && flow.begunOn >= cur.start && flow.begunOn <= on ? flow.begunOn : on;
  return planStretch(settings, begun, true);
}

/** Where planning stands today, for the Plan page and the More line. */
export function whereNow(settings: CadenceSettings, on: LocalDate, flow: PlanFlow): Where {
  const cur = currentStretch(settings, on);
  const next = nextStretch(settings, on);
  const due = planningDue(settings, on);
  const planned = settings.plan_stretch.last_planned === next.start;
  const nextPlanning = formatDate(planningOpens(planned || !cur ? next : cur));
  const starts = `Your ${flow.restart ? 'new' : 'first'} stretch starts ${formatDate(next.start)}`;
  const cadence = !!settings.plan_cadence;
  const firstPlan = !!cur && !settings.plan_stretch.last_planned;
  const which = firstPlan ? 'your first' : 'the next';
  return {
    cur,
    next,
    due,
    planned,
    first: cadence && !cur && !flow.restart,
    firstPlan,
    lineText: !cadence
      ? 'Plan whenever you like.'
      : !cur
        ? `${starts}.`
        : due
          ? `This stretch: ${range(firstPlan ? firstStretch(settings, cur, on, flow) : cur)}. Time to plan ${which} stretch.`
          : `This stretch: ${range(cur)}. Next planning: ${nextPlanning}.`,
    lineCta: flow.begun ? 'Continue planning' : due ? `Plan ${which} stretch` : 'Plan now',
    moreLine: flow.begun
      ? 'Planning under way'
      : !cadence
        ? 'Set your planning cadence'
        : due
          ? `Time to plan ${which} stretch`
          : !cur
            ? starts
            : `Next planning: ${nextPlanning}`,
  };
}

/** A total for the stretch: whole hours, or minutes under an hour. */
export const total = (minutes: number) => {
  const m = Math.round(minutes);
  return m === 0 ? '0h' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
};

export interface Fit {
  /** Projects with time under the plan: those under way soonest first, then any starting later in the stretch. */
  plans: ProjectPlan[];
  startsLater: (plan: ProjectPlan) => boolean;
  planned: Minutes;
  /** The stretch still ahead, from its start or today if later, which planned and pace are measured over. */
  ahead: Stretch;
  weeks: number;
  pace: Pace | null;
  /** What your pace would do over the weeks ahead, or null with no pace yet. */
  capacity: number | null;
  over: boolean;
  /** Planned milestones, and Dones, with no open tasks under them, so planned reads low. */
  noTasks: number;
}

/** Planned milestones, and Dones, with no open tasks under them. */
export function noTasksIn(plans: readonly ProjectPlan[], st: Stretch): number {
  return plans.reduce((n, plan) => {
    const ids = plannedIds(plan, st);
    const openUnder = (id: string | null) => plan.tasks.some((t) => (t.milestone_id ?? null) === id && isOpenTask(t));
    const anyOpen = plan.tasks.some(isOpenTask);
    return n + ids.filter((id) => (id.startsWith('done:') ? !anyOpen : !openUnder(id))).length;
  }, 0);
}

/** Does it fit: the open time under the plan against what your pace would do over the weeks of the stretch still ahead. */
export function fitOf(data: PlanData, ctx: PlanContext, st: Stretch, pace: Pace | null): Fit {
  const on = today(ctx.clock);
  const ranked = plannable(data.plans, ctx);
  const starting = data.plans.filter((p) => p.project.state === 'active' && p.project.start > on && p.project.start <= st.end);
  const plans = [...ranked, ...starting].filter((p) => plannedIds(p, st).length);
  const planned = plans.reduce((sum, p) => sum + planMinutes(p, st), 0);
  // A first plan resumed days after it began doesn't count the days already gone.
  const ahead = { start: st.start > on ? st.start : on, end: st.end };
  const weeks = (diffDays(ahead.start, ahead.end) + 1) / 7;
  const capacity = pace == null ? null : pace.perWeek * weeks;
  return {
    plans,
    startsLater: (plan) => !ranked.includes(plan),
    planned,
    ahead,
    weeks,
    pace,
    capacity,
    over: capacity != null && planned > capacity,
    noTasks: noTasksIn(data.plans, st),
  };
}

interface PlanItem {
  key: string;
  name: string;
  state: DiamondState;
  when: string;
  late: boolean;
  reached: boolean;
}

export interface PlanGroup {
  key: string;
  title: string;
  oneOffs?: boolean;
  items: PlanItem[];
}

const lateText = (date: LocalDate) => `Was due ${formatDate(date)}`;

/** A stretch's plan, project by project in added order, then One offs. */
export function planGroups(data: PlanData, st: Stretch, ctx: PlanContext): PlanGroup[] {
  const on = today(ctx.clock);
  const groups: PlanGroup[] = [];
  for (const plan of data.plans) {
    const { project } = plan;
    const items: PlanItem[] = plan.milestones
      .filter((m) => !m.dropped_at && msInPlan(plan, m, st))
      .sort((a, b) => (effectiveDue(plan, a, ctx) < effectiveDue(plan, b, ctx) ? -1 : 1))
      .map((m) => {
        const reached = msReached(plan, m);
        const late = !reached && msLate(m, ctx);
        const met = m.met_at ? ` ${formatDate(localDate(m.met_at, ctx.clock.zone()))}` : '';
        return {
          key: m.id,
          name: m.title,
          state: reached ? { met: true } : { on: true, late },
          when: reached ? `Done${met}` : late ? lateText(m.due ?? effectiveDue(plan, m, ctx)) : msWhen(plan, m, ctx),
          late,
          reached,
        };
      });
    if (doneInPlan(plan, st)) {
      const late = project.end < on;
      items.push({
        key: `done:${project.id}`,
        name: hasMilestones(plan) ? 'Project end' : 'Ends',
        state: { on: true, done: true, late },
        when: late ? lateText(project.end) : `${hasMilestones(plan) ? 'due ' : ''}${formatDate(project.end)}`,
        late,
        reached: false,
      });
    }
    if (items.length) groups.push({ key: project.id, title: project.title, items });
  }
  const oneOffs = oneOffsIn(data.oneOffs, st);
  if (oneOffs.length) {
    groups.push({
      key: 'oneoffs',
      title: 'One offs',
      oneOffs: true,
      items: oneOffs.map((t) => ({ key: t.id, name: t.title, state: {}, when: oneOffWhen(t), late: false, reached: false })),
    });
  }
  return groups;
}

export interface Call {
  key: string;
  plan: ProjectPlan;
  /** Absent for a project past its end. */
  milestone?: Milestone;
  title: string;
  sub: string;
  leftMin: number;
}

/** What's overdue before planning: projects past their end, then milestones whose date passed without being marked done. */
export function needsCall(data: PlanData, ctx: PlanContext): Call[] {
  const on = today(ctx.clock);
  const active = data.plans.filter((p) => p.project.state === 'active');
  const ended = active
    .filter((p) => p.project.end < on)
    .map((plan): Call => {
      const left = status(plan, ctx).leftMin;
      const sub = `Was due to end ${formatDate(plan.project.end)}.${left ? ` ${formatMinutes(left)} of tasks still open${withNoEstimate(plan.tasks)}.` : ''}`;
      return { key: plan.project.id, plan, title: plan.project.title, sub, leftMin: left };
    });
  const late = active.flatMap((plan) =>
    plan.milestones
      .filter((m) => !m.dropped_at && !msReached(plan, m) && msLate(m, ctx))
      .map((m): Call => {
        const sub = `In ${plan.project.title}. Was due ${formatDate(effectiveDue(plan, m, ctx))} and isn't marked done.`;
        return { key: m.id, plan, milestone: m, title: m.title, sub, leftMin: 0 };
      }),
  );
  return [...ended, ...late];
}

/** The one offs planned for a stretch or due in it, soonest first. They add no hours to a plan. */
export function oneOffsIn(tasks: readonly Task[], st: Stretch): Task[] {
  const dueIn = (t: Task) => {
    const due = t.done_at ? null : deadlineOf(t);
    return !!due && st.start <= due && due <= st.end;
  };
  const from = (t: Task) => soonestDay(t) ?? '';
  return tasks.filter((t) => onceOverlaps(t, st.start, st.end) || dueIn(t)).sort((a, b) => (from(a) < from(b) ? -1 : 1));
}

export const oneOffWhen = (t: Task) => dayWhen(t);

/** Which week of a stretch a day is in, of how many. */
export function stretchWeek(st: Stretch, on: LocalDate): { week: number; weeks: number } {
  return { week: Math.floor(diffDays(st.start, on) / 7) + 1, weeks: Math.ceil((diffDays(st.start, st.end) + 1) / 7) };
}

/** A stretch's planned milestones, Project ends included: how many, how many done, and how many late. */
export function stretchCounts(data: PlanData, st: Stretch, ctx: PlanContext) {
  const items = planGroups(data, st, ctx)
    .filter((g) => !g.oneOffs)
    .flatMap((g) => g.items);
  return { total: items.length, done: items.filter((it) => it.reached).length, late: items.filter((it) => it.late).length };
}

export interface StretchRow {
  plan: ProjectPlan;
  st: ProjectStatus;
  /** Open tasks. */
  tasks: number;
  /** What's late, else the next milestone, else the project's end. '' when the next is one of early. */
  next: { text: string; late: boolean };
  /** Its milestones that are in the stretch's plan though due after it, still to do, with that date. */
  early: { title: string; due: string }[];
  /** Its milestones and Project end dated inside the stretch. */
  marks: { key: string; date: LocalDate; state: DiamondState }[];
  /** What only the timeline shows, in words for the row's name. */
  span: string;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/**
 * Every project still going, and any other with milestones in the stretch's plan, a Project end counting as one: those
 * overdue or past their end first, then those in the plan, then the rest, each in the order they were added.
 */
export function stretchRows(data: PlanData, stretch: Stretch, ctx: PlanContext): StretchRow[] {
  const on = today(ctx.clock);
  const inside = (d: LocalDate) => d >= stretch.start && d <= stretch.end;
  const inPlan = (plan: ProjectPlan) => plan.milestones.some((m) => msInPlan(plan, m, stretch)) || doneInPlan(plan, stretch);
  const going = ({ project }: ProjectPlan) => project.state === 'active' || project.state === 'paused';
  const rows = data.plans
    .filter((plan) => inPlan(plan) || going(plan))
    .map((plan): StretchRow => {
      const { project } = plan;
      const st = status(plan, ctx);
      const live = sortedMilestones(plan, ctx).filter((m) => !m.dropped_at);
      const upcoming = live.find((m) => !msReached(plan, m));
      const early = live.filter((m) => !msReached(plan, m) && msInPlan(plan, m, stretch) && effectiveDue(plan, m, ctx) > stretch.end);
      const next = st.late
        ? { text: `${st.late.title}, ${days(diffDays(effectiveDue(plan, st.late, ctx), on))} late`, late: true }
        : st.ended
          ? { text: `End date ${formatDate(project.end)} · ${st.tasksDone ?? st.leftWords}`, late: true }
          : { text: !upcoming ? `${live.length ? 'Project end,' : 'Ends'} ${dayDate(project.end)}` : early.includes(upcoming) ? '' : `${upcoming.title}, ${dayDate(effectiveDue(plan, upcoming, ctx))}`, late: false };
      const marks: StretchRow['marks'] = live
        .filter((m) => inside(effectiveDue(plan, m, ctx)))
        .map((m) => ({ key: m.id, date: effectiveDue(plan, m, ctx), state: msReached(plan, m) ? { met: true } : { on: true, late: msLate(m, ctx) } }));
      if (inside(project.end)) marks.push({ key: 'end', date: project.end, state: { on: true, done: true } });
      const span = [
        project.start > stretch.start ? `starts ${formatDate(project.start)}` : '',
        // Said already, in place of its next milestone.
        !live.length && !st.ended && project.end <= stretch.end ? '' : project.end > stretch.end ? `runs past ${formatDate(stretch.end)}` : `${project.end < on ? 'ended' : 'ends'} ${dayDate(project.end)}`,
      ]
        .filter(Boolean)
        .join(', ');
      return { plan, st, tasks: plan.tasks.filter(isOpenTask).length, next, early: early.map((m) => ({ title: m.title, due: dayDate(effectiveDue(plan, m, ctx)) })), marks, span: span.charAt(0).toUpperCase() + span.slice(1) };
    });
  const needsYou = (r: StretchRow) => !!r.st.late || !!r.st.ended;
  const order = (r: StretchRow) => (needsYou(r) ? 0 : inPlan(r.plan) ? 1 : 2);
  return rows.toSorted((a, b) => order(a) - order(b));
}

export interface WeekAim {
  aim: Minutes;
  done: Minutes;
  /** Blocks still to come. */
  ahead: Minutes;
  /** "2h of 4h this week · 1h more planned" */
  text: string;
}

export interface WeekOnPlan {
  /** "Nov 2 to 8" */
  range: string;
  planned: boolean;
  /** "Draft chapters, Fri Nov 27", with ", and 1 more" for each after it, or null with nothing due. */
  due: string | null;
  /** Task blocks this week that ended with no answer. */
  missed: number;
  /** By project id, for projects with an aim this week. */
  aims: Record<string, WeekAim>;
  /** Each practice's time this week against its target, by practice id: "1h 30m of 3h 30m this week". */
  practices: Record<string, WeekAim>;
}

/**
 * This week as Plan shows it. Aims count with core/weekNumbers' aimMinutes: done is blocks answered Done or Partly and
 * what was ticked with no block, ahead is the blocks still to come, and a missed block counts in neither.
 */
export function weekOnPlan(pw: PlanWeek, data: PlanData, ctx: PlanContext): WeekOnPlan {
  const d = pw.week;
  const { clock } = ctx;
  const end = addDays(d.week, 6);
  const due = data.plans
    .filter((plan) => plan.project.state === 'active')
    .flatMap((plan) =>
      sortedMilestones(plan, ctx)
        .filter((m) => !m.dropped_at && !msReached(plan, m))
        .map((m) => ({ title: m.title, date: effectiveDue(plan, m, ctx) })),
    )
    .filter((m) => m.date >= d.week && m.date <= end)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const placed = weekModel(d, clock).ctx;
  const result = new Map(d.blocks.map((b) => [b.id, b.result]));
  const base = { blocks: d.blocks, tasks: d.records.tasks, from: d.range.from_utc, to: d.range.to_utc };
  const answered = placed.placed.filter((s) => s.id && (result.get(s.id) === 'done' || result.get(s.id) === 'partly'));
  const done = aimMinutes({ ...base, placed: answered, done: d.done, completions: d.completions });
  const ahead = aimMinutes({ ...base, placed: spansAhead(placed.placed.filter((s) => s.id && !result.get(s.id)), placed), done: [], completions: [] });
  const weekPlan = d.weekPlans.find((p) => p.week_start === d.week && !p.deleted_at);
  const aims: Record<string, WeekAim> = {};
  for (const { project } of data.plans) {
    const aim = weekPlan?.aims?.[project.id] ?? project.weekly_aim ?? 0;
    if (project.state !== 'active' || !aim || weekPlan?.skipped_aims?.includes(project.id)) continue;
    const got = { aim, done: done[project.id] ?? 0, ahead: ahead[project.id] ?? 0 };
    aims[project.id] = { ...got, text: `${formatMinutes(got.done)} of ${formatMinutes(aim)} this week${got.ahead ? ` · ${formatMinutes(got.ahead)} more planned` : ''}` };
  }
  return {
    range: formatWeekRange(d.week),
    planned: d.weekPlans.some((p) => p.week_start === d.week && !!p.finished_at && !p.deleted_at),
    due: due.length ? `${due[0]!.title}, ${dayDate(due[0]!.date)}${due.length > 1 ? `, and ${due.length - 1} more` : ''}` : null,
    missed: missedBlocks(d.blocks, d.records.away, clock).length,
    aims,
    practices: Object.fromEntries(Object.values(pw.practiceWeek).map((r) => [r.id, { aim: r.target_min, done: r.spent_min, ahead: 0, text: `${formatMinutes(r.spent_min)} of ${formatMinutes(r.target_min)} this week` }])),
  };
}
