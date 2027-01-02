// Pick tasks as rows: what needs a new time, in one group above the rest, then projects with their open tasks under
// milestones, One offs, the projects that can't be planned now, and those past their end. Both layouts draw from this.
//
// Every project that has started by the week's end shows its tasks; one that starts later is among those that can't be
// planned now, a line saying when. This stretch first: a task is in this stretch when its milestone is in the plan of
// the current stretch, or of the next once that's planned, and one with no milestone when its project ends in one. Its
// projects, and any with something that needs you, come before the rest, each part soonest first. What's outside it
// shows too, until it's hidden (Outside.tsx), which hides only what can wait. A milestone with anything in it that
// needs you stays, wherever it is: overdue, due by the Monday after the week, suggested or in the week. So does a
// project whose pill says it needs you, or that's new since the stretch was planned. Until a stretch is planned
// nothing is outside it, and the view says so.

import type { AimRow } from '../../../../core/capacity';
import type { Clock } from '../../../../core/clock';
import { addDays, formatDate, formatMinutes, formatWeekday, localDate, today } from '../../../../core/dates';
import { dayLine, planOf } from '../../../../core/schedule';
import type { QueueItem } from '../../../../core/queue';
import {
  effectiveDue,
  hasMilestones,
  isPlanned,
  minutesLeft,
  oneOffCandidates,
  plannedIds,
  plannedStretches,
  planStretch,
  projectCandidates,
  taskDue,
  weekMinutesByTask,
  withNoEstimate,
} from '../../../../core/plan';
import type { Candidate, ProjectPlan } from '../../../../core/plan';
import { leftWords } from '../../../../core/dayWords';
import { status } from '../../../../core/status';
import type { ProjectStatus } from '../../../../core/status';
import { backlogId } from '../../../../core/backlog';
import { backSince, backWords, isLater } from '../../../../core/later';
import { hereCounts, matchesFilter, tagsOf } from '../../../../core/tags';
import type { TagFilter } from '../../../../core/tags';
import { ONE_OFFS_BUCKET } from '../../../../core/types';
import type { LocalDate, Milestone, Minutes, Practice, Task } from '../../../../core/types';
import { practicesLeft, spansAhead } from '../../../../core/slots';
import { SLIDER_STEP } from '../../../components/EstimateSlider';
import type { DiamondState } from '../../../components/MilestoneDiamond';
import type { PlanningData, WeekModel } from '../model';

export interface PickTask {
  c: Candidate;
  title: string;
  oneOff: boolean;
  hint?: { minutes: Minutes; why: string };
  /** What Add puts in the plan: the suggested part, or all that's left. */
  adds: Minutes;
  /** The line under the title on desktop. */
  meta: string;
  /** What tapping the title shows on phone. */
  note: string;
  /** Why it needs a new time, such as when it wasn't done, if it does. */
  reason: string;
  /** Finished today: struck through, with Undo, and nothing to add. */
  done: boolean;
  /** Overdue or due by the Monday after the week: its day, negative when overdue. */
  dueDay?: number;
  /** Came back from Later on its day this past week: 'Back today', 'Back since Mon', and the words spoken. */
  back?: { text: string; spoken: string };
  /** In Needs a new time: where it's from, a project or One offs, and what happened: 'Missed Thu Nov 12 · 2h'. */
  where?: string;
  missed?: string;
}

/** A task in the week, for the popup its project's row in Planned opens: what it takes of the week, and how much of that
 * is on the calendar, the least it can take. */
export interface PlannedTask {
  row: PickTask;
  minutes: Minutes;
  placed: Minutes;
}

/** One offs' groups: This week, the rest, and with Later shown, the Later group, closed at first and counted. */
export interface OneOffGroup {
  key: string;
  head: string;
  rows: PickTask[];
  later?: boolean;
  open?: number;
  counts?: string;
}

/** The Later group's key among One offs' groups. */
export const LATER_GROUP = 'later-mark';

export interface PickGroup {
  key: string;
  head: string;
  /** An overdue milestone's line on phone, one line long: 'Gather notes, overdue'. */
  short: string;
  isMs: boolean;
  late: boolean;
  state?: DiamondState;
  rows: PickTask[];
  planned: Minutes;
  milestone?: Milestone;
  /** What it sorts by: its milestone's date, or for Done the project's end. */
  date: LocalDate;
  /** Outside this stretch: dated outside both plans, or in a project outside them. Done and undated never are. */
  outside: boolean;
  /** Something in it needs you, so no filter, fold or switch hides it. */
  must: boolean;
  /** Outside this stretch with nothing that needs you, so it can be hidden, in place under its name and count. */
  folded: boolean;
  /** Its open tasks, as a fold counts them: '2 tasks, 1h 30m, 1 with no estimate'. */
  open: number;
  counts: string;
}

/** Why a project outside this stretch shows: a tag on its heading, shorter on phone, and the words a screen reader hears. */
export interface PickReason {
  long: string;
  short: string;
  sr: string;
  tone: 'red' | 'new' | '';
}

export interface PickProject {
  plan: ProjectPlan;
  status: ProjectStatus;
  aim?: AimRow;
  groups: PickGroup[];
  planned: Minutes;
  /** Every task of it in the week, whatever the tag filter hides: their time is what planned counts. */
  inPlan: PlannedTask[];
  /** In this stretch: a milestone of it is in a plan, or Done is. */
  inStretch: boolean;
  /** Stays while what's outside this stretch is hidden. */
  shown: boolean;
  /** New since the stretch was planned, so it stays whole, with nothing folded. */
  whole: boolean;
  reason?: PickReason;
  /** Its open tasks outside this stretch that can be hidden: those folded, or all of them when it goes whole. */
  more: number;
  /** In the list: with a tag chosen, only a project with a task that has it is. */
  listed: boolean;
  /**
   * With no aim, nothing suggested and nothing that needs you, nor in the week, so it's under Other projects. Kept as it
   * was when the step was entered, so adding time to one doesn't move it.
   */
  quiet: boolean;
}

/** Something that needs you before Continue: a question to answer, a task that needs a new time, or work due. */
export interface NeedItem {
  key: string;
  title: string;
  /** Where it is, a project or One offs. */
  where: string;
  why: string;
  /** The row, for a task; a project's id, for a question. */
  row?: PickTask;
  project?: string;
  /** A project past its end, rather than an overdue milestone. */
  pastEnd?: boolean;
}

export interface NeedYou {
  questions: NeedItem[];
  newTime: NeedItem[];
  due: NeedItem[];
}

const join = (parts: string[]) => parts.filter(Boolean).join('. ');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The pills that mean a project needs you, so it shows in place even outside this stretch. */
const NEEDS_YOU = ['No tasks', 'Behind', 'Overdue', 'Past end date'];

/** '2 tasks, 1h 30m, 1 with no estimate': what a fold holds. */
function counted(rows: readonly PickTask[]) {
  const open = rows.filter((r) => !r.done);
  const minutes = open.reduce((sum, r) => sum + minutesLeft(r.c.task), 0);
  return { open: open.length, counts: [plural(open.length, 'task'), minutes ? formatMinutes(minutes) : ''].filter(Boolean).join(', ') + withNoEstimate(open.map((r) => r.c.task)) };
}

/** The words for everything that needs you, by Continue: at 0 they say so, so the line is never just missing. next: what Continue says. */
export function needWords(need: NeedYou, next = 'Continue to scheduling') {
  const { questions: q, newTime: t, due: d } = need;
  const n = q.length + t.length + d.length;
  if (!n) return { n, line: 'Everything due or overdue is in the week, and nothing is waiting for an answer.', short: 'Everything due or overdue is in the week.', link: '', next };
  const ended = q.filter((x) => x.pastEnd).length;
  const late = q.length - ended;
  const short = (
    [
      [t.length, `${t.length} ${t.length === 1 ? 'needs' : 'need'} a new time`],
      [late, `${late} overdue`],
      [ended, `${ended} past ${ended === 1 ? 'its' : 'their'} end`],
      [d.length, `${d.length} due`],
    ] as const
  )
    .filter(([k]) => k > 0)
    .map(([, w]) => w)
    .join(', ');
  return { n, line: `${short}.`, short, link: `Show the ${n} that need you: ${short}.`, next: `${next}, ${n} need you` };
}

/**
 * tags: the tag filter. With tags chosen, the lists keep only the tasks that have them, and what's counted from the
 * lists follows; the time planned for each project and for One offs still counts every task, so the week's shape holds.
 */
/** later: this device shows Later (core/later.ts), so Later tasks wait in their own closed groups and are never live. */
export function pickModel(d: PlanningData, m: WeekModel, clock: Clock, tags: TagFilter | null = null, later = false) {
  const { ctx, input, hints, queue } = m;
  // Every task the lists could show, by its tags, for the picker's counts; and those the filter hides.
  const everyTags: string[][] = [];
  const hidden = new Set<string>();
  const shows = (c: Candidate) => {
    const own = tagsOf(c.task.tags);
    everyTags.push(own);
    if (matchesFilter(own, tags)) return true;
    hidden.add(c.task.id);
    return false;
  };
  const on = today(clock);
  const parked = (t: Task) => later && isLater(t, on);
  const backOf = (t: Task) => {
    const since = later ? backSince(t, on) : null;
    return since ? backWords(since, on) : null;
  };
  const st = planStretch(d.settings, on);
  // With no cadence there are no stretches to filter by; with one, nothing is filtered until a stretch is planned.
  const stretches = d.settings.plan_cadence ? plannedStretches(d.settings, on) : [];
  const filter = stretches.length > 0;
  const from = stretches[0]?.start ?? '';
  const counts = filter ? stretches : [st];
  // A missed block says how it went; a task left from before the week says the day it had.
  const leftOf = new Map(m.left.map((r) => [r.task.id, leftWords(r)] as const));
  const reasonOf = new Map([...leftOf, ...queue.map((q) => [q.id, q.reason] as const)]);
  const queued = new Map(queue.map((q, i) => [q.id, { q, i }]));

  const task = (c: Candidate, plan: ProjectPlan | null): PickTask => {
    const hint = hints[c.task.id];
    const reason = reasonOf.get(c.task.id) ?? '';
    // A Later task waits for now, whatever an earlier week left of it.
    const carried = parked(c.task) ? '' : c.stale ? `Still want this? ${reason}` : c.carried ? `Needs a new time: ${reason}` : '';
    const back = backOf(c.task);
    const oneOff = c.task.kind === 'one_off';
    const due = taskDue(c.task, plan, input.weekStart, ctx);
    // Its day, then its deadline apart from it; a deadline alone starts the line. A project's own dates are its milestone's.
    const own = oneOff ? [due.label.replace(/^due/, 'Due'), due.by && planOf(c.task) ? `due ${formatDate(due.by)}` : ''].filter(Boolean).join(', ') : dayLine(c.task);
    const dates = hint ? '' : own;
    return {
      c,
      title: c.task.title,
      oneOff,
      ...(hint ? { hint } : {}),
      adds: hint?.minutes ?? c.left,
      meta: join([c.picked ? 'In the plan' : (hint?.why ?? ''), carried, dates]),
      note: join([c.picked ? '' : (hint?.why ?? ''), carried, dates]),
      reason,
      done: !!c.task.done_at,
      ...(due.dueDay != null ? { dueDay: due.dueDay } : {}),
      ...(back ? { back } : {}),
    };
  };
  // Finished today, so a task marked done here stays in its place, struck through, until the day is over.
  const doneToday = (tasks: readonly Task[]): Candidate[] =>
    tasks
      .filter((t) => t.done_at && !t.deleted_at && localDate(t.done_at, clock.zone()) === on)
      .map((t) => ({ task: t, left: 0, ahead: 0, picked: false, week: 0, carried: false, stale: false, placed: false }));
  // Each finished one goes back before the first open one that came after it in the tasks' own order, so it stays
  // where it was, and focus and the pointer stay on the row that was ticked. The open ones keep their order.
  const inPlace = (rows: PickTask[], tasks: readonly Task[]) => {
    const at = new Map(tasks.map((t, i) => [t.id, i]));
    const idx = (r: PickTask) => at.get(r.c.task.id) ?? 0;
    const out = rows.filter((r) => !r.done);
    for (const d of rows.filter((r) => r.done).sort((a, b) => idx(a) - idx(b))) {
      const i = out.findIndex((r) => !r.done && idx(r) > idx(d));
      out.splice(i < 0 ? out.length : i, 0, d);
    }
    return out;
  };
  // A row needs you when it's overdue, needs a new time, is due by the Monday after, is suggested or is in the week. One
  // ticked done today keeps its place, so it never folds away under the pointer.
  const needs = (r: PickTask) => r.done || r.c.carried || r.dueDay != null || !!r.hint || r.c.picked || r.c.placed;
  // A new milestone with no date or stretch can't be in a plan yet, so it shows rather than starting out of sight.
  const fresh = (ms?: Milestone) => filter && !!ms && !ms.due && !ms.stretch && (ms.added_on ?? '') >= from;

  // Needs a new time: one group above everything, each task once, oldest miss first, with where it's from.
  const newTime: PickTask[] = [];
  // A Later task waits in its Later group, whatever an earlier week left of it.
  const carried = (c: Candidate) => (c.carried || c.stale) && !parked(c.task);
  const toNewTime = (c: Candidate, plan: ProjectPlan | null, where: string) => {
    if (!shows(c)) return;
    const q = queued.get(c.task.id)?.q;
    const was = leftOf.get(c.task.id);
    const missed = q ? missedWords(q, clock) : was ? `${was} · ${formatMinutes(c.left)}` : undefined;
    newTime.push({ ...task(c, plan), where, ...(missed ? { missed } : {}) });
  };

  const aims = m.aimRows(m.planned);
  // What a task adds to the week's shape, as Does it fit counts it: picked, its share, or its time placed this week when
  // that's more; else what's still to come of it on the calendar.
  const byTask = weekMinutesByTask(input);
  const placed = weekMinutesByTask({ ...input, picks: [] });
  const inWeek = (c: Candidate) => (c.picked ? (byTask.get(c.task.id) ?? c.week) : c.ahead);
  const inPlan = (cands: readonly Candidate[], plan: ProjectPlan | null): PlannedTask[] =>
    cands.filter((c) => c.picked || inWeek(c) > 0).map((c) => ({ row: task(c, plan), minutes: inWeek(c), placed: Math.min(inWeek(c), placed.get(c.task.id) ?? 0) }));
  const aimOf = (bucket: string) => aims.find((r) => r.bucket === bucket && r.aim > 0);

  const projects: PickProject[] = m.ranked.map((plan) => {
    const { project } = plan;
    const s = status(plan, ctx);
    const inStretch = !filter || stretches.some((x) => plannedIds(plan, x).length > 0);
    // Made, or started, since the stretch began, and in no stretch's plan yet. A project from before added_on has none.
    const whole = filter && !inStretch && (project.start >= from || (project.added_on ?? '') >= from) && !plan.milestones.some((x) => x.stretch);
    const groups: PickGroup[] = [];
    // A task needing a new time is in the group above, but its time in the week is still the project's.
    let carriedPlanned = 0;
    const groupFor = (key: string, head: string, extra: Partial<PickGroup> = {}) => {
      let g = groups.find((x) => x.key === key);
      if (!g) groups.push((g = { key, head, short: head, isMs: false, late: false, rows: [], planned: 0, date: project.end, outside: false, must: false, folded: false, open: 0, counts: '', ...extra }));
      return g;
    };
    const msGroup = (ms: Milestone) => {
      const due = taskDue({ milestone_id: ms.id } as Task, plan, input.weekStart, ctx);
      const late = (due.dueDay ?? 0) < 0;
      return groupFor(ms.id, due.label, {
        isMs: true,
        late,
        milestone: ms,
        date: effectiveDue(plan, ms, ctx),
        short: late ? `${ms.title}, overdue` : due.label,
        state: { on: isPlanned({ milestone_id: ms.id }, plan, counts), late },
      });
    };
    // Tasks already on the calendar stay listed with nothing left to add, so changing an estimate never hides one.
    const cands = [...projectCandidates(plan, input, ctx, true), ...doneToday(plan.tasks)];
    for (const c of cands) {
      if (carried(c)) {
        toNewTime(c, plan, project.title);
        carriedPlanned += inWeek(c);
        continue;
      }
      const ms = taskDue(c.task, plan, input.weekStart, ctx).milestone;
      const g = ms ? msGroup(ms) : groupFor('none', `${hasMilestones(plan) ? 'Project end,' : 'Ends'} ${formatDate(project.end)}`);
      if (shows(c)) g.rows.push(task(c, plan));
      g.planned += inWeek(c);
    }
    // An overdue milestone is asked about on its own line, so it has one even with no open tasks.
    if (s.late) msGroup(s.late).must = true;
    // By date, Project end last.
    groups.sort((a, b) => {
      const key = (g: PickGroup) => `${g.date}${g.isMs ? 0 : 1}`;
      return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
    });
    for (const g of groups) {
      g.rows = inPlace(g.rows, plan.tasks);
      Object.assign(g, counted(g.rows));
      const ms = g.milestone;
      g.must ||= g.rows.some(needs) || fresh(ms);
      if (!filter) continue;
      g.outside = !inStretch || (!!ms && (!!ms.due || !!ms.stretch) && !isPlanned({ milestone_id: ms.id }, plan, stretches));
      g.folded = g.outside && !g.must && !whole;
    }
    const rows = groups.flatMap((g) => g.rows.filter((r) => !r.done));
    const shown = inStretch || whole || NEEDS_YOU.includes(s.pill) || groups.some((g) => g.must);
    const reason = filter && !inStretch ? reasonFor(s, whole, rows, groups) : undefined;
    return {
      plan,
      status: s,
      ...(aimOf(project.id) ? { aim: aimOf(project.id)! } : {}),
      groups,
      planned: groups.reduce((sum, g) => sum + g.planned, carriedPlanned),
      inPlan: inPlan(cands, plan),
      inStretch,
      shown,
      whole,
      ...(reason ? { reason } : {}),
      more: groups.filter((g) => !shown || g.folded).reduce((n, g) => n + g.open, 0),
      listed: !tags?.tags.length || groups.some((g) => g.rows.length > 0),
      quiet: !aimOf(project.id) && !groups.some((g) => g.must),
    };
  });

  // This stretch's own and what needs you first; what's outside it after them, each part still soonest first.
  const first = (p: PickProject) => p.inStretch || p.groups.some((g) => g.must);
  projects.sort((a, b) => Number(first(b)) - Number(first(a)));

  /** The first reason that applies, most pressing first. */
  function reasonFor(s: ProjectStatus, whole: boolean, rows: PickTask[], groups: PickGroup[]): PickReason {
    const tag = (short: string, tone: PickReason['tone'] = '', sr = short.toLowerCase()) => ({ long: `${short}, outside this stretch`, short, sr: `${sr}, outside this stretch`, tone });
    const inWeek = rows.filter((r) => r.c.picked || r.c.placed).length;
    const after = addDays(input.weekStart, 7);
    if (s.late) return { long: 'Overdue, from last stretch', short: 'Overdue, last stretch', sr: 'overdue from the last stretch, outside this stretch', tone: 'red' };
    if (whole) return { long: 'New since you planned this stretch', short: 'New', sr: 'new since you planned this stretch', tone: 'new' };
    if (rows.some((r) => r.dueDay != null)) return tag(`Due by ${formatWeekday(after)}, ${formatDate(after)}`, 'red', `due by ${formatWeekday(after)}, ${formatDate(after)}`);
    if (inWeek) return tag('In this week', '', `${plural(inWeek, 'task')} in this week`);
    if (rows.some((r) => r.hint)) return tag('Suggested');
    if (s.pill === 'Past end date') return tag('Past end date', 'red');
    if (s.pill === 'No tasks') return tag('No tasks');
    if (s.pill === 'Behind') return tag('Behind pace');
    if (groups.some((g) => fresh(g.milestone))) return tag('New milestone', 'new');
    return { long: 'Outside this stretch', short: 'Outside this stretch', sr: 'outside this stretch', tone: '' };
  }

  // Those due this week come first, as oneOffCandidates puts them, each part in the tasks' own order.
  const dueFirst = (c: Candidate) => (taskDue(c.task, null, input.weekStart, ctx).dueDay != null ? 0 : 1);
  const oneOffCands = [...oneOffCandidates(m.oneOffs, input, ctx, true), ...doneToday(m.oneOffs)];
  for (const c of oneOffCands.filter(carried)) toNewTime(c, null, 'One offs');
  const oneOffShown = oneOffCands.filter((c) => !carried(c) && shows(c));
  const liveOneOffs = oneOffShown.filter((c) => !parked(c.task));
  const oneOffParts = [0, 1].map((part) => inPlace(liveOneOffs.filter((c) => dueFirst(c) === part).map((c) => task(c, null)), m.oneOffs));
  // Those back from Later first among the rest, each part in the tasks' own order.
  const notPicked = [...oneOffParts[1]!.filter((r) => r.back), ...oneOffParts[1]!.filter((r) => !r.back)];
  const laterOneOffs = inPlace(oneOffShown.filter((c) => parked(c.task)).map((c) => task(c, null)), m.oneOffs);
  const oneOffGroups: OneOffGroup[] = [
    { key: 'week', head: 'This week', rows: oneOffParts[0]! },
    { key: 'later', head: later ? 'Not due this week' : 'Later or no date', rows: notPicked },
    { key: LATER_GROUP, head: 'Later', rows: laterOneOffs, later: true, ...counted(laterOneOffs) },
  ].filter((g) => g.rows.length);
  const oneOffRows = oneOffGroups.flatMap((g) => g.rows);
  const oneOffs = {
    rows: oneOffRows,
    groups: oneOffGroups,
    aim: aimOf(ONE_OFFS_BUCKET),
    planned: oneOffCands.reduce((sum, c) => sum + inWeek(c), 0),
    inPlan: inPlan(oneOffCands, null),
    count: oneOffRows.filter((r) => r.c.picked).length,
  };

  // Goal backlogs, after every project, in goal order. Their tasks keep arrival order, and with no dates of their own,
  // nothing in them is suggested or due. One with nothing open isn't listed, unless a task in it was finished today,
  // which stays struck through as a project's does.
  const goals = d.records.objectives.filter((g) => g.state !== 'archived' && !g.deleted_at);
  goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const backlogs = goals.flatMap((g) => {
    const plan = m.backlogs.find((b) => b.project.id === backlogId(g.id));
    if (!plan) return [];
    const at = new Map(plan.tasks.map((t, i) => [t.id, i]));
    const key = (c: Candidate) => at.get(c.task.id) ?? 0;
    const cands = [...projectCandidates(plan, input, ctx, true), ...doneToday(plan.tasks)].sort((a, b) => key(a) - key(b));
    for (const c of cands.filter(carried)) toNewTime(c, null, g.title);
    const shown = cands.filter((c) => !carried(c) && shows(c)).map((c) => task(c, null));
    const rows = shown.filter((r) => !parked(r.c.task));
    const laterRows = shown.filter((r) => parked(r.c.task));
    const { open, counts } = counted(rows);
    const laterCounts = counted(laterRows);
    // Its line counts what can be picked now; with only Later tasks open, it says so.
    const line = open || !laterCounts.open ? counts : `Later, ${laterCounts.counts}`;
    return open || laterCounts.open || rows.some((r) => r.done)
      ? [{ goalId: g.id, goal: g.title, plan, rows, later: laterRows, open, counts: line, laterCounts: laterCounts.counts, planned: cands.reduce((sum, c) => sum + inWeek(c), 0), inPlan: inPlan(cands, null) }]
      : [];
  });

  // Each practice's time in the week, as Does it fit counts it: its sessions still to come and those still to place.
  const waiting = new Map(practicesLeft(d.records.practices, m.slot, m.weekPlan?.skipped_practices ?? [], m.weekPlan?.skipped_sessions ?? []).map((x) => [x.practice.id, x.minutes]));
  const sessions = spansAhead(m.slot.placed, m.slot);
  const practices = d.records.practices.flatMap((practice): { practice: Practice; minutes: Minutes }[] => {
    const minutes = sessions.filter((s) => s.practice_id === practice.id).reduce((sum, s) => sum + s.end - s.start, waiting.get(practice.id) ?? 0);
    return minutes ? [{ practice, minutes }] : [];
  });

  const statuses = m.plans.map((plan) => ({ plan, status: status(plan, ctx) }));
  const skipped = m.weekPlan?.skipped_past_end ?? [];
  const pastEnd = statuses.filter(({ plan, status: s }) => plan.project.state === 'active' && s.ended && !skipped.includes(plan.project.id));
  const ranked = new Set(m.ranked.map((p) => p.project.id));
  const others = statuses
    .filter(({ plan }) => ['active', 'paused'].includes(plan.project.state) && !ranked.has(plan.project.id))
    .filter(({ plan }) => !pastEnd.some((p) => p.plan === plan))
    .map(({ plan, status: s }) => {
      const open = plural(plan.tasks.filter((t) => !t.done_at && !t.cancelled_at).length, 'open task');
      return { plan, status: s, sum: plan.project.state === 'paused' ? `${open}. Can't be planned while paused.` : `${open}. ${s.word}.` };
    });

  // What the toggle hides: folds in the projects that stay, and the projects that go whole, in the list's order.
  const where = projects.filter((p) => p.more > 0).map((p) => ({ id: p.plan.project.id, title: p.plan.project.title, n: p.more, hidden: !p.shown }));
  const dates = projects.flatMap((p) => p.groups.filter((g) => (!p.shown || g.folded) && g.open).map((g) => g.date)).sort();
  const outside = {
    n: where.reduce((sum, w) => sum + w.n, 0),
    folded: where.filter((w) => !w.hidden).reduce((sum, w) => sum + w.n, 0),
    where,
    ...(dates[0] ? { earliest: dates[0] } : {}),
  };

  // Missed blocks first, oldest first, then work left from before the week.
  newTime.sort((a, b) => (queued.get(a.c.task.id)?.i ?? queue.length) - (queued.get(b.c.task.id)?.i ?? queue.length));
  // An overdue milestone is counted once, as itself, so its tasks aren't counted again as overdue.
  const lateIds = new Set(projects.flatMap((p) => (p.status.late && p.listed ? [p.status.late.id] : [])));
  const projectRows = projects.flatMap((p) => p.groups.filter((g) => !(g.milestone && lateIds.has(g.milestone.id))).flatMap((g) => g.rows.map((row) => ({ row, where: p.plan.project.title }))));
  const liveOneOffRows = oneOffGroups.filter((g) => !g.later).flatMap((g) => g.rows);
  const allRows = [...projectRows, ...liveOneOffRows.map((row) => ({ row, where: 'One offs' }))].filter(({ row }) => !row.done);
  const item = ({ row, where }: { row: PickTask; where: string }, why: string): NeedItem => ({ key: `t:${row.c.task.id}`, title: row.title, where, why, row });
  const dueOn = (day: number) => addDays(input.weekStart, day);
  const needYou: NeedYou = {
    questions: [
      ...projects.filter((p) => p.status.late && p.listed).map((p) => {
        const ms = p.status.late!;
        return { key: `q:${ms.id}`, title: ms.title, where: p.plan.project.title, why: `overdue since ${formatDate(effectiveDue(p.plan, ms, ctx))}`, project: p.plan.project.id };
      }),
      ...pastEnd.map(({ plan }) => ({ key: `q:${plan.project.id}`, title: plan.project.title, where: 'Project past its end date', why: `ended ${formatDate(plan.project.end)}`, project: plan.project.id, pastEnd: true })),
    ],
    newTime: newTime.filter((row) => !row.done && !row.c.picked).map((row) => item({ row, where: row.where! }, row.missed ? row.missed.charAt(0).toLowerCase() + row.missed.slice(1) : 'needs a new time')),
    due: allRows
      .filter(({ row }) => row.dueDay != null && !row.c.carried && !row.c.picked && !row.c.placed)
      .map((x) => item(x, x.row.dueDay! < 0 ? 'overdue' : `due ${formatWeekday(dueOn(x.row.dueDay!))}, ${formatDate(dueOn(x.row.dueDay!))}`)),
  };

  // Planned milestones with nothing to do under them yet, as stretch planning counts them.
  const noTasks = filter
    ? m.ranked.reduce((n, plan) => {
        const open = (id: string | null) => plan.tasks.some((t) => (t.milestone_id ?? null) === id && !t.done_at && !t.cancelled_at);
        const ids = new Set(stretches.flatMap((x) => plannedIds(plan, x)));
        return n + [...ids].filter((id) => (id.startsWith('done:') ? !plan.tasks.some((t) => !t.done_at && !t.cancelled_at) : !open(id))).length;
      }, 0)
    : 0;

  const planned = [...newTime, ...projects.flatMap((p) => p.groups.flatMap((g) => g.rows)), ...backlogs.flatMap((b) => [...b.rows, ...b.later]), ...oneOffRows].filter((r) => r.c.picked);
  const overdue = projects.flatMap((p) => (p.status.late && p.listed ? [{ plan: p.plan, milestone: p.status.late, due: effectiveDue(p.plan, p.status.late, ctx) }] : []));
  // What Add suggested lists, under each project, and its button's figure, worked out once so the two always agree.
  // Needs a new time is answered in its own group, so it isn't offered there.
  const suggested = [
    ...projects.flatMap((p) => p.groups.flatMap((g) => g.rows.map((r) => ({ r, where: p.plan.project.title, plan: p.plan as ProjectPlan | null })))),
    ...oneOffRows.map((r) => ({ r, where: 'One offs', plan: null })),
  ].filter(({ r }) => hints[r.c.task.id] && !r.c.picked && !r.done);
  const hintMin = suggested.reduce((sum, { r }) => sum + r.adds, 0);
  const picked = m.picks.reduce((sum, p) => sum + p.minutes, 0);
  const cadence = !!d.settings.plan_cadence;
  return {
    /** Needs a new time, and its rows' time left: '4 · 5h 30m'. */
    newTime: { rows: newTime, minutes: newTime.reduce((sum, r) => sum + r.c.left, 0) },
    /** Each project's overdue milestone, the one it asks about, for the line over the list when there are two or more. */
    overdue,
    /** Tasks in the week after, where Needs a new time's second pill puts one. */
    inNext: new Set(d.nextPicks.map((p) => p.task_id)),
    projects,
    backlogs,
    oneOffs,
    practices,
    pastEnd,
    others,
    planned,
    suggested,
    hintMin,
    picked,
    /** This stretch: the first of those planned, or with none planned the one planning would plan. */
    stretch: cadence ? (stretches[0] ?? st) : undefined,
    stretches,
    filter,
    /** Why nothing is outside this stretch, when there's none planned. */
    why: filter ? null : cadence ? { unplanned: st } : ('no cadence' as const),
    outside,
    needYou,
    noTasks,
    inbox: d.records.tasks.filter((t) => t.kind === 'inbox' && !t.done_at && !t.cancelled_at && !t.deleted_at).length,
    /** For the tag filter's slot: every task the lists could show, those showing, and how many have each tag. */
    tagged: { total: everyTags.length, shown: everyTags.length - hidden.size, here: hereCounts(everyTags) },
  };
}


/**
 * What happened to a task needing a new time: 'Missed Thu Nov 12 · 2h', 'Partly Tue Nov 10 · 1h left', or, passed over
 * at the last planning, 'Ignored at last planning · 2h'.
 */
function missedWords(q: QueueItem, clock: Clock): string {
  const on = localDate(q.block_start, clock.zone());
  const day = on === today(clock) ? 'today' : `${formatWeekday(on)} ${formatDate(on)}`;
  if (q.stale) return `Ignored at last planning · ${formatMinutes(q.minutes)}`;
  return q.result === 'partly' ? `Partly ${day} · ${formatMinutes(q.minutes)} left` : `Missed ${day} · ${formatMinutes(q.minutes)}`;
}

/** Things in the order they had, by key, with anything new after what comes before it now. */
export function held<T>(now: readonly T[], was: readonly string[], key: (t: T) => string): T[] {
  const at = new Map(was.map((k, i) => [k, i]));
  const out = now.filter((t) => at.has(key(t))).sort((a, b) => at.get(key(a))! - at.get(key(b))!);
  now.forEach((t, i) => {
    if (!at.has(key(t))) out.splice(i ? out.indexOf(now[i - 1]!) + 1 : 0, 0, t);
  });
  return out;
}

const taskKey = (r: PickTask) => r.c.task.id;

/**
 * Groups and their rows as they were: each row in the group it was in, and a group that's gone since, such as One offs'
 * This week once its last task is ticked, kept while a row is still in it.
 */
function heldGroups<G extends { key: string; rows: PickTask[] }>(now: readonly G[], was: readonly G[]): G[] {
  const home = new Map(was.flatMap((g) => g.rows.map((r) => [taskKey(r), g.key] as const)));
  const rows = now.flatMap((g) => g.rows.map((r) => ({ r, key: home.get(taskKey(r)) ?? g.key })));
  const back = was.filter((g) => !now.some((x) => x.key === g.key) && rows.some((x) => x.key === g.key));
  return held([...now, ...back], was.map((g) => g.key), (g) => g.key).map((g) => ({
    ...g,
    rows: held(rows.filter((x) => x.key === g.key).map((x) => x.r), was.find((x) => x.key === g.key)?.rows.map(taskKey) ?? [], taskKey),
  }));
}

/**
 * Pick as it is now, in the order it had when the step was entered, so marking a task done, or any other change, moves
 * no row while you stay on the step. Entering it again puts everything in its own order. A task that was in Needs a new
 * time stays there once done, rather than going back to its project, and one dropped here comes back to its place.
 */
export function holdOrder(now: PickView, was: PickView, dropped: readonly PickTask[] = []): PickView {
  const wasNew = new Map(was.newTime.rows.map((r) => [taskKey(r), r]));
  const back: PickTask[] = [];
  const pull = (rows: PickTask[]) =>
    rows.filter((r) => {
      const at = wasNew.get(taskKey(r));
      if (at && !now.newTime.rows.some((x) => taskKey(x) === taskKey(r))) back.push({ ...r, where: at.where!, ...(at.missed ? { missed: at.missed } : {}) });
      return !at;
    });
  const pulled = {
    ...now,
    projects: now.projects.map((p) => ({ ...p, groups: p.groups.map((g) => ({ ...g, rows: pull(g.rows) })) })),
    oneOffs: { ...now.oneOffs, groups: now.oneOffs.groups.map((g) => ({ ...g, rows: pull(g.rows) })) },
    backlogs: now.backlogs.map((b) => ({ ...b, rows: pull(b.rows), later: pull(b.later) })),
  };
  const projectKey = (p: PickProject) => p.plan.project.id;
  const projects = held(pulled.projects, was.projects.map(projectKey), projectKey).map((p) => {
    const before = was.projects.find((x) => projectKey(x) === projectKey(p));
    // One added since, such as a project made here, goes in the list itself.
    return before ? { ...p, quiet: before.quiet, groups: heldGroups(p.groups, before.groups) } : { ...p, quiet: false };
  });
  const oneOffGroups = heldGroups(pulled.oneOffs.groups, was.oneOffs.groups);
  // A backlog's live rows and its Later rows are held as two groups, so a Later task picked here stays in its group.
  const parts = (b: PickView['backlogs'][number]) => [
    { key: 'live', rows: b.rows },
    { key: LATER_GROUP, rows: b.later },
  ];
  const backlogs = held(pulled.backlogs, was.backlogs.map((b) => b.goalId), (b) => b.goalId).map((b) => {
    const before = was.backlogs.find((x) => x.goalId === b.goalId);
    if (!before) return b;
    const kept = heldGroups(parts(b), parts(before));
    return { ...b, rows: kept.find((g) => g.key === 'live')?.rows ?? [], later: kept.find((g) => g.key === LATER_GROUP)?.rows ?? [] };
  });
  // A task dropped here has gone from the lists, so its row comes back as it was, struck through.
  const shown = new Set([...now.newTime.rows, ...back].map(taskKey));
  const newTime = held([...now.newTime.rows, ...back, ...dropped.filter((r) => !shown.has(taskKey(r)))], [...wasNew.keys()], taskKey);
  return {
    ...pulled,
    newTime: { rows: newTime, minutes: newTime.reduce((sum, r) => sum + r.c.left, 0) },
    projects,
    oneOffs: { ...pulled.oneOffs, groups: oneOffGroups, rows: oneOffGroups.flatMap((g) => g.rows) },
    backlogs,
  };
}

/**
 * The stops a week's time for a task can take: each slider step under its time, then all of it, so a 22 minute task
 * reaches 22m rather than stopping at 20m.
 */
export function weekStops(left: Minutes): Minutes[] {
  const stops: Minutes[] = [];
  for (let m = SLIDER_STEP; m < left; m += SLIDER_STEP) stops.push(m);
  return [...stops, left];
}

/** Minutes on this week's calendar when that's all the time a task has left, else 0. */
export const allOnCalendar = (c: Candidate) => (c.left ? 0 : c.ahead);

/** A picked task's time this week: '2h', or '15m on calendar' once all of it is there, whatever its share says. */
export const weekText = (c: Candidate) => (allOnCalendar(c) ? `${formatMinutes(c.ahead)} on calendar` : formatMinutes(c.week));

/** The stop nearest a time, for a slider's value. */
export const stopIndex = (stops: readonly Minutes[], minutes: Minutes) =>
  stops.reduce((best, m, i) => (Math.abs(m - minutes) < Math.abs(stops[best]! - minutes) ? i : best), 0);

export type PickView = ReturnType<typeof pickModel>;

/** The aim meter's words, shared by both layouts. */
export function aimWords(aim: AimRow) {
  const value = aim.skipped ? 'Skipped' : `${formatMinutes(aim.got)} of ${formatMinutes(aim.aim)}`;
  const alt = aim.skipped
    ? 'Weekly aim skipped this week'
    : `Weekly aim ${formatMinutes(aim.aim)}, ${formatMinutes(aim.got)} planned${aim.met ? ', reached' : `, ${formatMinutes(aim.aim - aim.got)} short`}`;
  return { value, alt, cls: aim.skipped ? 'off' : aim.met ? 'met' : '', canSkip: aim.aim > 0 && (!aim.met || aim.skipped) };
}
