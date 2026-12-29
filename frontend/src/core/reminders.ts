// Which notifications to schedule. The platform fires them; a sync or opening the app replaces the whole list, so
// answering on another device clears the prompt here at this device's next sync.

import { isPaused, nextBlock, pauseWords, spentLine, timeLeftMs } from './blocks';
import { formatMinutes, formatTime, instantMs, localDate, toInstant } from './dates';
import type { UtcRange } from './dates';
import type { Clock } from './clock';
import type { BlockRow } from './queries';
import { isAway } from './queue';
import type { AwayPeriod, Instant, Minutes, Reminder, ReminderAction, ReminderKind, ReminderSettings } from './types';

export const SNOOZE_MIN = 10;
/** What Still going adds, from a notification or the end-of-block prompt. */
export const STILL_GOING_MIN = 30;
/** How long a pause runs before one reminder that the block is still paused. */
export const PAUSE_REMINDER_MIN = 30;
const MINUTE_MS = 60_000;
const DAY_MS = 1440 * MINUTE_MS;
/** Comfortably more than the iPhone's 64 reminders' worth, and the list is rebuilt at every open and sync. */
const HORIZON_DAYS = 28;

export const REMINDER_ACTION = {
  start: 'start',
  nextBlock: 'next_block',
  started: 'started',
  snooze: 'snooze',
  skip: 'skip',
  /** The end notification's answer until it read as dismissing it on the Mac. One delivered then opens the app to ask. */
  done: 'done',
  taskFinished: 'task_finished',
  partly: 'partly',
  notDone: 'not_done',
  stillGoing: 'still_going',
  resume: 'resume',
  logAll: 'log_all',
  /** A planning block's Start, which opens planning where it was left. */
  startPlanning: 'start_planning',
  /** The weekly reminder's one action, which opens the app on next week's times. */
  choosePlanningTime: 'choose_planning_time',
} as const;

/** The words Apple's title case leaves small, except first and last: articles, 'and', 'or', 'but' and short prepositions. */
const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'in', 'to', 'at', 'for', 'of', 'on']);

/** An action's words in Apple's title case, as the buttons of an iPhone's or a Mac's notifications are written. */
export const appleTitle = (words: string): string =>
  words
    .split(' ')
    .map((word, i, all) => (i > 0 && i < all.length - 1 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');

const A = REMINDER_ACTION;
/** What each action says, as the app says it in its own buttons, in the one list every notification draws from. */
const says = (id: string, words: string, opens_app?: true): ReminderAction => ({ id, title: appleTitle(words), ...(opens_app ? { opens_app } : {}) });
const START = says(A.start, 'Start');
const NEXT_BLOCK = says(A.nextBlock, 'Do next block instead');
const RESUME = says(A.resume, 'Resume');
const START_ACTIONS: ReminderAction[] = [START, NEXT_BLOCK];
const CHECK_IN_ACTIONS: ReminderAction[] = [says(A.started, 'Yes, started'), says(A.snooze, `Ask again in ${SNOOZE_MIN} min`), NEXT_BLOCK, says(A.skip, 'Skip', true)];
// Mark done is never first. On the Mac the first action shows as a button beside Close, where a bare Done there read as
// dismissing the notification and finished tasks unasked; the rest sit in that button's menu. A paused block's Resume
// takes Still going's place, first.
const END_ACTIONS: ReminderAction[] = [
  says(A.stillGoing, `Still going, add ${formatMinutes(STILL_GOING_MIN)}`),
  says(A.taskFinished, 'Mark done'),
  says(A.partly, 'Partly', true),
  says(A.notDone, 'Not done'),
];
// A practice's answers, as the app asks them. Some asks how much, so it opens the app, as Partly does.
const PRACTICE_ACTIONS: ReminderAction[] = [says(A.logAll, 'Did it'), says(A.partly, 'Some', true), says(A.skip, 'Skipped')];
/** The weekly planning reminder's one action (planning.ts). */
export const CHOOSE_PLANNING_TIME = says(A.choosePlanningTime, 'Choose a time', true);

// Planning asks nothing during or after its block: the app can see whether the plan was finished.
const PLANNING_ACTIONS: ReminderAction[] = [says(A.startPlanning, 'Start', true), NEXT_BLOCK];
const isPlanning = (b: BlockRow) => b.task_kind === 'planning';

/** The block Do next block instead trades with, as of `clock`: the first still to start later that day. */
export function blockToTrade(blocks: readonly BlockRow[], blockId: string, clock: Clock): BlockRow | undefined {
  const date = localDate(clock.now(), clock.zone());
  return nextBlock(blocks.filter((b) => b.id !== blockId && localDate(b.start, clock.zone()) === date), clock);
}

/** Whether there's a block to trade with when a notification shows at `at`, so it offers the trade only then. */
type CanTrade = (at: Instant) => boolean;
const offering = (actions: ReminderAction[], trade: boolean) => (trade ? actions : actions.filter((x) => x.id !== A.nextBlock));

const beforeStartId = (blockId: string) => `reminder:${blockId}:before_start`;
const beforeEndId = (blockId: string) => `reminder:${blockId}:before_end`;
const startId = (blockId: string) => `reminder:${blockId}:start`;
const checkInId = (blockId: string) => `reminder:${blockId}:check_in`;
const endId = (blockId: string) => `reminder:${blockId}:end`;
const pausedId = (blockId: string) => `reminder:${blockId}:still_paused`;

/** The blocks to pass to remindersToSchedule, through blocksInRange. Starts in the past to catch a running block. */
export function reminderRange(clock: Clock): UtcRange {
  const now = clock.now();
  return { from_utc: toInstant(now - DAY_MS), to_utc: toInstant(now + HORIZON_DAYS * DAY_MS) };
}

/** When "Ask again" should ask, for the snoozed argument of remindersToSchedule. */
export function snoozeUntil(clock: Clock): Instant {
  return toInstant(clock.now() + SNOOZE_MIN * MINUTE_MS);
}

/** When "Have you started?" asks. Every block keeps its check-in, so one shorter than the delay asks halfway through. */
function checkInAt(block: BlockRow, settings: ReminderSettings, snoozedTo: Instant | undefined): Instant {
  const start = instantMs(block.start);
  return snoozedTo ?? toInstant(Math.min(start + settings.check_in_delay_min * MINUTE_MS, (start + instantMs(block.end)) / 2));
}

/** The block to ask "Have you started?" about in the app right now, on the notification's timing. */
export function checkInDue(
  blocks: readonly BlockRow[],
  settings: ReminderSettings,
  away: readonly AwayPeriod[],
  clock: Clock,
  snoozed: Readonly<Record<string, Instant>> = {},
): BlockRow | undefined {
  const now = clock.now();
  if (!settings.check_in) return undefined;
  return blocks.find(
    (b) =>
      !b.started_at &&
      !isPlanning(b) &&
      !b.result &&
      !b.ended_at &&
      now < instantMs(b.end) &&
      now >= instantMs(checkInAt(b, settings, snoozed[b.id])) &&
      !isAway(localDate(b.start, clock.zone()), away),
  );
}

function remindersFor(
  block: BlockRow,
  settings: ReminderSettings,
  snoozedTo: Instant | undefined,
  zone: string,
  inbox: number,
  canTrade: CanTrade,
): Reminder[] {
  // The title is always the event, and the body starts with the block's name, then says what's asked.
  const name = block.title ?? 'Time block';
  const end = instantMs(block.end);
  const starts = `${name}, ${formatTime(block.start, zone)} to ${formatTime(end, zone)}`;
  const out: Reminder[] = [];
  if (isPlanning(block)) {
    if (block.started_at || !settings.block_start) return [];
    const body = inbox ? `${starts}. ${inbox} to sort in Inbox.` : starts;
    const actions = offering(PLANNING_ACTIONS, canTrade(block.start));
    return [{ id: startId(block.id), kind: 'block_start', block_id: block.id, at: block.start, title: 'Starting', body, actions }];
  }

  if (!block.started_at) {
    if (settings.block_start) {
      const actions = offering(START_ACTIONS, canTrade(block.start));
      out.push({ id: startId(block.id), kind: 'block_start', block_id: block.id, at: block.start, title: 'Starting', body: starts, actions });
    }
    if (settings.check_in) {
      const at = checkInAt(block, settings, snoozedTo);
      if (instantMs(at) < end) {
        const actions = offering(CHECK_IN_ACTIONS, canTrade(at));
        out.push({ id: checkInId(block.id), kind: 'check_in', block_id: block.id, at, title: 'Have you started?', body: name, actions });
      }
    }
  }
  // A check-in on a pause: once, partway through it, unless the block's end, which asks anyway, comes first.
  if (settings.check_in && isPaused(block)) {
    const at = instantMs(block.paused_at!) + PAUSE_REMINDER_MIN * MINUTE_MS;
    if (at < end) {
      out.push({
        id: pausedId(block.id),
        kind: 'still_paused',
        block_id: block.id,
        at: toInstant(at),
        title: `Paused ${pauseWords(PAUSE_REMINDER_MIN)}`,
        body: `${name}. Ends at ${formatTime(end, zone)}.`,
        actions: [RESUME],
      });
    }
  }
  if (settings.block_end) {
    const practice = !!block.practice_id;
    // As it will stand when it fires. Pausing reschedules it, and a pause running to the end offers Resume.
    const spent = spentLine(block, zone, end);
    const resume = says(A.resume, `Resume, ${formatMinutes(Math.round(timeLeftMs(block, end) / MINUTE_MS))} left`);
    out.push({
      id: endId(block.id),
      kind: 'block_end',
      block_id: block.id,
      at: block.end,
      title: 'Block ended',
      body: [`${name}.`, spent, practice ? 'Did you do it?' : 'Done?'].filter(Boolean).join(' '),
      actions: practice
        ? PRACTICE_ACTIONS
        : isPaused(block)
          ? [resume, ...END_ACTIONS.slice(1)]
          : END_ACTIONS,
    });
  }
  return out;
}

/**
 * A heads-up `lead` minutes before each block starts, and before a block under way ends, with no buttons. The end's is
 * skipped where it would come in the block's first half, and for planning, which asks nothing at the end. When a block
 * ends in the minute the next starts, the end's heads-up names the next and that block gets none of its own.
 */
function headsUpsFor(blocks: readonly BlockRow[], lead: Minutes, zone: string): Reminder[] {
  const leadMs = lead * MINUTE_MS;
  const before = (b: BlockRow, id: string, kind: ReminderKind, until: Instant, words: string): Reminder => ({
    id,
    kind,
    block_id: b.id,
    at: toInstant(instantMs(until) - leadMs),
    until,
    title: `${words} ${formatTime(until, zone)}`,
    body: b.title ?? 'Time block',
    actions: [],
  });
  const starts = blocks.filter((b) => !b.started_at).map((b) => before(b, beforeStartId(b.id), 'before_start', b.start, 'Starts at'));
  const ends = blocks
    .filter((b) => b.started_at && !isPaused(b) && !isPlanning(b) && instantMs(b.end) - instantMs(b.start) > 2 * leadMs)
    .map((b) => before(b, beforeEndId(b.id), 'before_end', b.end, 'Ends at'));
  const minute = (r: Reminder) => Math.floor(instantMs(r.at) / MINUTE_MS);
  const merged = new Set<Reminder>();
  for (const end of ends) {
    const next = starts.find((s) => !merged.has(s) && minute(s) === minute(end));
    if (!next) continue;
    merged.add(next);
    end.body += `. Next: ${next.body}`;
  }
  return [...ends, ...starts.filter((s) => !merged.has(s))];
}

/**
 * The full list for Notifications.replaceAll, soonest first, which the iPhone cuts to the 64 it keeps. A block that's
 * answered or ended gets nothing, and a started one only its end, so a reschedule always agrees with cancelling straight
 * away. snoozed maps a block id to when "Ask again" should ask. Keep it on this device, and drop it when you like: at
 * worst one snoozed question isn't asked again. inbox is the Inbox count a planning block's start mentions. A start or
 * check-in offers Do next block instead only when, as it shows, a block in `blocks` is still to start later that day.
 * headsUp is this device's lead time for a heads-up before blocks start and end, or null for none.
 */
export function remindersToSchedule(
  blocks: readonly BlockRow[],
  settings: ReminderSettings,
  away: readonly AwayPeriod[],
  clock: Clock,
  snoozed: Readonly<Record<string, Instant>> = {},
  inbox = 0,
  headsUp: Minutes | null = null,
): Reminder[] {
  const now = clock.now();
  const zone = clock.zone();
  const canTrade = (b: BlockRow) => (at: Instant) => !!blockToTrade(blocks, b.id, { now: () => instantMs(at), zone: () => zone });
  const open = blocks.filter((b) => !b.result && !b.ended_at && !isAway(localDate(b.start, zone), away));
  return [...(headsUp ? headsUpsFor(open, headsUp, zone) : []), ...open.flatMap((b) => remindersFor(b, settings, snoozed[b.id], zone, inbox, canTrade(b)))]
    .filter((r) => instantMs(r.at) > now)
    .sort((a, b) => instantMs(a.at) - instantMs(b.at));
}

/**
 * Work blocks that ended with no answer, oldest first. A practice just passes, away dates were muted, and planning
 * comes back as its row instead.
 */
export function missedBlocks(blocks: readonly BlockRow[], away: readonly AwayPeriod[], clock: Clock): BlockRow[] {
  const now = clock.now();
  const zone = clock.zone();
  return blocks
    .filter((b) => b.task_id && !isPlanning(b) && !b.result && instantMs(b.ended_at ?? b.end) <= now && !isAway(localDate(b.start, zone), away))
    .sort((a, b) => instantMs(a.start) - instantMs(b.start));
}

/** Missed work older than this was time away, which the card to plan's Start planning marks Missed. */
const MISSED_WINDOW_MS = 7 * DAY_MS;

/** The missed blocks the check-in asks about: those of the last 7 days, oldest first. */
export function recentMissed(blocks: readonly BlockRow[], away: readonly AwayPeriod[], clock: Clock): BlockRow[] {
  const since = clock.now() - MISSED_WINDOW_MS;
  return missedBlocks(blocks.filter((b) => instantMs(b.end) > since), away, clock);
}

/** Practice blocks that ended today with no answer, oldest first. A missed practice from an earlier day just passes. */
export function practicesToLog(blocks: readonly BlockRow[], away: readonly AwayPeriod[], clock: Clock): BlockRow[] {
  const now = clock.now();
  const zone = clock.zone();
  const date = localDate(now, zone);
  return blocks
    .filter((b) => b.practice_id && !b.result && !b.ended_at && instantMs(b.end) <= now && localDate(b.start, zone) === date && !isAway(date, away))
    .sort((a, b) => instantMs(a.start) - instantMs(b.start));
}
