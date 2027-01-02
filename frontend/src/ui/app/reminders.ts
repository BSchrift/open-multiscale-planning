// Keeps this device's notifications in step with the plan, and answers them with the same writes the in-app
// prompts make. useReminders is mounted once, in the Shell. The list is rebuilt from records whenever they change
// (including a sync), when the app comes to the front, and after "Ask again", so an answer given on another device
// clears the prompt here at this device's next sync. An answer to a notification syncs first, and acts only if the
// block is still the one the notification was about.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { answerBlock, answerBlocks, endNow, extendBlock, resumeBlock, startBlock, swapBlocks, unscheduleBlock, workMinutes } from '../../core/blocks';
import type { Clock } from '../../core/clock';
import type { PlanChange } from '../../core/plan';
import { addWeeks, dayRange, instantMs, localDate, thisWeek, today, weekStart } from '../../core/dates';
import { perf } from '../../core/perf';
import { planCard, planningReminder, planningWeekOf } from '../../core/planning';
import { blockRow, blocksInRange } from '../../core/queries';
import type { BlockRow } from '../../core/queries';
import { CALENDAR_ID, getRecord, listRecords, outcomeId } from '../../core/records';
import { blockToTrade, REMINDER_ACTION, reminderRange, remindersToSchedule, snoozeUntil } from '../../core/reminders';
import type { Instant, Reminder, TimeBlock } from '../../core/types';
import { recorded } from '../../core/undo';
import type { Recorded } from '../../core/undo';
import type { ReminderResponse } from '../../platform/types';
import { requestPlanningTimes } from '../components/planning/usePlanning';
import { useToast } from '../components/Toast';
import { loadPlanCard } from '../screens/today/data';
import { useHeadsUp } from './headsUp';
import { useNav } from './nav';
import { requestShowBlock } from './showBlock';
import { useApp, useMutation, useQuery } from './store';

/** What Still going adds, from a notification or the end-of-block prompt. */
export const STILL_GOING_MIN = 30;

// "Ask again in 10 minutes", by block id. Kept on this device only: at worst one snoozed question isn't asked again.
const SNOOZE_KEY = 'multiscale.snoozes';
const snoozeListeners = new Set<() => void>();
let snoozeCache: { raw: string; value: Readonly<Record<string, Instant>> } = { raw: '{}', value: {} };

function readSnoozes(): Readonly<Record<string, Instant>> {
  let raw = '{}';
  try {
    raw = localStorage.getItem(SNOOZE_KEY) ?? '{}';
  } catch {
    // Storage can be blocked; nothing is snoozed then.
  }
  if (raw !== snoozeCache.raw) snoozeCache = { raw, value: snoozesOf(raw) };
  return snoozeCache.value;
}

/** The snoozes as stored: an object of instants, or none. A value of another type would stop the reminders drawing. */
export function snoozesOf(raw: string): Readonly<Record<string, Instant>> {
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((entry): entry is [string, Instant] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

export function snoozeBlock(blockId: string, until: Instant): void {
  // Snoozes more than a day older than this one are dropped as it's added, so the list never grows.
  const cutoff = instantMs(until) - 86_400_000;
  const kept = Object.entries(readSnoozes()).filter(([, at]) => instantMs(at) > cutoff);
  try {
    localStorage.setItem(SNOOZE_KEY, JSON.stringify({ ...Object.fromEntries(kept), [blockId]: until }));
  } catch {
    // The snooze still holds for this session through the cache below.
    snoozeCache = { raw: snoozeCache.raw, value: { ...snoozeCache.value, [blockId]: until } };
  }
  for (const notify of snoozeListeners) notify();
}

export function useSnoozes(): Readonly<Record<string, Instant>> {
  return useSyncExternalStore((notify) => {
    snoozeListeners.add(notify);
    return () => void snoozeListeners.delete(notify);
  }, readSnoozes);
}

// A notification is scheduled from this device's copy of the plan, and once delivered it stays showing whatever is
// scheduled after it, while syncs and edits change its block. Native code hands back only the id of the one answered,
// so the id carries the block as it was scheduled: the reminder's kind, and the block's times and work. Record ids never
// hold a space, so spaces set these apart. A block moved, lengthened or given other work gets new ids, and its old
// pending notifications still go, since every platform's replaceAll replaces its whole list.
const workOf = (block: { task_id?: string | null; practice_id?: string | null }) => block.task_id ?? block.practice_id ?? '';
const withBlock = (reminder: Reminder, block: BlockRow): Reminder => ({
  ...reminder,
  id: [reminder.id, reminder.kind, block.start, block.end, workOf(block)].join(' '),
});

/**
 * Whether the block has changed since the notification with this id was scheduled: moved, lengthened or given other
 * work, for a start or check-in, started, and for a pause, resumed. One scheduled before ids carried the block can't
 * tell, so it has.
 */
function changedSince(reminderId: string, block: Pick<TimeBlock, 'start' | 'end' | 'task_id' | 'practice_id' | 'started_at' | 'paused_at'>): boolean {
  const [, kind, start, end, work] = reminderId.split(' ');
  if (work === undefined) return true;
  const moved = start !== block.start || end !== block.end || work !== workOf(block);
  if (moved) return true;
  if (kind === 'still_paused') return !block.paused_at;
  // The heads-up before an end is for a block under way, so a pause makes it stale.
  if (kind === 'before_end') return !!block.paused_at;
  return kind !== 'block_end' && !!block.started_at;
}

const isHeadsUp = (reminderId: string) => ['before_start', 'before_end'].includes(reminderId.split(' ')[1] ?? '');

const STALE = 'stale';
/** Mark done from a notification: what the toast says, and what its Undo puts back. */
type Finished = { finished: string; subject: { type: 'task' | 'time_block'; id: string }; done: Recorded };
/** How long an answer waits for a sync, which a weak network can stretch past the time iOS gives a background action. */
const SYNC_WAIT_MS = 2000;

// A notification's Partly needs the app to ask for the time left, so it asks Today to open that block's prompt. The Now
// card's Stop for now asks the same with `stop`, whose answer also ends the block then.
type PromptRequest = { blockId: string; stop: boolean };
let promptRequest: PromptRequest | null = null;
const requestListeners = new Set<() => void>();

export function requestPrompt(blockId: string | null, stop = false): void {
  promptRequest = blockId ? { blockId, stop } : null;
  for (const notify of requestListeners) notify();
}

/** The block a notification or Stop for now asked to answer in the app, if any. Clear it with requestPrompt(null). */
export function usePromptRequest(): PromptRequest | null {
  return useSyncExternalStore(
    (notify) => {
      requestListeners.add(notify);
      return () => void requestListeners.delete(notify);
    },
    () => promptRequest,
  );
}

export function useReminders(): void {
  const { platform, clock, sync } = useApp();
  const nav = useNav();
  const toast = useToast();
  const snoozed = useSnoozes();
  const headsUp = useHeadsUp();
  const [wake, setWake] = useState(0);
  useEffect(() => platform.lifecycle.onForeground(() => setWake((n) => n + 1)), [platform]);
  // The iPhone's UI tests ask, through the debug build, before they leave the app for a notification (RemindersUITests):
  // the reminders are read again, and the mark reminders:set says when a list read after the ask is set. Nothing else
  // asks, and unasked there's no mark.
  const asks = useRef(0);
  useEffect(() => {
    const ask = () => {
      asks.current += 1;
      setWake((n) => n + 1);
    };
    window.addEventListener('multiscale-settle-reminders', ask);
    return () => window.removeEventListener('multiscale-settle-reminders', ask);
  }, []);
  // A Mac keeps running closed, and waking is when it has most likely moved time zone: the words then say the new times.
  useEffect(() => platform.onWake?.(() => setWake((n) => n + 1)), [platform]);

  const { data } = useQuery(
    async (sql, c) => {
      const ask = asks.current;
      // For the weekly reminder while next week's planning has no time: what its card to plan reads, for its counts line.
      const card = await loadPlanCard(sql, c, addWeeks(thisWeek(c), 1));
      return {
        blocks: await blocksInRange(sql, reminderRange(c)),
        settings: card.settings,
        away: card.away,
        inbox: card.inbox,
        plans: await listRecords(sql, 'week_plan'),
        calendar: (await getRecord(sql, 'calendar', CALENDAR_ID)) ?? null,
        sources: await listRecords(sql, 'calendar_source'),
        next: card.planning,
        counts: planCard(card, c)?.counts ?? [],
        ask,
      };
    },
    [wake],
  );

  // One at a time and in order, so an older list can never land after a newer one.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  // Gone from the screen, as on signing out, which may be erasing them: no list still waiting its turn is set.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const asked = useRef(false);
  // What replaceAll was given, while it can still be showing.
  const sent = useRef<Reminder[]>([]);
  // Each list's turn, and the last ask a set list has answered.
  const runs = useRef(0);
  const answered = useRef(0);
  useEffect(() => {
    if (!data) return;
    const blocks = new Map(data.blocks.map((b) => [b.id, b]));
    // A planning block for a week an older app already planned asks nothing: the Now card offers to free it.
    const planned = new Set(data.plans.filter((p) => p.finished_at).map((p) => p.week_start));
    const asking = data.blocks.filter((b) => !planned.has(planningWeekOf(b.task_id) ?? ''));
    const weekly = planningReminder(data.next, { ...data, clock, on: data.settings.reminders.planning !== false });
    // Once its time comes a notification shows until it's answered or closed, so one that answering would find stale,
    // its block answered, moved or deleted since, is closed.
    const weeklyId = weekly && `${weekly.id} ${weekly.kind}`;
    const stale = (r: Reminder) => {
      if (planningWeekOf(r.block_id)) return r.id !== weeklyId;
      // A heads-up goes once the start or end it came before has come, as the reminder then takes its place.
      if (r.until && instantMs(r.until) <= clock.now()) return true;
      const block = blocks.get(r.block_id);
      return !block || !!block.result || changedSince(r.id, block);
    };
    const due = sent.current.filter((r) => instantMs(r.at) <= clock.now());
    const closing = due.filter(stale).map((r) => r.id);
    const list = [
      ...remindersToSchedule(asking, data.settings.reminders, data.away, clock, snoozed, data.inbox, headsUp).map((r) => withBlock(r, blocks.get(r.block_id)!)),
      ...(weekly && instantMs(weekly.at) > clock.now() ? [{ ...weekly, id: `${weekly.id} ${weekly.kind}` }] : []),
    ].sort((a, b) => instantMs(a.at) - instantMs(b.at));
    const run = ++runs.current;
    chain.current = chain.current
      .then(async () => {
        // Asked once there's something to remind about, rather than at first launch with an empty plan.
        if (list.length > 0 && !asked.current && !gone.current) {
          asked.current = true;
          await platform.notifications.requestPermission();
        }
        if (gone.current) return;
        await platform.notifications.replaceAll(list);
        if (closing.length > 0) await platform.notifications.cancel(closing);
      })
      .catch((error: unknown) => console.error('Scheduling reminders failed', error))
      .then(() => {
        // Only the newest list answers, since one still to set would replace it.
        if (run !== runs.current || data.ask <= answered.current) return;
        answered.current = data.ask;
        performance.clearMarks('reminders:set');
        performance.mark('reminders:set');
      });
    sent.current = [...due.filter((r) => !closing.includes(r.id)), ...list];
    // wake too, since a read that finds the same rows keeps them, and the words follow the device's time zone.
  }, [data, snoozed, headsUp, platform, clock, wake]);

  // tap is the clock as of the answer, which a sync came between.
  const answer = useMutation(async (w, { reminder_id, block_id: id, action_id: action }: ReminderResponse, tap: Clock) => {
    const block = await getRecord(w.sql, 'time_block', id);
    if (!block || block.cancelled || block.deleted_at || changedSince(reminder_id, block)) return STALE;
    // A delivered notification stays in Notification Center after the block is answered elsewhere, so it's stale.
    const outcome = await getRecord(w.sql, 'block_outcome', outcomeId(id));
    if (outcome && !outcome.deleted_at) return STALE;
    const A = REMINDER_ACTION;
    switch (action) {
      case A.start:
      case A.started:
        return startBlock(w, id, tap);
      case A.startPlanning:
        // The app comes to the front for it, and opens planning on this block's week.
        await startBlock(w, id, tap);
        return { planning: planningWeekOf(block.task_id) ?? 'stretch' };
      case A.notDone:
        return answerBlock(w, id, { result: 'not' }, tap);
      case A.taskFinished: {
        const title = (await blockRow(w.sql, id))?.title ?? 'Time block';
        const kind = reminder_id.split(' ')[1];
        const asked = kind === 'block_start' || kind === 'check_in';
        const all = { logged_min: workMinutes(block) };
        const marked = async (done: PlanChange): Promise<Finished> => ({ finished: `Marked ${title} done.`, subject: { type: 'time_block', id }, done: await recorded(w.sql, done) });
        // From its start or Have you started?, while its time runs: the block ends now, as Mark done now on Today's card
        // ends it, and never before its start, which would take it off the calendar. A practice marked done from its
        // start was done before, so it logs all its time rather than none.
        if (asked && instantMs(block.end) > tap.now()) {
          const then: Clock = { now: () => Math.max(tap.now(), instantMs(block.start)), zone: () => tap.zone() };
          return marked(await endNow(w, id, { result: 'done', ...(kind === 'block_start' && block.practice_id ? all : {}) }, then));
        }
        // Pressed once its time has gone, a practice was done in that time.
        if (asked && block.practice_id) return marked(await answerBlock(w, id, { result: 'done', ...all }, tap));
        // At its end only a task's notification offers it. As the missed blocks sheet's Done: the task finishes as of the
        // block's end, and its later missed blocks go with it.
        if (!block.task_id) return STALE;
        const answered = await answerBlocks(w, [{ blockId: id, answer: { result: 'done' } }], tap);
        const later = answered.freed.length;
        const finished: Finished = {
          finished: `Marked ${title} done.${later ? ` ${later} later ${later === 1 ? 'block' : 'blocks'} came off the calendar.` : ''}`,
          subject: { type: 'task', id: block.task_id },
          done: await recorded(w.sql, answered),
        };
        return finished;
      }
      case A.skip:
        // Before it's over, Skip takes it off the calendar into Unscheduled; a practice's Skip at its end logs nothing.
        if (instantMs(block.end) > tap.now()) return unscheduleBlock(w, id, weekStart(localDate(block.start, tap.zone())), tap);
        return answerBlock(w, id, block.practice_id ? { result: 'not', logged_min: 0 } : { result: 'not' }, tap);
      case A.logAll:
        // Only a practice's notification offers it, and on a block holding a task it would finish the task.
        if (!block.practice_id) return STALE;
        return answerBlock(w, id, { result: 'done', logged_min: workMinutes(block) }, tap);
      case A.resume:
        return resumeBlock(w, id, tap);
      case A.stillGoing:
        // Shown before a pause that ran to the end, it resumes, keeping the time left, as the end question does now.
        return block.paused_at ? resumeBlock(w, id, tap) : extendBlock(w, id, STILL_GOING_MIN);
      case A.nextBlock: {
        // The block it offered to trade with can have gone since: the day as it is shows instead.
        const next = blockToTrade(await blocksInRange(w.sql, dayRange(today(tap), tap.zone())), id, tap);
        return next ? swapBlocks(w, id, next.id) : STALE;
      }
    }
    return undefined;
  });
  const respond = async (response: ReminderResponse) => {
    // notify.action (docs/performance.md): from the answer reaching the app to its commit, the sync wait included.
    const heard = performance.now();
    if (response.action_id === REMINDER_ACTION.snooze) return snoozeBlock(response.block_id, snoozeUntil(clock));
    // The weekly reminder is about a week's planning task rather than a block: it opens Today on its times.
    const week = planningWeekOf(response.block_id);
    if (week) {
      nav.go('today');
      requestPlanningTimes(week);
      return;
    }
    // Done from a notification delivered before it was taken off opens the app to ask, rather than finishing the task.
    if (response.action_id === null || response.action_id === REMINDER_ACTION.partly || response.action_id === REMINDER_ACTION.done) {
      nav.go('today');
      if (response.action_id === REMINDER_ACTION.partly) requestPrompt(response.block_id);
      if (isHeadsUp(response.reminder_id)) requestShowBlock(response.block_id);
      return;
    }
    const at = clock.now();
    const tap: Clock = { now: () => at, zone: clock.zone };
    // What other devices changed, if it comes quickly.
    await Promise.race([sync?.syncNow(), new Promise((resolve) => setTimeout(resolve, SYNC_WAIT_MS))]);
    // Rather than act on a block that's no longer what the notification said, show the day as it is.
    const result = await answer.run(response, tap);
    if (result !== STALE) perf.measure('notify.action', heard);
    if (result === STALE) nav.go('today');
    else if (result && 'planning' in result) {
      if (result.planning === 'stretch') nav.openFlow('plan');
      else nav.openFlow('planning', { week: result.planning });
    } else if (result && 'finished' in result) {
      // Made out of sight, as a widget's change is, so it stays until the next tap rather than going while unread.
      toast.show(result.finished, { stay: true, step: { name: 'Mark done', subject: result.subject, ...result.done } });
    }
  };
  const latest = useRef(respond);
  latest.current = respond;
  useEffect(() => platform.notifications.onResponse((response) => void latest.current(response)), [platform]);
}
