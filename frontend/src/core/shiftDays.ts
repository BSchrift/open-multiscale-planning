// Shift days: when something takes whole days, the plan moves off them and the days stay free for the rest of their
// week. shiftPreview works out the moves from Schedule's suggestions, and applyShiftDays writes them, with what doesn't
// fit and the practice sessions skipped, as one change with one Undo.
//
// The days are kept on the week plan, as kept_free_days, which slotContext reads so that no suggestion puts work there.
// The list is one field, so two devices keeping days free offline keep only the later device's list, as with
// skipped_sessions; a lost day only lets suggestions back onto it.

import { removeBlock, moveBlock, skipSession, unscheduleBlock } from './blocks';
import type { Clock } from './clock';
import { addWeeks, blockMinutes, localDate, localMinutes, nowInstant, weekDates } from './dates';
import type { PlanChange, RecordWrite } from './plan';
import type { BlockRow } from './queries';
import { getRecord, sessionDay, setWeekPick, weekPickId, weekPlanId } from './records';
import type { Writer } from './records';
import { isRepeating } from './schedule';
import { isPast, offers, slotInstants } from './slots';
import type { Slot, SlotContext, Work } from './slots';
import { closeTask } from './tasks';
import type { LocalDate, Minutes } from './types';

export interface ShiftMove {
  block: BlockRow;
  from: Slot;
  to: Slot;
}

/** A block that can't move without passing its due date, or has no room. */
export interface ShiftStuck {
  block: BlockRow;
  minutes: Minutes;
  due: LocalDate | null;
}

export interface ShiftPreview {
  moves: ShiftMove[];
  stuck: ShiftStuck[];
  /** Practice sessions on the days, skipped unless kept. */
  sessions: BlockRow[];
}

/** For each block that doesn't fit: this week's To schedule (the default), next week, Drop, or null to leave it be. */
export type StuckChoice = 'this' | 'next' | 'drop' | null;

export interface ShiftChoices {
  stuck: Readonly<Record<string, StuckChoice>>;
  /** Sessions ticked off the skips, which stay where they are. */
  keep: readonly string[];
}

/** A block as the day and minutes it starts at, cut at midnight. */
function slotOf(b: BlockRow, zone: string): Slot {
  const start = localMinutes(b.start, zone);
  return { date: localDate(b.start, zone), start, end: Math.min(1440, start + blockMinutes(b)) };
}

/**
 * What Shift days would do to the chosen days: every block on them still to come, not started or answered, moves to
 * Schedule's best suggestion on another day, never over an event or block, within open hours and never past its due
 * date; a block with no such time doesn't fit. Practice sessions there are skipped instead. Planning's blocks stay, as
 * they plan the week rather than being part of it. Pass the week's blocks and its slotContext; workOf gives a task's
 * due date.
 */
export function shiftPreview(days: readonly LocalDate[], blocks: readonly BlockRow[], ctx: SlotContext, workOf: (b: BlockRow) => Work): ShiftPreview {
  const zone = ctx.zone ?? 'UTC';
  const on = blocks.filter((b) => {
    const slot = slotOf(b, zone);
    return days.includes(slot.date) && !isPast(slot.date, slot.start, ctx) && !b.started_at && !b.ended_at && !b.result && b.task_kind !== 'planning';
  });
  const gone = new Set(on.map((b) => b.id));
  let within: SlotContext = { ...ctx, keptFree: [...(ctx.keptFree ?? []), ...days], placed: ctx.placed.filter((s) => !gone.has(s.id ?? '')) };
  const moves: ShiftMove[] = [];
  const stuck: ShiftStuck[] = [];
  for (const block of on.filter((b) => !b.practice_id)) {
    const from = slotOf(block, zone);
    const work = workOf(block);
    const best = offers(blockMinutes(block), work, within).find((o) => !o.late);
    if (!best) {
      stuck.push({ block, minutes: blockMinutes(block), due: work.due ?? null });
      continue;
    }
    const to = { date: best.date, start: best.start, end: best.end };
    moves.push({ block, from, to });
    within = { ...within, placed: [...within.placed, { ...to, id: block.id }] };
  }
  return { moves, stuck, sessions: on.filter((b) => b.practice_id) };
}

/** What a shift did, for its toast. */
export interface ShiftCounts {
  moved: number;
  toSchedule: number;
  nextWeek: number;
  dropped: number;
  skipped: number;
}

/**
 * Writes a shift: the moves, each block that doesn't fit as chosen, the sessions skipped, and the days kept free.
 * Returns the exact reverse, for one Undo, and what it did.
 */
export async function applyShiftDays(
  w: Writer,
  week: LocalDate,
  days: readonly LocalDate[],
  preview: ShiftPreview,
  choices: ShiftChoices,
  clock: Clock,
): Promise<{ reverse: PlanChange; counts: ShiftCounts }> {
  const zone = clock.zone();
  const reverse: RecordWrite[] = [];
  // Each step's reverse goes first, so Undo takes the steps back last to first.
  const did = (change: PlanChange) => reverse.unshift(...change.writes);
  const counts: ShiftCounts = { moved: 0, toSchedule: 0, nextWeek: 0, dropped: 0, skipped: 0 };
  for (const m of preview.moves) {
    did(await moveBlock(w, m.block.id, slotInstants(m.to, zone)));
    counts.moved++;
  }
  for (const { block, minutes } of preview.stuck) {
    const choice = block.id in choices.stuck ? choices.stuck[block.id] : 'this';
    if (choice === 'this' || !block.task_id) {
      if (choice === null) continue;
      did(await unscheduleBlock(w, block.id, week, clock));
      counts.toSchedule++;
    } else if (choice === 'next') {
      did(await toNextWeek(w, week, block, minutes, clock));
      counts.nextWeek++;
    } else if (choice === 'drop') {
      // A repeating task drops just this time, as Drop does in Needs a new time.
      const task = await getRecord(w.sql, 'task', block.task_id);
      did(task && isRepeating(task) ? await removeBlock(w, block.id) : await closeTask(w, block.task_id, 'cancelled', clock));
      counts.dropped++;
    }
  }
  for (const s of preview.sessions) {
    if (choices.keep.includes(s.id) || !s.practice_id) continue;
    did(await removeBlock(w, s.id));
    did(await skipSession(w, week, s.practice_id, sessionDay(s.id, s.practice_id) ?? localDate(s.start, zone), true));
    counts.skipped++;
  }
  did(await keepDaysFree(w, week, days, true));
  return { reverse: { writes: reverse }, counts };
}

/** Off this week's calendar and its picks, and onto next week's, with the block's time added to any pick there. */
async function toNextWeek(w: Writer, week: LocalDate, block: BlockRow, minutes: Minutes, clock: Clock): Promise<PlanChange> {
  const taskId = block.task_id!;
  const writes: RecordWrite[] = [...(await removeBlock(w, block.id)).writes];
  const thisId = weekPickId(week, taskId);
  const here = await getRecord(w.sql, 'week_pick', thisId);
  if (here && !here.deleted_at) writes.unshift({ type: 'week_pick', id: thisId, fields: await w.set('week_pick', thisId, { deleted_at: nowInstant(clock) }) });
  const next = addWeeks(week, 1);
  const nextId = weekPickId(next, taskId);
  const there = await getRecord(w.sql, 'week_pick', nextId);
  const was = there && !there.deleted_at ? there.minutes : 0;
  if (there) writes.unshift({ type: 'week_pick', id: nextId, fields: await w.set('week_pick', nextId, { minutes: was + minutes, deleted_at: null }) });
  else {
    await setWeekPick(w, next, taskId, minutes);
    writes.unshift({ type: 'week_pick', id: nextId, fields: { deleted_at: nowInstant(clock) } });
  }
  return { writes };
}

/**
 * Keeps days of a week free, or releases them. Dates outside the week are left out. Returns the reverse, for Undo,
 * which clears the field of a plan this made rather than deleting the plan.
 */
export async function keepDaysFree(w: Writer, week: LocalDate, dates: readonly LocalDate[], free: boolean): Promise<PlanChange> {
  const id = weekPlanId(week);
  const plan = await getRecord(w.sql, 'week_plan', id);
  const was = Array.isArray(plan?.kept_free_days) ? plan.kept_free_days : [];
  const kept = weekDates(week).filter((d) => (free ? was.includes(d) || dates.includes(d) : was.includes(d) && !dates.includes(d)));
  const kept_free_days = kept.length ? kept : null;
  if (!plan) {
    await w.create('week_plan', { week_start: week, kept_free_days }, id);
    return { writes: [{ type: 'week_plan', id, fields: { kept_free_days: null } }] };
  }
  return { writes: [{ type: 'week_plan', id, fields: await w.set('week_plan', id, { kept_free_days }) }] };
}
