// Everything Week reads for one week, and the figures both layouts draw from it. The rules live in core.

import { loadAnalyticsData } from '../../../core/analytics';
import { pushbackLately, weekAlerts, weeklyAims } from '../../../core/capacity';
import type { Clock } from '../../../core/clock';
import { addDays, addWeeks, formatMinutes, formatTimeOfDay, instantMs, thisWeek, today, weekday, weekRange } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { isBacklog } from '../../../core/backlog';
import { isLater } from '../../../core/later';
import { FIRST_BLOCK_MIN, gatherBacklogs, gatherPlans, minutesLeft, NO_ESTIMATE_MIN, oneOffCandidates, pickToPlace, plannable, projectCandidates, scheduleOrder, taskDue, taskWork } from '../../../core/plan';
import type { Candidate, PlanContext, ProjectPlan, WeekInput } from '../../../core/plan';
import { loadWeekPlanning, PLANNING_LEAD_DAYS, weekEstimate, weekGate, weekRow } from '../../../core/planning';
import type { WeekPlanning } from '../../../core/planning';
import { activeMilestones, blocksInRange, completionsSince, doneTasks, inboxCount, inboxIds, needsNewTime, pushbackBlocks, pushbackOutcomes, shownTasks, weekPicks } from '../../../core/queries';
import { blockConflicts, busyEvents, queueItems } from '../../../core/queue';
import type { QueueItem } from '../../../core/queue';
import type { BlockRow } from '../../../core/queries';
import { CALENDAR_ID, getRecord, getSettings, listRecords } from '../../../core/records';
import { dueWords } from '../../../core/dayWords';
import { deadlineOf, onceOverlaps, planOf } from '../../../core/schedule';
import { backOnList, bandRows, beforeThisWeek, canHaveDay, onDayList } from '../../../core/dayList';
import type { DayBlock, DayListRow, NoDayRow } from '../../../core/dayList';
import { leftWords } from '../../../core/dayWords';
import { oneOffWhy, setTimeFit } from '../../../core/setTimes';
import type { SetTimeWhy } from '../../../core/setTimes';
import { closestFit, fits, infoSpans, offers, practicesLeft, practiceSlots, practiceTime, sessionOffers, skippedSessionKey, slotContext } from '../../../core/slots';
import type { Slot, SlotContext, Span, Work } from '../../../core/slots';
import type { LocalDate, Minutes, Practice, Task, TimeBlock } from '../../../core/types';
import { aimMinutes, weekNumbers } from '../../../core/weekNumbers';
import { placedBlocks } from '../../components/weekgrid';
import type { PlacedBlock } from '../../components/weekgrid';
import type { BlockKind } from '../../components/blocks/describe';

/**
 * Reads the week it shows, not the whole history: its blocks and picks, and the last finished plan's picks for the queue;
 * open tasks, every task and milestone of an active project, and the tasks the blocks and picks name; and the blocks and
 * answers of the weeks pushbackLately counts. Every goal, project, practice, time away and week plan, which are few.
 *
 * Every statement goes to the database at once, none waiting on another's answer. Each change has every open screen
 * read again through one queue (core/db.ts), and a statement sent after an answer joins the back of it: read in rounds,
 * Week waited behind the other screens' reads once for each, and on a long history its read-back outlasted the 15
 * seconds the deployed journey gives it (e2e/stack/history-journey.spec.ts).
 */
export async function loadWeek(sql: Sql, clock: Clock, week: LocalDate) {
  const range = weekRange(week, clock.zone());
  const current = thisWeek(clock);
  const [held, done, completions, settings, calendar, sources, weekPlans, picks, queue, records, planning, nextPlanning, inbox, inboxNow] = await Promise.all([
    // The week's blocks and those after it, which keep a task off its day's band (core/dayList.ts), in one statement:
    // each statement waits its turn behind the other screens' after every change.
    blocksInRange(sql, { from_utc: range.from_utc, to_utc: FAR_AHEAD }),
    // What was ticked in the week, which counts toward aims when it had no block.
    doneTasks(sql, range),
    completionsSince(sql, { since: range.from_utc }),
    getSettings(sql),
    getRecord(sql, 'calendar', CALENDAR_ID),
    listRecords(sql, 'calendar_source'),
    listRecords(sql, 'week_plan'),
    weekPicks(sql, week),
    needsNewTime(sql),
    loadAnalyticsData(sql, {
      milestones: activeMilestones(sql),
      tasks: shownTasks(sql, { blocks: range, pushbackBefore: current, week }),
      blocks: pushbackBlocks(sql, current),
      outcomes: pushbackOutcomes(sql, current),
    }),
    loadWeekPlanning(sql, week),
    loadWeekPlanning(sql, addWeeks(week, 1)),
    inboxCount(sql),
    inboxIds(sql),
  ]);
  // In order of start, as blocksInRange gives them, compared as its SQL compares them.
  const after = held.findIndex((b) => b.start >= range.to_utc);
  const blocks = after < 0 ? held : held.slice(0, after);
  const ahead = after < 0 ? [] : held.slice(after);
  return { week, range, blocks, ahead, done, completions, settings, calendar: calendar ?? null, sources, weekPlans, picks, queue, records, planning, nextPlanning, inbox, inboxIds: inboxNow };
}

export type WeekData = Awaited<ReturnType<typeof loadWeek>>;

/** Past any block's start. */
const FAR_AHEAD = '9999-12-31T00:00:00Z';

/** A task that can be added to the week, with what slots.ts needs to suggest times for it. */
export interface AddRow {
  task: Task;
  /** Minutes still to place; a task with no estimate gets half an hour. */
  left: Minutes;
  work: Work;
  context: string;
  /** This week's blocks for it not yet over, soonest first. */
  placed: PlacedBlock[];
}

interface AddGroup {
  name: string;
  oneOffs: boolean;
  rows: AddRow[];
}

/** Work waiting for a time this week: picked tasks, one offs dated in it, and practices short of their target. */
export interface LaneItem {
  /** The task's or practice's. */
  id: string;
  title: string;
  /** Never the Inbox: only work given a home is picked for a week. */
  kind: Exclude<BlockKind, 'inbox'>;
  work: Work;
  /** Minutes still to place. */
  left: Minutes;
  /** A new block's length: up to 2h of a task, or one session of a practice. */
  length: Minutes;
  /** Its deadline: 'Due Fri'. */
  due?: string;
  /** '2h of 3h left', '30m · 7am', '2 more this week · 1h each' */
  line: string;
  /** A one off's dates, or a set day's session's day: it waits above those days. */
  dates?: { from: LocalDate; to: LocalDate };
  /** A practice's sessions still to place, which Unscheduled's count counts. Anything else is one. */
  sessions?: number;
  /** Why the first suggested time isn't the usual one: '9:30am is taken by Dentist, so 10am'. */
  note?: string;
  /** A set day's session whose set time can't be used, and why: the card warns 'Thu · 7am is taken'. */
  why?: SetTimeWhy;
  task?: Task;
  practice?: Practice;
  /** Picked for this week, so it can be taken out again. */
  picked: boolean;
  /** Up to three suggested times, best first. */
  offers: Slot[];
  /**
   * Work that didn't get done, as core/queue.ts finds it: its card says why, and Drop gives it up. Its offers are this
   * week's, or next week's first open time.
   */
  carried?: QueueItem;
}

/** What can be put on the calendar: a task, or a practice's session. */
export type Placeable = Pick<LaneItem, 'id' | 'title' | 'kind' | 'work' | 'task' | 'practice' | 'dates'>;

export const rowItem = (r: AddRow): Placeable => ({ id: r.task.id, title: r.task.title, kind: r.work.kind === 'one_off' ? 'one_off' : 'project', work: r.work, task: r.task });

/** A block taken to another day keeps its time when it fits there, and otherwise lands on the closest time that does. */
export function landOn(date: LocalDate, from: Slot, kind: Work['kind'], ctx: SlotContext, floor: number): Slot {
  const length = from.end - from.start;
  const start = fits(date, from.start, length, kind, ctx) ? from.start : (closestFit(date, from.start, length, kind, ctx) ?? Math.max(from.start, floor));
  return { date, start, end: start + length };
}

/** The due and open dates slots.ts ranks by, from a task's milestone or its own dates. */
function workOf(t: Task, plan: ProjectPlan | null, week: LocalDate, ctx: PlanContext): { work: Work; label: string } {
  // A goal backlog's dates are placeholders, so its tasks are never due.
  const due = taskDue(t, plan && !isBacklog(plan.project) ? plan : null, week, ctx);
  return { work: taskWork(t, due, week), label: due.label };
}

export function weekModel(d: WeekData, device: Clock) {
  const { week, settings, records, calendar, sources } = d;
  // The device's zone, read once for the model. Reading it builds a formatter, and the day lists below read it for each
  // task on every draw: on a long history, seconds of each in the slowed-down page of e2e/stack/history-journey.spec.ts.
  const zone = device.zone();
  const clock: Clock = { now: () => device.now(), zone: () => zone };
  const now = clock.now();
  const current = thisWeek(clock);
  const weekPlan = d.weekPlans.find((p) => p.week_start === week) ?? null;
  const ctx: SlotContext = slotContext({
    week,
    availability: settings.availability,
    avoided: settings.avoided_slots,
    sources,
    calendar,
    blocks: d.blocks,
    clock,
    away: records.away,
    keptFree: weekPlan?.kept_free_days,
  });
  const info: Span[] = infoSpans({ week, calendar, sources, clock });

  const upcoming = d.blocks.filter((b) => !b.result && instantMs(b.end) > now);
  const conflicts = new Map(blockConflicts(upcoming, busyEvents(calendar ?? undefined, sources)).map((c) => [c.block.id, c.event.title]));
  const blocks: PlacedBlock[] = placedBlocks(ctx.placed, d.blocks, now).map((b) => {
    const clash = conflicts.get(b.id);
    return clash ? { ...b, note: `Conflicts with ${clash}`, clash: true } : b;
  });

  // Tasks to add, in the same order as the drawer: work needing a new time, One offs, then projects soonest first.
  const planCtx: PlanContext = { settings, clock, away: records.away };
  // Goal backlogs come after every project, so a picked backlog task waits in Unscheduled like any other.
  const plans = [...gatherPlans(records.projects, records.milestones, records.tasks), ...gatherBacklogs(records.projects, records.milestones, records.tasks)];
  const ranked = plannable(plans, planCtx, week);
  // What a day's list shows waits there, not in Unscheduled, and a missed block of it brings it back there, not to Needs
  // a new time (core/dayList.ts).
  const taskOf = new Map(records.tasks.map((t) => [t.id, t]));
  const listed = (t: Task | undefined) => !!t && onDayList(t, clock);
  const back = (q: QueueItem) => !!taskOf.get(q.id) && backOnList(taskOf.get(q.id)!, q.block_start, clock);
  // What was passed over as this week was planned isn't this week's: it waits in Pick tasks, One offs and its project.
  // Next week's plan, made from Friday, passes nothing over in the week that's still on.
  const plansSoFar = d.weekPlans.filter((p) => p.week_start <= current);
  const queue = queueItems(d.queue, plansSoFar, d.picks, clock).filter((q) => !q.stale && !back(q));
  const carried = new Set(queue.map((q) => q.id));
  const input: WeekInput = {
    weekStart: week,
    picks: d.picks,
    blocks: d.blocks.map((b): TimeBlock => ({ ...b, tz: b.tz ?? clock.zone() })),
    carried,
  };
  const oneOffs = records.tasks.filter((t) => t.kind === 'one_off');
  const addRow = (c: Candidate, plan: ProjectPlan | null): AddRow => {
    const { work, label } = workOf(c.task, plan, week, planCtx);
    const where = plan ? plan.project.title : 'One off';
    return {
      task: c.task,
      left: c.left || NO_ESTIMATE_MIN,
      work,
      context: label ? `${where}, ${label}` : where,
      placed: blocks.filter((b) => b.task_id === c.task.id && !b.ended),
    };
  };
  // A task set to Later isn't for this week until it's back, so it's offered nowhere here (core/later.ts).
  // shortcut: read without the clocks laterData compares, so a released app's pick or a date it took off again leaves
  // the task out here while One offs shows it live; read Week's tasks through laterData if that's ever noticed.
  const forNow = (c: Candidate) => !isLater(c.task, today(clock));
  const groups: AddGroup[] = [
    { name: 'One offs', oneOffs: true, rows: oneOffCandidates(oneOffs, input, planCtx).filter(forNow).map((c) => addRow(c, null)) },
    ...ranked.map((plan) => ({ name: plan.project.title, oneOffs: false, rows: projectCandidates(plan, input, planCtx).filter(forNow).map((c) => addRow(c, plan)) })),
  ];
  const fresh = groups.flatMap((g) => g.rows).filter((r) => carried.has(r.task.id));
  const addGroups = [
    { name: 'Needs a new time', oneOffs: false, rows: fresh },
    ...groups.map((g) => ({ ...g, rows: g.rows.filter((r) => !carried.has(r.task.id)) })),
  ].filter((g) => g.rows.length > 0);
  // A task with a day is on that day's band, so the list to add from leaves it out, unless Choose a time chose it.
  const addList = (keep?: string | null) =>
    addGroups.map((g) => ({ ...g, rows: g.rows.filter((r) => r.task.id === keep || !listed(r.task)) })).filter((g) => g.rows.length > 0);

  // Unscheduled: picks less what's placed, one offs dated in the week with nothing placed, and practices short of
  // their target. Dated ones wait above their days, the rest above the whole week.
  const skippedSessions = weekPlan?.skipped_sessions ?? [];
  const datesOf = (t: Task) => {
    const plan = planOf(t);
    return t.kind === 'one_off' && plan && onceOverlaps(t, week, addDays(week, 6)) ? { from: plan.from, to: plan.to ?? plan.from } : undefined;
  };
  const taskItem = (t: Task, left: Minutes, picked: Minutes | null): LaneItem => {
    const plan = ranked.find((p) => p.project.id === t.project_id) ?? null;
    const { work } = workOf(t, plan, week, planCtx);
    const length = Math.min(left, FIRST_BLOCK_MIN);
    // A one off at a time of day whose time is taken waits saying so, as a practice's day does.
    const dates = datesOf(t);
    const why = dates && dates.from === dates.to ? oneOffWhy(t, dates.from, ctx) : null;
    const due = deadlineOf(t);
    return {
      id: t.id,
      title: t.title,
      kind: t.kind === 'one_off' ? 'one_off' : 'project',
      work,
      left,
      length,
      line: picked && left < picked ? `${formatMinutes(left)} of ${formatMinutes(picked)} left` : formatMinutes(left),
      ...(datesOf(t) ? { dates: datesOf(t)! } : {}),
      ...(due ? { due: dueWords(due, today(clock)).shown } : {}),
      task: t,
      picked: picked !== null,
      offers: offers(length, work, ctx).slice(0, 3),
      ...(why ? { why } : {}),
    };
  };
  const picks = scheduleOrder(plans, oneOffs, input, planCtx);
  const unscheduled: LaneItem[] = [
    ...picks.flatMap((c) => {
      const { picked, left } = pickToPlace(c, blocks);
      return left > 0 ? [taskItem(c.task, left, picked)] : [];
    }),
    ...oneOffs
      .filter((t) => !t.cancelled_at && datesOf(t) && !picks.some((c) => c.task.id === t.id) && !blocks.some((b) => b.task_id === t.id))
      .map((t) => taskItem(t, minutesLeft(t) || NO_ESTIMATE_MIN, null)),
    // A set day's session waits above its own day, at that day's time; a count's wait above the whole week.
    ...practicesLeft(records.practices, ctx, weekPlan?.skipped_practices ?? [], skippedSessions).flatMap((x): LaneItem[] => {
      const p = x.practice;
      const each = { title: p.title, kind: 'practice' as const, work: { kind: 'project' } as Work, length: x.length, practice: p, picked: false };
      if (x.dates) {
        return x.dates.map((date) => {
          const offers = sessionOffers(p, date, ctx);
          const time = practiceTime(p, weekday(date));
          const line = time === null ? formatMinutes(x.length) : `${formatMinutes(x.length)} · usually ${formatTimeOfDay(time)}`;
          const fit = setTimeFit(p, date, ctx);
          const why = fit && 'why' in fit ? { why: fit } : {};
          return { ...each, id: skippedSessionKey(p.id, date), left: x.length, line, dates: { from: date, to: date }, sessions: 1, offers, note: offers[0]?.note, ...why };
        });
      }
      const offers = practiceSlots(p, ctx, skippedSessions).slice(0, 3);
      const line = `${x.sessions} more this week${x.missed ? `, ${x.missed} missed` : ''} · ${formatMinutes(x.length)} each`;
      return [{ ...each, id: p.id, left: x.minutes, line, sessions: x.sessions, offers, note: offers[0]?.note }];
    }),
  ].sort((a, b) => (a.dates?.from ?? '~').localeCompare(b.dates?.from ?? '~'));

  // An unscheduled planning task heads Unscheduled in the week it's due in: next week's, dated to the days before that
  // week starts; this week's, once it has begun unplanned, from today. Clicked, it opens the times; dragged, it's placed.
  const on = today(clock);
  const estimate = weekEstimate(d.inbox, d.weekPlans).minutes;
  const planningItem = (p: WeekPlanning, dates: { from: LocalDate; to: LocalDate }): LaneItem => ({
    id: p.task!.id,
    title: p.task!.title,
    kind: 'planning',
    work: { kind: 'project' },
    left: estimate,
    length: estimate,
    line: formatMinutes(estimate),
    dates,
    task: p.task!,
    picked: false,
    offers: [],
  });
  const planning: LaneItem[] = [
    ...(week === current && d.planning.task && !d.planning.task.deleted_at && weekGate(d.planning, clock) === 'gate'
      ? [planningItem(d.planning, { from: on, to: addDays(week, 6) })]
      : []),
    ...(week === current && weekRow(d.nextPlanning, clock)
      ? [planningItem(d.nextPlanning, { from: on > addDays(d.nextPlanning.week, -PLANNING_LEAD_DAYS) ? on : addDays(d.nextPlanning.week, -PLANNING_LEAD_DAYS), to: addDays(d.nextPlanning.week, -1) })]
      : []),
  ];

  const got = aimMinutes({ placed: ctx.placed, blocks: d.blocks, tasks: records.tasks, done: d.done, completions: d.completions, from: d.range.from_utc, to: d.range.to_utc });
  const aims = weeklyAims({ projects: ranked.map((p) => p.project), oneOffsAim: settings.one_offs_weekly_aim, weekPlan, got });
  // Each day's band: the tasks given that day with no time, drawn on their own days only.
  const held = [...d.blocks, ...d.ahead];
  // The week's time, as every screen says it: what's still ahead, day tasks too (core/weekNumbers.ts).
  const numbers = weekNumbers({ ctx, picks: d.picks.filter((p) => p.week_start === week), tasks: records.tasks, blocks: d.blocks, held, practices: records.practices, weekPlan, clock });
  const days: Record<LocalDate, DayListRow[]> = Object.fromEntries(
    [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).map((date) => [date, bandRows(records.tasks, held, date, clock)]),
  );
  // What Unscheduled shows: the work with no day. A task with a day, or a one off dated in the week, is on its day's band.
  const undated = unscheduled.filter((x) => !x.dates || !x.task);
  const cards = undated.filter((x) => !listed(x.task));
  // Work that didn't get done leads this week's unscheduled, a card for each task not already there: a missed block's,
  // then a task whose day went by before the week. Needs a new time has left out what's back on a day's list
  // (backOnList), but a repeat's earlier missed time waits here. When no time fits it this week, it's offered next week's
  // first open time, off the days Shift days kept free there.
  let nextCtx: SlotContext | undefined;
  const nextWeek = () => {
    const next = addWeeks(week, 1);
    const keptFree = d.weekPlans.find((p) => p.week_start === next)?.kept_free_days;
    return (nextCtx ??= slotContext({ week: next, availability: settings.availability, avoided: settings.avoided_slots, sources, calendar, blocks: d.ahead, clock, away: records.away, keptFree }));
  };
  const late = (t: Task, minutes: Minutes, line: string): LaneItem => {
    const item = taskItem(t, minutes, null);
    return { ...item, line, offers: item.offers.length ? item.offers : offers(item.length, item.work, nextWeek()).slice(0, 1) };
  };
  const missed = [...new Map(queue.map((q) => [q.id, q])).values()]
    .filter((q) => taskOf.has(q.id) && !cards.some((x) => x.id === q.id))
    .map((q): LaneItem => ({ ...late(taskOf.get(q.id)!, q.minutes, carriedLine(q)), carried: q }));
  // Pick tasks lists what went by before the week it plans, so a plan passes over what it left out, as it does missed work.
  // shortcut: only blocks from this week on keep a task off, so one held by an unanswered block of an earlier week shows
  // here too, as it does in Pick tasks; read those blocks if that confuses.
  const passed = plansSoFar.reduce((last, p) => (p.finished_at && !p.deleted_at && p.week_start > last ? p.week_start : last), '');
  const gone = beforeThisWeek(records.tasks, held, clock)
    .filter((r) => r.day >= passed && ![...cards, ...missed].some((x) => x.id === r.task.id))
    .map((r) => {
      const minutes = minutesLeft(r.task) || NO_ESTIMATE_MIN;
      const { due, ...item } = late(r.task, minutes, `${formatMinutes(minutes)} · ${leftWords(r)}`);
      // Left over because it was due, its line has said so.
      return r.reason === 'overdue' || !due ? item : { ...item, due };
    });
  const leftover = week === current ? [...missed, ...gone] : [];
  const pushback = pushbackLately(d.weekPlans, records, clock);
  const waiting = [...leftover, ...cards];

  return {
    ctx,
    info,
    blocks,
    numbers,
    alerts: week >= current ? weekAlerts(ctx, aims, pushback) : [],
    addGroups,
    /** The list to add from, in the phone's drawer: addGroups but the tasks with a day, other than the one being placed. */
    addList,
    /** Everything waiting for a time this week, a task with a day too, for Choose a time to find. */
    unscheduled: [...planning, ...leftover, ...unscheduled],
    /** What Week lists as unscheduled: planning's, then work that didn't get done, then the week's work with no day. */
    cards: [...planning, ...leftover, ...cards],
    /** What's unscheduled on Today and in every count: those but planning's, which has its own row. */
    waiting,
    /**
     * Of those, the tasks, which a day's list offers under No day yet. A practice's session takes a time, never a day
     * alone, and a set day's has its day, so sessions wait in Unscheduled only.
     */
    noDay: waiting.filter((x) => !!x.task),
    toSchedule: toSchedule(waiting, queue),
    /** Each day's band of tasks given that day with no time. */
    days,
    /** A task as Unscheduled shows it, with its suggested times: its own card there, or one for all its time left. */
    itemFor: (t: Task): LaneItem => [...unscheduled, ...leftover].find((x) => x.id === t.id) ?? taskItem(t, minutesLeft(t) || NO_ESTIMATE_MIN, null),
    /** Whether Week's Choose a time can place it: it's a task to add, or waiting in Unscheduled. */
    canChoose: (id: string) => unscheduled.some((x) => x.id === id) || addGroups.some((g) => g.rows.some((r) => r.task.id === id)),
    practices: records.practices,
    /** A block's task's due and open dates, which Shift days keeps it within. */
    workOfBlock: (b: BlockRow): Work => {
      const t = b.task_id ? taskOf.get(b.task_id) : undefined;
      if (!t) return { kind: b.task_kind === 'one_off' ? 'one_off' : 'project' };
      return workOf(t, ranked.find((p) => p.project.id === t.project_id) ?? null, week, planCtx).work;
    },
    current,
    thisPlanned: d.weekPlans.some((p) => p.week_start === current && !!p.finished_at),
  };
}

export type WeekModel = ReturnType<typeof weekModel>;

/** The week's tasks with no day, as the end of `day`'s list shows them. `blocks` are the ones that list is drawn from. */
export const noDayRows = (items: readonly LaneItem[], blocks: readonly DayBlock[], day: LocalDate): NoDayRow[] =>
  items.map(({ task, line, carried, picked, due }) => {
    const can = canHaveDay(task!, blocks);
    return { task: task!, reason: 'own', day, done: false, news: carried ? carried.reason : can ? '' : line, canHaveDay: can, picked, ...(due ? { why: due } : {}) };
  });

/** A card's line for work that didn't get done: '1h · Not done Nov 1', 'Partly done today, 30m left'. */
const carriedLine = (q: QueueItem) => (q.result === 'partly' ? q.reason : `${formatMinutes(q.minutes)} · ${q.reason}`);

/**
 * Unscheduled's count and time, as Today's strip footer, its sheet and the Plan page's This week say them: the week's
 * cards but planning, which has its own row, a practice counting its sessions as Unscheduled's lane does; and the tasks
 * needing a new time that aren't among them.
 */
function toSchedule(cards: readonly LaneItem[], queue: readonly QueueItem[]): { count: number; minutes: Minutes } {
  const rest = queue.filter((q) => !cards.some((x) => x.id === q.id));
  return {
    count: cards.reduce((n, x) => n + (x.sessions ?? 1), 0) + rest.length,
    minutes: cards.reduce((sum, x) => sum + x.left, 0) + rest.reduce((sum, q) => sum + q.minutes, 0),
  };
}
