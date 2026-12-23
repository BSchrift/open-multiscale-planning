// The week's numbers, worked out in one place so every screen that shows them agrees. Available is the awake hours
// still ahead. Events are the calendar's busy time and planning blocks inside those hours. Planned is the blocks still
// ahead, the picks with no time yet, the practices still to place and the tasks given a day with no time, at their
// estimates. Free is available less events less planned, below zero when the week is over full. A week under way counts
// from now, so a day gone by adds nothing; a week not yet begun counts whole.

import { aimBucket, tickedMinutes } from './capacity';
import type { Clock } from './clock';
import { formatMinutes, spokenMinutes, weekDates } from './dates';
import { bandRows } from './dayList';
import type { DayBlock } from './dayList';
import { minutesLeft } from './plan';
import { dayAvail, dayBaseAhead, practicesLeft, spansAhead } from './slots';
import type { SlotContext, Span } from './slots';
import type { Instant, LocalDate, Minutes, Practice, Task, TaskCompletion, WeekPick, WeekPlan } from './types';

export type NumberKind = 'project' | 'practice' | 'one_off';

/** The kinds as every screen names them, in this order. */
export const KIND_LABELS: readonly { kind: NumberKind; label: string }[] = [
  { kind: 'project', label: 'Projects' },
  { kind: 'practice', label: 'Practices' },
  { kind: 'one_off', label: 'One offs' },
];

/** Minutes by kind, in the order every screen names them: Projects, Practices, One offs. */
export type KindMinutes = Record<NumberKind, Minutes> & { total: Minutes };

export interface DayNumbers extends KindMinutes {
  date: LocalDate;
  /** The tasks given this day with no time. */
  dayTasks: number;
}

export interface WeekNumbers {
  available: Minutes;
  events: Minutes;
  planned: KindMinutes;
  /** Available less events less planned: below zero when the week is over full. */
  free: Minutes;
  /** Planned over available less events, what the week-fit meter fills: past 1 when over full. */
  share: number;
  /** Each day's part of planned: its blocks still ahead, its practice sessions still to place and its day tasks. Picks
   * with no time and practices counted by the week belong to no day. */
  days: DayNumbers[];
}

const none = (): KindMinutes => ({ project: 0, practice: 0, one_off: 0, total: 0 });

/** A block's kind as plannedByKind has it: practice, one off, else project. */
const spanKind = (s: Span): NumberKind => (s.kind === 'one_off' || s.kind === 'practice' ? s.kind : 'project');
const taskKind = (t: Task | undefined): NumberKind => (t?.kind === 'one_off' ? 'one_off' : 'project');

export function weekNumbers(input: {
  /** The week's hours, events and blocks, with now as its earliest (slotContext). */
  ctx: SlotContext;
  /** This week's picks. */
  picks: readonly Pick<WeekPick, 'task_id' | 'minutes'>[];
  /** The tasks the picks name, and the open tasks that can be on a day's list. A pick whose task is missing counts as a
   * project's. */
  tasks: readonly Task[];
  /** The week's blocks, by which a block on the week finds its task. */
  blocks: readonly (DayBlock & { id: string })[];
  /** The blocks that keep a task off its day's list (core/dayList.ts), when more than the week's: a repeat's later ones. */
  held?: readonly DayBlock[];
  practices: readonly Practice[];
  weekPlan: Pick<WeekPlan, 'skipped_practices' | 'skipped_sessions'> | null;
  clock: Clock;
}): WeekNumbers {
  const { ctx, clock } = input;
  const dates = weekDates(ctx.week);
  const planned = none();
  const days = new Map(dates.map((date) => [date, { date, ...none(), dayTasks: 0 }]));
  const add = (kind: NumberKind, minutes: Minutes, date?: LocalDate) => {
    for (const into of [planned, date ? days.get(date) : undefined]) {
      if (!into) continue;
      into[kind] += minutes;
      into.total += minutes;
    }
  };

  // Planning is busy time, already counted with the events.
  for (const s of spansAhead(ctx.placed, ctx)) if (s.kind !== 'planning') add(spanKind(s), s.end - s.start, s.date);

  // Each task on a day's list from today on, counted on the first such day it's on.
  const dayOf = new Map<string, LocalDate>();
  for (const date of dates.filter((d) => d >= ctx.earliest.date)) {
    for (const r of bandRows(input.tasks, input.held ?? input.blocks, date, clock)) if (!dayOf.has(r.task.id)) dayOf.set(r.task.id, date);
  }
  const taskOf = new Map(input.tasks.map((t) => [t.id, t]));
  const blockTask = new Map(input.blocks.map((b) => [b.id, b.task_id]));
  const placedFor = (taskId: string) => ctx.placed.filter((s) => s.id && blockTask.get(s.id) === taskId).reduce((sum, s) => sum + s.end - s.start, 0);

  // A pick counts what isn't placed yet, past blocks too, since the blocks ahead are counted already. A finished one,
  // or one in a week gone by, has nothing ahead.
  const gone = dates[6]! < ctx.earliest.date;
  const picked = new Set<string>();
  for (const p of gone ? [] : input.picks) {
    const t = taskOf.get(p.task_id);
    if (picked.has(p.task_id) || t?.done_at || t?.cancelled_at || t?.deleted_at) continue;
    picked.add(p.task_id);
    add(taskKind(t), Math.max(0, p.minutes - placedFor(p.task_id)), dayOf.get(p.task_id));
  }
  for (const [id, date] of dayOf) {
    if (!picked.has(id)) add(taskKind(taskOf.get(id)), minutesLeft(taskOf.get(id)!), date);
    days.get(date)!.dayTasks += 1;
  }

  const skipped = input.weekPlan?.skipped_practices ?? [];
  for (const x of practicesLeft(input.practices, ctx, skipped, input.weekPlan?.skipped_sessions ?? [])) {
    if (x.dates) for (const date of x.dates) add('practice', x.length, date);
    else add('practice', x.minutes);
  }

  const available = dates.reduce((sum, d) => sum + dayBaseAhead(d, 'project', ctx), 0);
  const open = dates.reduce((sum, d) => sum + dayAvail(d, 'project', ctx), 0);
  return {
    available,
    events: available - open,
    planned,
    free: open - planned.total,
    share: planned.total / (open || 1),
    days: [...days.values()],
  };
}

/**
 * Minutes toward each aim in the week, by aimBucket: each block's time on the week, past and ahead, and each task ticked
 * from a day's list with no block (tickedMinutes). Week, Review and the widget count aims with it.
 */
export function aimMinutes(input: {
  /** The week's blocks as placed on its days (SlotContext.placed), cut at midnight and at the week's ends. */
  placed: readonly Span[];
  /** The week's blocks, by which a placed span finds its task. */
  blocks: readonly { id: string; task_id?: string | null }[];
  /** Every task the blocks name. */
  tasks: readonly Task[];
  /** Tasks finished in the week, and the week's finishes of repeating one offs. */
  done: readonly Task[];
  completions: readonly Pick<TaskCompletion, 'task_id' | 'done_at' | 'deleted_at'>[];
  from: Instant;
  to: Instant;
}): Record<string, Minutes> {
  const bucketOf = new Map([...input.tasks, ...input.done].map((t) => [t.id, aimBucket(t)]));
  const blockTask = new Map(input.blocks.map((b) => [b.id, b.task_id]));
  const got: Record<string, Minutes> = {};
  const add = (bucket: string | null | undefined, minutes: Minutes) => {
    if (bucket && minutes) got[bucket] = (got[bucket] ?? 0) + minutes;
  };
  for (const s of input.placed) add(bucketOf.get(blockTask.get(s.id ?? '') ?? ''), s.end - s.start);
  const ticked = tickedMinutes({ tasks: input.done, completions: input.completions, blocks: input.blocks, from: input.from, to: input.to });
  for (const [bucket, minutes] of Object.entries(ticked)) add(bucket, minutes);
  return got;
}

/**
 * The week's numbers in words, as every screen says them: the pair "13h 45m planned" and "53h 15m free", or "2h over"; and
 * the fit bar's line, "13h 45m planned of 67h", against the same total: the open time, its events taken off, which what's
 * planned and what's free add up to. `said` is the line in full words.
 */
export function numbersWords(n: { planned: { total: Minutes }; free: Minutes }): { planned: string; rest: string; line: string; said: string } {
  const planned = n.planned.total;
  const open = Math.max(0, planned + n.free);
  return {
    planned: `${formatMinutes(planned)} planned`,
    rest: n.free < 0 ? `${formatMinutes(-n.free)} over` : `${formatMinutes(n.free)} free`,
    line: `${formatMinutes(planned)} planned of ${formatMinutes(open)}`,
    said: `${spokenMinutes(planned)} planned of ${spokenMinutes(open)}`,
  };
}

/** Does it fit's one line, as both planning flows pin it: how it stands first, then planned against the whole. */
export interface FitLineWords {
  state: FitState;
  /** 'Fits', 'Nearly full' or 'Over by 3h'. */
  lead: string;
  /** '9h 50m planned of 98h'. */
  line: string;
  /** Both in full words, for the button that opens the whole fit. */
  said: string;
}

/** The week's, with Nearly full from NEARLY_FULL. */
export function fitLine(n: Pick<WeekNumbers, 'free' | 'share'> & { planned: { total: Minutes } }): FitLineWords {
  const state = fitState(n, true);
  const { line, said } = numbersWords(n);
  const over = state === 'over';
  const calm = state === 'nearly' ? 'Nearly full' : 'Fits';
  return { state, lead: over ? `Over by ${formatMinutes(-n.free)}` : calm, line, said: `${over ? `Over by ${spokenMinutes(-n.free)}` : calm}, ${said}` };
}

/** From this share of the week's open time used, planning's meter reads Nearly full. */
export const NEARLY_FULL = 0.85;

export type FitState = 'calm' | 'nearly' | 'over';

/** How the fit bar reads: over past full everywhere; nearly full from NEARLY_FULL only where `nearly` asks. */
export function fitState(n: Pick<WeekNumbers, 'free' | 'share'>, nearly: boolean): FitState {
  if (n.free < 0) return 'over';
  return nearly && n.share >= NEARLY_FULL ? 'nearly' : 'calm';
}
