// What the planning row, the prompt to plan and the times sheet read, and every change they make, each one
// transaction with its message and Undo.

import { useSyncExternalStore } from 'react';
import type { Clock } from '../../../core/clock';
import { formatDate, formatDayLong, formatTime, formatTimeOfDay, formatWeekday, thisWeek, weekRange, weekStart } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import type { PlanChange } from '../../../core/plan';
import {
  deleteBoth,
  deletePlanning,
  scheduleBoth,
  startBoth,
  isWeek,
  nowSlot,
  planningId,
  planningTimes,
  schedulePlanning,
  skipWeek,
  startPlanning,
  stretchEstimate,
  usualTime,
  weekEstimate,
} from '../../../core/planning';
import type { Estimate, PlanningFor } from '../../../core/planning';
import type { Stretch } from '../../../core/plan';

/** A stretch's planning, as the shared row holds it. */
type Both = { stretch: Stretch; first: boolean };
import { blocksInRange, inboxCount } from '../../../core/queries';
import type { BlockRow } from '../../../core/queries';
import { markMissed } from '../../../core/queue';
import { CALENDAR_ID, getRecord, getSettings, listRecords, outcomeId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { slotInstants } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import type { LocalDate, Minutes } from '../../../core/types';
import { recorded } from '../../../core/undo';
import type { Recorded } from '../../../core/undo';
import { useNav } from '../../app/nav';
import type { RouteParams } from '../../app/registry';
import { useApp, useMutation, useQuery } from '../../app/store';
import { useToast } from '../Toast';
import type { ToastStep } from '../Toast';

// The weekly reminder's Choose a time asks Today's row to open its times, as a notification's Partly asks for its
// prompt.
let planningRequest: LocalDate | null = null;
const requestListeners = new Set<() => void>();

export function requestPlanningTimes(week: LocalDate | null): void {
  planningRequest = week;
  for (const notify of requestListeners) notify();
}

/** The week whose times a notification asked to open, if any. Clear it with requestPlanningTimes(null). */
export function usePlanningRequest(): LocalDate | null {
  return useSyncExternalStore(
    (notify) => {
      requestListeners.add(notify);
      return () => void requestListeners.delete(notify);
    },
    () => planningRequest,
  );
}

/** 'Fri 5pm' */
export const shortTime = (s: Slot) => `${formatWeekday(s.date)} ${formatTimeOfDay(s.start)}`;
/** 'Friday, Nov 6 at 5pm', for a control's name. */
export const longTime = (s: Slot) => `${formatDayLong(s.date)} at ${formatTimeOfDay(s.start)}`;

/** '30 minutes', '1 hour 15 minutes': what a screen reader says for '1h 15m'. */
export function spokenMinutes(minutes: Minutes): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? unit(h, 'hour') : '', m || !h ? unit(m, 'minute') : ''].filter(Boolean).join(' ');
}

async function loadInput(sql: Sql, clock: Clock, p: PlanningFor) {
  const current = thisWeek(clock);
  const zone = clock.zone();
  // The week the times can reach: a week's own, or the one a stretch starts in.
  const week = isWeek(p) ? p : weekStart(p.stretch.start);
  return {
    settings: await getSettings(sql),
    calendar: (await getRecord(sql, 'calendar', CALENDAR_ID)) ?? null,
    sources: await listRecords(sql, 'calendar_source'),
    // This week's blocks, and next week's too when planning it, so times offered go around them.
    blocks: await blocksInRange(sql, { from_utc: weekRange(current, zone).from_utc, to_utc: weekRange(week > current ? week : current, zone).to_utc }),
    inbox: await inboxCount(sql),
    // What the estimate and your usual time learn from.
    plans: await listRecords(sql, 'week_plan'),
  };
}

/** The estimate, your usual time, and the times to offer for planning a week or a stretch at a length. Null until loaded. */
export function usePlanningTimes(p: PlanningFor) {
  const { clock } = useApp();
  const key = planningId(p);
  const data = useQuery((sql, c) => loadInput(sql, c, p), [key]).data;
  if (!data) return null;
  const estimate = isWeek(p) ? weekEstimate(data.inbox, data.plans) : stretchEstimate(data.settings, p.first);
  // Your usual time is the weekly habit; a stretch comes too seldom for one.
  const usual = isWeek(p) ? usualTime(data.plans, clock.zone()) : null;
  const input = { ...data, clock };
  return {
    estimate,
    inbox: data.inbox,
    input,
    usual,
    times: (minutes: Minutes) => planningTimes(p, minutes, input, usual),
    now: (minutes: Minutes) => nowSlot(minutes, data.blocks, clock),
  };
}

/** Choose another time: planning taken to Week, to place by hand beside what's busy. */
export interface PlanningPlace {
  for: PlanningFor;
  minutes: Minutes;
  /** Both plans in one block: the week the stretch's block plans too. */
  both?: LocalDate;
  /** The best time offered, where the block waits first. */
  at?: Slot;
  /** The week of the planning flow it came from, which Place here and Cancel go back to. */
  flow?: LocalDate;
}

/** Week's route params for placing it: place, as a task's Find a time has, and the rest as it was chosen. */
export const placePlanningParams = (p: PlanningPlace): RouteParams => ({ place: planningId(p.for), planning: JSON.stringify(p) });

/** What Week reads back from those params; null when it's placing a task, or nothing. */
export const planningToPlace = (params: RouteParams): PlanningPlace | null => (params.planning ? (JSON.parse(params.planning) as PlanningPlace) : null);

/** 'About 30m, a first guess.', 'About 30m, from your last 4 plans.' */
export const estimateSource = (e: Estimate) => (e.guess ? ', a first guess.' : `, from your last ${e.from === 1 ? 'plan' : `${e.from} plans`}.`);

export function usePlanningActions() {
  const { clock } = useApp();
  const nav = useNav();
  const toast = useToast();
  // Each change comes back with what it wrote, for the undo history.
  const { run, pending } = useMutation(async (w, fn: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await fn(w)));
  const zone = clock.zone();
  /** The undo history names each change by the planning task it was done to. */
  const of = (p: PlanningFor) => ({ type: 'task' as const, id: planningId(p) });
  const undoable = async (fn: (w: Writer) => Promise<PlanChange>, message: string, step: Omit<ToastStep, keyof Recorded>) => {
    const done = await run(fn);
    if (done) toast.show(message, { step: { ...step, ...done } });
    return done?.reverse;
  };
  const schedule = (p: PlanningFor, slot: Slot) =>
    undoable((w) => schedulePlanning(w, p, slotInstants(slot, zone), clock), `Planning scheduled for ${shortTime(slot)}.`, { name: 'Schedule', subject: of(p) });
  const both = (s: Both, week: LocalDate, slot: Slot) =>
    undoable((w) => scheduleBoth(w, s, week, slotInstants(slot, zone), clock), `Planning scheduled for ${shortTime(slot)}.`, { name: 'Schedule', subject: of(s) });

  return {
    pending,
    schedule,
    /** Choose another time's block, placed on Week as the times sheet would schedule it. */
    place: (p: PlanningPlace, slot: Slot) => (p.both && !isWeek(p.for) ? both(p.for, p.both, slot) : schedule(p.for, slot)),
    remove: (p: PlanningFor) =>
      undoable(
        (w) => deletePlanning(w, p, clock),
        `Planning for ${isWeek(p) ? `the week of ${formatDate(p)}` : `${formatDate(p.stretch.start)} to ${formatDate(p.stretch.end)}`} deleted.`,
        { name: 'Delete', subject: of(p) },
      ),
    skip: (week: LocalDate) =>
      undoable((w) => skipWeek(w, week, clock), `Skipped planning ${week === thisWeek(clock) ? 'this' : 'next'} week.`, { name: 'Skip for now', subject: of(week) }),
    /** Both plans in one block, the stretch's, covering the week. */
    scheduleBoth: both,
    removeBoth: (s: Both, week: LocalDate) =>
      undoable((w) => deleteBoth(w, s, week, clock), `Planning for ${formatDate(s.stretch.start)} to ${formatDate(s.stretch.end)} and the week of ${formatDate(week)} deleted.`, {
        name: 'Delete',
        subject: of(s),
      }),
    startBoth: async (s: Both, week: LocalDate, minutes: Minutes) => {
      let until: string | null = null;
      const done = await run(async (w) => {
        const started = await startBoth(w, s, week, minutes, clock);
        until = started.until;
        return started.reverse;
      });
      if (done && until) toast.show(`Planning until ${formatTime(until, zone)}.`, { step: { name: 'Start', subject: of(s), ...done } });
      nav.openFlow('plan');
    },
    /**
     * Places a block from now, for the estimate unless given a length, unless one is under way, there's no time or the
     * week or stretch is planned already. Then opens planning on it. After time away, it marks the missed blocks given
     * Missed in the same change, which its toast says, counting each task once.
     */
    start: async (p: PlanningFor, minutes?: Minutes, missed: readonly BlockRow[] = []) => {
      let until: string | null = null;
      let marked = 0;
      const done = await run(async (w) => {
        const mark = await markMissed(w, missed, clock);
        const ids = new Set(mark.writes.map((x) => x.id));
        marked = new Set(missed.filter((b) => ids.has(outcomeId(b.id))).map((b) => b.task_id)).size;
        const started = await startPlanning(w, p, minutes, clock);
        until = started.until;
        return { writes: [...started.reverse.writes, ...mark.writes] };
      });
      if (done && marked) toast.show(`Marked ${marked} missed.`, { step: { name: 'Mark missed', subject: of(p), ...done } });
      else if (done && until) toast.show(`Planning until ${formatTime(until, zone)}.`, { step: { name: 'Start', subject: of(p), ...done } });
      if (isWeek(p)) nav.openFlow('planning', { week: p });
      else nav.openFlow('plan');
    },
  };
}
