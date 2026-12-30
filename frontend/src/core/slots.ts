// Where work can go in a week: open time, suggested times, placing tasks and practices, and drag rules.
// Everything works on local dates and minutes after midnight, so evenings stay put across daylight saving.
// slotContext turns records into that form, and slotInstants turns a chosen time back into instants.

import { isClock, parseClock } from './clock';
import type { Clock } from './clock';
import { closedDays } from './closedDays';
import { addDays, formatTimeOfDay, instantMs, isTime, isWeekday, localDate, localMinutes, localToInstant, localToMs, today, weekday, weekDates, weekRange } from './dates';
import type { Sql } from './db';
import { blocksInRange } from './queries';
import type { BlockRow } from './queries';
import { busyEvents } from './queue';
import { CALENDAR_ID, getRecord, getSettings, listRecords, same, sessionDay, weekPlanId } from './records';
import type {
  AvailabilityBlock,
  AvoidedSlot,
  BlockResult,
  CalendarSource,
  CalendarState,
  Fields,
  Instant,
  LocalDate,
  Minutes,
  PastPlan,
  Practice,
  TaskKind,
  TimeOfDay,
  Weekday,
} from './types';

/** Whose hours apply. Practices use project hours. */
export type WorkKind = 'project' | 'one_off';

export interface Slot {
  date: LocalDate;
  start: TimeOfDay;
  /** Up to 1440, the end of the day. */
  end: TimeOfDay;
}

/** An event or block, cut at midnight. */
export interface Span extends Slot {
  id?: string;
  title?: string | null;
  kind?: TaskKind | 'practice' | null;
  practice_id?: string | null;
  /** A practice session's day: the one in its id, else the day it starts. Moving it keeps the day it's for. */
  for?: LocalDate | null;
  /** A practice session answered Skipped, which a count no longer counts. */
  skipped?: boolean;
}

export interface SlotContext {
  /** The Monday of the week being placed. */
  week: LocalDate;
  availability: AvailabilityBlock[];
  /** Events on blocking calendars. */
  busy: Span[];
  /** Blocks already on the week. When moving a block, leave it out to offer times around it. */
  placed: Span[];
  avoided: AvoidedSlot[];
  /** Now: nothing earlier is offered. */
  earliest: { date: LocalDate; minutes: TimeOfDay };
  /** The zone the week is in, which tells a practice's time from one the clocks skip. */
  zone?: string;
  /** The week's away dates, where a practice's set days need nothing. */
  away?: readonly LocalDate[];
  /** Days Shift days keeps free for the rest of the week: nothing is offered there, practice sessions included. */
  keptFree?: readonly LocalDate[];
}

export interface Work {
  kind: WorkKind;
  due?: LocalDate | null;
  /** The task's own deadline: no time after it is offered while there's one up to it. */
  by?: LocalDate | null;
  /** The first date it can be done. */
  opens?: LocalDate | null;
}

export interface Offer extends Slot {
  /** Minutes already placed that day. */
  load: Minutes;
  tight: boolean;
  late: boolean;
  note: string;
}

/** Every drag, and the suggested times, move in steps of this many minutes. It's also the shortest block. Sliders move
 * in finer steps, SLIDER_STEP. */
export const GRID = 15;
const SNAP = 20;
const LONGEST_BLOCK = 120;
const WEEKDAY_FIRST = 17 * 60;
const WEEKEND_FIRST = 9 * 60;
const MORNING = 7 * 60;
/** The hours the week's timelines draw, on desktop and phone, and so where a drag can go. */
export const DRAWN_DAY = { from: 6 * 60, to: 23 * 60 };
/** A day counts as tight with less than this share of its open time free. */
export const TIGHT_SHARE = 0.15;

const onDay = (b: AvailabilityBlock, day: number) => closedDays(b).includes(day as Weekday);

function blockedBy(b: AvailabilityBlock, day: Weekday, minute: TimeOfDay, kind: WorkKind): boolean {
  if (!(kind === 'one_off' ? b.one_offs : b.projects)) return false;
  if (b.from < b.to) return onDay(b, day) && minute >= b.from && minute < b.to;
  if (b.from === b.to) return false;
  return (onDay(b, day) && minute >= b.from) || (onDay(b, (day + 6) % 7) && minute < b.to);
}

/** isOpen for one date's minutes, with its weekday worked out once: a day's open time tests each of its 1,440 minutes. */
function openOn(availability: AvailabilityBlock[], date: LocalDate, kind: WorkKind): (minute: TimeOfDay) => boolean {
  const day = weekday(date);
  return (minute) => !availability.some((b) => blockedBy(b, day, minute, kind));
}

export function isOpen(availability: AvailabilityBlock[], date: LocalDate, minute: TimeOfDay, kind: WorkKind): boolean {
  return openOn(availability, date, kind)(minute);
}

function overlaps(list: Slot[], date: LocalDate, start: TimeOfDay, end: TimeOfDay): boolean {
  return list.some((x) => x.date === date && x.start < end && start < x.end);
}

/** Before ctx.earliest: time that has gone by. */
export function isPast(date: LocalDate, start: TimeOfDay, ctx: SlotContext): boolean {
  return date < ctx.earliest.date || (date === ctx.earliest.date && start < ctx.earliest.minutes);
}

export function isTaken(date: LocalDate, start: TimeOfDay, end: TimeOfDay, ctx: SlotContext): boolean {
  return overlaps(ctx.busy, date, start, end) || overlaps(ctx.placed, date, start, end);
}

function minutesWhere(test: (minute: TimeOfDay) => boolean): Minutes {
  let total = 0;
  for (let m = 0; m < 1440; m++) if (test(m)) total++;
  return total;
}

/** Open time from the unavailable list alone. */
export function dayBase(date: LocalDate, kind: WorkKind, availability: AvailabilityBlock[]): Minutes {
  return minutesWhere(openOn(availability, date, kind));
}

/** Each context's day totals. A context is never changed once made: one with another block placed is a copy. */
const totals = new WeakMap<SlotContext, Map<string, Minutes>>();

/** A day's total, added up once for a context, as every card waiting on Week asks for each day's again (offers). */
function dayTotal(name: string, date: LocalDate, kind: WorkKind, ctx: SlotContext, test: (minute: TimeOfDay) => boolean): Minutes {
  const known = totals.get(ctx) ?? new Map<string, Minutes>();
  totals.set(ctx, known);
  const key = `${name} ${date} ${kind}`;
  const total = known.get(key) ?? minutesWhere(test);
  known.set(key, total);
  return total;
}

/** dayBase from ctx.earliest on, so a day gone by has none. */
export function dayBaseAhead(date: LocalDate, kind: WorkKind, ctx: SlotContext): Minutes {
  const open = openOn(ctx.availability, date, kind);
  return dayTotal('base', date, kind, ctx, (m) => !isPast(date, m, ctx) && open(m));
}

/** Open time left after calendar events, from ctx.earliest on: time that has passed can't take work. */
export function dayAvail(date: LocalDate, kind: WorkKind, ctx: SlotContext): Minutes {
  const open = openOn(ctx.availability, date, kind);
  return minutesWhere((m) => !isPast(date, m, ctx) && open(m) && !overlaps(ctx.busy, date, m, m + 1));
}

/** The part of each span still to come, from ctx.earliest on. */
export function spansAhead(spans: readonly Span[], ctx: SlotContext): Span[] {
  const { date, minutes } = ctx.earliest;
  return spans.flatMap((s) => (s.date < date ? [] : s.date > date ? [s] : s.end > minutes ? [{ ...s, start: Math.max(s.start, minutes) }] : []));
}

/** Open time left after calendar events and placed blocks, from ctx.earliest on. A day counts as tight against dayBaseAhead. */
export function dayFree(date: LocalDate, kind: WorkKind, ctx: SlotContext): Minutes {
  const open = openOn(ctx.availability, date, kind);
  return dayTotal('free', date, kind, ctx, (m) => !isPast(date, m, ctx) && open(m) && !isTaken(date, m, m + 1, ctx));
}

/** Whether new work can go here without a note: open hours, nothing in the way, not past. */
export function fits(date: LocalDate, start: TimeOfDay, minutes: Minutes, kind: WorkKind, ctx: SlotContext): boolean {
  const end = start + minutes;
  if (end > 1440 || isPast(date, start, ctx) || isTaken(date, start, end, ctx)) return false;
  const open = openOn(ctx.availability, date, kind);
  for (let m = start; m < end; m++) if (!open(m)) return false;
  return true;
}

function isOverdue(work: Work, ctx: SlotContext): boolean {
  return !!work.due && work.due < (ctx.earliest.date > ctx.week ? ctx.earliest.date : ctx.week);
}

const isLate = (date: LocalDate, work: Work, ctx: SlotContext) => !!work.due && date > work.due && !isOverdue(work, ctx);

function offerNote(o: Omit<Offer, 'note'>, index: number, work: Work, ctx: SlotContext, inWeek: boolean): string {
  if (o.late) return 'After due date';
  if (o.tight) return 'Tight day';
  if (index > 0) return '';
  if (!inWeek) return 'Lightest day';
  return isOverdue(work, ctx) ? 'Earliest open' : "Before it's due";
}

/** The best open start on one day: from the evening on weekdays and 9am at weekends, around the clock. */
export function dayOffer(date: LocalDate, minutes: Minutes, work: Work, ctx: SlotContext): TimeOfDay | null {
  if (ctx.keptFree?.includes(date)) return null;
  const day = weekday(date);
  const first = isOverdue(work, ctx) ? 0 : day < 5 ? WEEKDAY_FIRST : WEEKEND_FIRST;
  for (let i = 0; i < 1440; i += GRID) {
    const start = (first + i) % 1440;
    if (ctx.avoided.some((a) => a.day === day && start >= a.from && start < a.to)) continue;
    if (fits(date, start, minutes, work.kind, ctx)) return start;
  }
  return null;
}

/**
 * The best open time on each day, best first. Days before a due date come first, and the earliest day leads
 * when a due date is set this week. Otherwise the emptiest day leads. A task's own deadline is the last day offered,
 * unless nothing is free up to it.
 */
export function offers(minutes: Minutes, work: Work, ctx: SlotContext): Offer[] {
  const last = addDays(ctx.week, 6);
  const inWeek = !!work.due && work.due <= last;
  const found: Omit<Offer, 'note'>[] = [];
  for (const date of weekDates(ctx.week)) {
    if (work.opens && date < work.opens && work.opens <= last) continue;
    const start = dayOffer(date, minutes, work, ctx);
    if (start === null) continue;
    found.push({
      date,
      start,
      end: start + minutes,
      load: ctx.placed.filter((p) => p.date === date).reduce((a, p) => a + p.end - p.start, 0),
      tight: dayFree(date, work.kind, ctx) - minutes < dayBaseAhead(date, work.kind, ctx) * TIGHT_SHARE,
      late: isLate(date, work, ctx),
    });
  }
  const upTo = found.filter((o) => !work.by || o.date <= work.by);
  return (upTo.length ? upTo : found)
    .sort(
      (a, b) =>
        Number(a.late) - Number(b.late) ||
        Number(a.tight) - Number(b.tight) ||
        (inWeek ? 0 : a.load - b.load) ||
        a.date.localeCompare(b.date),
    )
    .slice(0, 5)
    .map((o, i) => ({ ...o, note: offerNote(o, i, work, ctx, inWeek) }));
}

/** Block lengths to try, longest first. */
function lengths(minutes: Minutes): Minutes[] {
  const longest = Math.min(minutes, LONGEST_BLOCK);
  return [longest, ...[90, 60, 30].filter((x) => x < longest)];
}

/**
 * The time a task starts at. It never overlaps an event or block: a shorter block first, then any free time
 * in the drawn day, even outside available hours. Null when even that is full.
 */
export function defaultSlot(minutes: Minutes, work: Work, ctx: SlotContext): Slot | null {
  if (minutes <= 0) return null;
  for (const length of lengths(minutes)) {
    const best = offers(length, work, ctx)[0];
    if (best) return { date: best.date, start: best.start, end: best.end };
  }
  const length = Math.min(minutes, 30);
  for (const date of weekDates(ctx.week).filter((d) => !ctx.keptFree?.includes(d))) {
    for (let start = DRAWN_DAY.from; start + length <= DRAWN_DAY.to; start += GRID) {
      if (!isPast(date, start, ctx) && !isTaken(date, start, start + length, ctx)) return { date, start, end: start + length };
    }
  }
  return null;
}

/** Up to four other suggestions at the current block's length. */
export function otherOffers(current: Slot, work: Work, ctx: SlotContext): Offer[] {
  return offers(current.end - current.start, work, ctx)
    .filter((o) => !(o.date === current.date && o.start === current.start))
    .slice(0, 4);
}

/**
 * Where a drag lands: a 15-minute grid, snapping to a suggested time within 20 minutes. Dragging the bottom edge
 * changes the length. Any spot is allowed, and slotNotes says what's wrong with it.
 */
export function dragResult(
  slot: Slot,
  mode: 'move' | 'resize',
  dayDelta: number,
  minuteDelta: Minutes,
  targets: { date: LocalDate; start: TimeOfDay }[],
  range = DRAWN_DAY,
): Slot {
  const { date, start, end } = slot;
  const onGrid = (x: number) => Math.round(x / GRID) * GRID;
  if (dayDelta === 0 && Math.abs(minuteDelta) < GRID / 2) return { date, start, end };
  // A block under way starts before the range, and still can't end in time gone by.
  if (mode === 'resize') return { date, start, end: Math.min(range.to, Math.max(start + GRID, range.from, onGrid(end + minuteDelta))) };
  const day = weekday(date);
  const toDate = addDays(date, Math.max(0, Math.min(6, day + dayDelta)) - day);
  const length = end - start;
  const moved = Math.max(range.from, Math.min(range.to - length, onGrid(start + minuteDelta)));
  const hit = targets.find((t) => t.date === toDate && Math.abs(t.start - moved) <= SNAP);
  const toStart = hit ? hit.start : moved;
  return { date: toDate, start: toStart, end: toStart + length };
}

/** How long a block a hold to create drafts: an hour, which Capture's Time can change. */
export const DRAFT_MIN = 60;

/** A hold's draft, and where it was moved from the quarter hour held: past the time gone by, or back within the day. */
export interface HeldSlot extends Slot {
  moved: 'next' | 'end' | 'short' | null;
}

/**
 * Where a hold to create drafts its hour: from the quarter hour under the finger. None in a quarter hour that has gone
 * by; in the one now falls in, from the next, the earliest a block can be dragged to. Near the end of the day it starts
 * earlier to keep its hour, and in the day's last hour, where that would start it in time gone by, it runs to the end.
 */
export function holdSlot(date: LocalDate, minute: number, earliest: SlotContext['earliest'], to: TimeOfDay = DRAWN_DAY.to): HeldSlot | null {
  const held = Math.floor(minute / GRID) * GRID;
  const today = date === earliest.date;
  if (date < earliest.date || (today && held + GRID <= earliest.minutes)) return null;
  const next = today ? Math.ceil(earliest.minutes / GRID) * GRID : 0;
  let start = Math.max(held, next);
  let moved: HeldSlot['moved'] = start === held ? null : 'next';
  if (start + DRAFT_MIN > to) {
    if (to - DRAFT_MIN < next) {
      if (to - next < GRID) return null;
      return { date, start: next, end: to, moved: 'short' };
    }
    start = to - DRAFT_MIN;
    moved = 'end';
  }
  return { date, start, end: start + DRAFT_MIN, moved };
}

/**
 * Where free time drafts a block, as a row of it in the phone's list offers: from its first quarter hour, or on today
 * the next one from now, for an hour or to the free time's end if that comes first. Never outside it, so never over what
 * comes before or after, even at the end of the day. None with less than a quarter hour of it left.
 */
export function freeSlot(date: LocalDate, from: TimeOfDay, until: TimeOfDay, earliest: SlotContext['earliest']): HeldSlot | null {
  if (date < earliest.date) return null;
  const first = Math.ceil(from / GRID) * GRID;
  const start = Math.max(first, date === earliest.date ? Math.ceil(earliest.minutes / GRID) * GRID : 0);
  const end = Math.min(until, start + DRAFT_MIN);
  return end - start >= GRID ? { date, start, end, moved: null } : null;
}

/**
 * Where a mouse pressed on empty time and dragged draws a new block: over every quarter hour from the one pressed to the
 * one under the pointer, up or down, so at least one, the shortest block. Within the drawn day, and as a hold, none in a
 * quarter hour that has gone by and in the one now falls in, from the next.
 */
export function drawnSlot(date: LocalDate, pressed: number, pointer: number, earliest: SlotContext['earliest'], to: TimeOfDay = DRAWN_DAY.to): Slot | null {
  const first = Math.floor(Math.min(pressed, pointer) / GRID) * GRID;
  const last = Math.floor(Math.max(pressed, pointer) / GRID) * GRID + GRID;
  const today = date === earliest.date;
  if (date < earliest.date || (today && last <= earliest.minutes)) return null;
  const start = Math.max(first, DRAWN_DAY.from, today ? Math.ceil(earliest.minutes / GRID) * GRID : 0);
  const end = Math.min(to, Math.max(last, start + GRID));
  return end - start >= GRID ? { date, start, end } : null;
}

/**
 * Where work dropped at a minute of a day lands: the 15-minute grid within the drawn day, snapping to a suggested time
 * within 20 minutes. Null on a day gone by, or when no time is left in it.
 */
export function dropSlot(date: LocalDate, minute: number, length: Minutes, ctx: SlotContext, targets: readonly { date: LocalDate; start: TimeOfDay }[] = []): Slot | null {
  if (date < ctx.earliest.date) return null;
  const floor = Math.max(DRAWN_DAY.from, date === ctx.earliest.date ? Math.ceil(ctx.earliest.minutes / GRID) * GRID : 0);
  if (floor + length > DRAWN_DAY.to) return null;
  const at = Math.max(floor, Math.min(DRAWN_DAY.to - length, Math.round(minute / GRID) * GRID));
  const hit = targets.find((t) => t.date === date && t.start >= floor && Math.abs(t.start - at) <= SNAP);
  const start = hit ? hit.start : at;
  return { date, start, end: start + length };
}

/** The first quarter hour from `from` that day where the work fits and ends by `to`, as Move to's Next free time finds it. */
export function firstFit(date: LocalDate, from: TimeOfDay, minutes: Minutes, kind: WorkKind, ctx: SlotContext, to: TimeOfDay = DRAWN_DAY.to): TimeOfDay | null {
  for (let at = from; at + minutes <= to; at += GRID) if (fits(date, at, minutes, kind, ctx)) return at;
  return null;
}

/** The nearest time to `want` on that day where the work fits, or null. */
export function closestFit(date: LocalDate, want: TimeOfDay, minutes: Minutes, kind: WorkKind, ctx: SlotContext): TimeOfDay | null {
  let best: TimeOfDay | null = null;
  for (let start = 0; start + minutes <= 1440; start += GRID) {
    if (fits(date, start, minutes, kind, ctx) && (best === null || Math.abs(start - want) < Math.abs(best - want))) best = start;
  }
  return best;
}

/** What to say about a spot. Nothing here stops the user putting work there. */
export function slotNotes(span: Span, work: Work, ctx: SlotContext): string[] {
  const { date, start, end } = span;
  const notes: string[] = [];
  for (let m = start; m < end; m++) {
    if (!isOpen(ctx.availability, date, m, work.kind)) {
      notes.push("That's outside your available hours.");
      break;
    }
  }
  if (overlaps(ctx.busy, date, start, end)) notes.push('That overlaps busy time on your calendar.');
  for (const other of ctx.placed) {
    if (other.id !== span.id && overlaps([other], date, start, end)) notes.push(`That overlaps ${other.title}.`);
  }
  if (isLate(date, work, ctx)) notes.push("That's after it's due.");
  if (work.opens && date < work.opens) notes.push("That's before its date.");
  return notes;
}

interface PlaceRef {
  id: string;
  title: string;
  kind: WorkKind;
}

export interface PlaceItem extends Work {
  id: string;
  title: string;
  minutes: Minutes;
}

/** Place the rest at suggested times, in the order given. What doesn't fit is handed back, and stays to place. */
export function placeRest(
  items: PlaceItem[],
  ctx: SlotContext,
): { placed: (Slot & PlaceRef)[]; left: { id: string; minutes: Minutes }[] } {
  const placed: (Slot & PlaceRef)[] = [];
  const left: { id: string; minutes: Minutes }[] = [];
  for (const item of items) {
    let remaining = item.minutes;
    while (remaining > 0) {
      const within = { ...ctx, placed: [...ctx.placed, ...placed] };
      const best = lengths(remaining).map((length) => offers(length, item, within)[0]).find(Boolean);
      if (!best) {
        left.push({ id: item.id, minutes: remaining });
        break;
      }
      placed.push({ id: item.id, title: item.title, kind: item.kind, date: best.date, start: best.start, end: best.end });
      remaining -= best.end - best.start;
    }
  }
  return { placed, left };
}

export interface PracticeSession extends Slot {
  practice_id: string;
  /** Why it isn't at the day's time, such as '9:30am is taken, so 10am'. */
  note?: string;
}

const EVERY_DAY: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
/** A weekly target with no count of sessions works out to sessions of up to this long. */
const LONGEST_SESSION = 60;

/** How week_plan.skipped_sessions names one session. */
export const skippedSessionKey = (practiceId: string, date: LocalDate) => `${practiceId}:${date}`;

/** The days a practice is on, or for a weekly one the days its sessions go on first. They arrive through sync. */
export const practiceDays = (p: Practice): Weekday[] => (Array.isArray(p.days) ? [...new Set(p.days.filter(isWeekday))] : EVERY_DAY);

/** A practice's target in minutes, or 0 for one that isn't a number of at least a minute. It arrives through sync. */
const target = (p: Practice): Minutes => (Number.isFinite(p.target_min) && p.target_min >= 1 ? p.target_min : 0);

/** The usual time: the first of the preferred times that's a time of day, or null for any time. */
export const usualTime = (p: Practice): TimeOfDay | null => (Array.isArray(p.preferred_times) ? (p.preferred_times.find(isTime) ?? null) : null);

/** The times to try after the usual one, as times of day. */
export const backupTimes = (p: Practice): TimeOfDay[] => (Array.isArray(p.preferred_times) ? p.preferred_times.slice(1).filter(isTime) : []);

/** A weekly practice's stored count of sessions, or null for none, or one that isn't a whole number from 1 to 7. */
export function storedSessions(p: Practice): number | null {
  const n = p.sessions;
  return p.per === 'week' && Number.isInteger(n) && n! >= 1 && n! <= 7 ? n! : null;
}

/** The days' own times, or null unless they're seven entries of null or a time of day. They arrive through sync. */
export function storedDayTimes(p: Practice): (TimeOfDay | null)[] | null {
  const t = p.day_times;
  return Array.isArray(t) && t.length === 7 && t.every((x) => x === null || isTime(x)) ? t : null;
}

/** Sessions a week: one on each of a daily practice's days, or a weekly one's count, else hour-long sessions, one a day at most. */
export function weeklySessions(p: Practice): number {
  if (p.per === 'day') return practiceDays(p).length;
  return storedSessions(p) ?? Math.min(7, Math.max(1, Math.ceil(target(p) / LONGEST_SESSION)));
}

/** A session's length: a daily target, or a weekly one shared equally among its sessions, to the nearest 5 minutes. */
export function sessionLength(p: Practice): Minutes {
  return p.per === 'day' ? target(p) : Math.max(5, Math.round(target(p) / weeklySessions(p) / 5) * 5);
}

/** The time a practice aims for on a weekday: that day's own, on one of its days, else the usual time; null for any time. */
export function practiceTime(p: Practice, day: Weekday): TimeOfDay | null {
  const own = practiceDays(p).includes(day) ? storedDayTimes(p)?.[day] : null;
  return own ?? usualTime(p);
}

/** A time the clocks skip that night becomes the first that exists, 3am for 2:30am. */
export function existingTime(date: LocalDate, minute: TimeOfDay, zone: string | undefined): TimeOfDay {
  if (!zone || !isTime(minute)) return minute;
  for (let m = minute; m < 1440; m++) if (localMinutes(localToMs(date, m, zone), zone) === m) return m;
  return minute;
}

/**
 * Where a practice's session goes on a day: its time for that day if open, then its other preferred times, then the
 * nearest open time in 15-minute steps, earlier or later, with a note saying why. With no time, the first open time from
 * the morning. Null when the day has no room.
 */
function sessionStart(p: Practice, date: LocalDate, length: Minutes, ctx: SlotContext): { start: TimeOfDay; note?: string } | null {
  const works = (start: TimeOfDay) => start >= 0 && fits(date, start, length, 'project', ctx);
  const aim = practiceTime(p, weekday(date));
  if (aim === null) {
    for (let m = MORNING; m < 1440; m += GRID) if (works(m)) return { start: m };
    return null;
  }
  const want = existingTime(date, aim, ctx.zone);
  let start = [want, ...backupTimes(p)].find(works);
  for (let step = GRID; start === undefined && step < 1440; step += GRID) start = [want + step, want - step].find(works);
  if (start === undefined) return null;
  if (start === want) return { start };
  const by = takenBy(date, want, want + length, ctx);
  return { start, note: `${formatTimeOfDay(want)} ${whyNot(date, want, length, ctx)}${by ? ` by ${by}` : ''}, so ${formatTimeOfDay(start)}` };
}

/** Why a session can't start at `want` on a day: it 'has passed', 'is outside your available hours' or 'is taken'. */
export function whyNot(date: LocalDate, want: TimeOfDay, length: Minutes, ctx: SlotContext): 'has passed' | 'is outside your available hours' | 'is taken' {
  if (isPast(date, want, ctx)) return 'has passed';
  // Past the day's end, an hour that closes the next minute also closes the last one, so the day's minutes are enough.
  for (let m = want; m < Math.min(want + length, 1440); m++) if (!isOpen(ctx.availability, date, m, 'project')) return 'is outside your available hours';
  return 'is taken';
}

/** What takes a time on a day, the first event or block there, by its title. */
export function takenBy(date: LocalDate, start: TimeOfDay, end: TimeOfDay, ctx: SlotContext): string | undefined {
  return [...ctx.busy, ...ctx.placed].find((x) => x.date === date && x.start < end && start < x.end)?.title ?? undefined;
}

/** What a practice's days or count ask for, whether it's paused or not. */
export const practicePlan = (p: Practice): Omit<PastPlan, 'until'> =>
  p.per === 'day' ? { days: [...practiceDays(p)].sort((a, b) => a - b) } : { sessions: weeklySessions(p) };

const held = (p: Practice): Omit<PastPlan, 'until'> => (p.state === 'paused' ? { paused: true } : practicePlan(p));

/** Whether the same held. Field by field, since a sync can bring an entry's back in another order. */
export const samePlan = (a: Omit<PastPlan, 'until'>, b: Omit<PastPlan, 'until'>) => same(a.days, b.days) && same(a.sessions, b.sessions) && !!a.paused === !!b.paused;

/** The entries a practice's `was` keeps. */
const MAX_WAS = 8;

/**
 * The fields of a change to a practice as it stands, with `was` when they change its days or count, pause it or resume
 * it. Every such write goes through here, so that Undo takes the entry off again. What held for part of a day held on no
 * day, so a second change in a day adds nothing, and one back to what held before the first takes that entry off.
 */
export function withWas(p: Practice, fields: Fields<'practice'>, clock: Clock): Fields<'practice'> {
  const before = held(p);
  const after = held({ ...p, ...fields } as Practice);
  if (samePlan(before, after)) return fields;
  const until = today(clock);
  const was = Array.isArray(p.was) ? p.was : [];
  if (was[0]?.until !== until) return { ...fields, was: [{ until, ...before }, ...was].slice(0, MAX_WAS) };
  return samePlan(was[0], after) ? { ...fields, was: was.slice(1) } : fields;
}

/**
 * A practice's `was`, with the plan that held until a pause under way when an app from before `was` paused it. The
 * state's clock is then later than `was`'s, and gives the day. Without it, all the time before would read as the pause.
 */
export function wasOf(p: Practice, clocks: { state?: string | null; was?: string | null }, zone: string): PastPlan[] {
  const was = Array.isArray(p.was) ? p.was : [];
  if (p.state !== 'paused' || !isClock(clocks.state) || clocks.state <= (clocks.was ?? '')) return was;
  const until = localDate(parseClock(clocks.state).wall, zone);
  return was[0] && was[0].until >= until ? was : [{ until, ...practicePlan(p) }, ...was];
}

export interface PracticeLeft {
  practice: Practice;
  /** Each session's length. */
  length: Minutes;
  /** Sessions still to place. */
  sessions: number;
  minutes: Minutes;
  /** Set days: the days still waiting for their session, one each. */
  dates?: LocalDate[];
  /** A count: sessions the days left this week can no longer hold. */
  missed?: number;
}

/** A practice that wants sessions this week: active, with a target, and not skipped for the week. */
export const isLive = (p: Practice, skipped: readonly string[]) => p.state === 'active' && !p.deleted_at && target(p) > 0 && !skipped.includes(p.id);

/** The days a practice's sessions are on or for. The part of a late session after midnight belongs to the day it started. */
function sessionDays(own: readonly Span[]): Set<LocalDate> {
  return new Set(own.flatMap((s) => (s.start === 0 && s.for && s.for !== s.date ? [s.for] : [s.for ?? s.date, s.date])));
}

/**
 * What a practice still needs this week. Set days: each of its days still to come with no session on or for it, and
 * not skipped. A count: its sessions less those placed this week, answered Skipped aside, on days still to come that
 * have none, one a day; what those days can't hold is missed.
 */
function practiceNeed(p: Practice, ctx: SlotContext, skippedSessions: readonly string[]) {
  const own = ctx.placed.filter((s) => s.practice_id === p.id);
  const taken = sessionDays(own);
  const free = weekDates(ctx.week).filter((d) => d >= ctx.earliest.date && !taken.has(d) && !ctx.keptFree?.includes(d));
  const length = sessionLength(p);
  if (p.per === 'day') {
    // Nothing asks on a day away.
    const dates = free.filter((d) => practiceDays(p).includes(weekday(d)) && !skippedSessions.includes(skippedSessionKey(p.id, d)) && !ctx.away?.includes(d));
    return { length, dates, left: dates.length, missed: 0 };
  }
  const counted = new Set(own.filter((s) => !s.skipped && (s.for ?? s.date) >= ctx.week).map((s) => s.id ?? `${s.date} ${s.start}`));
  const want = Math.max(0, weeklySessions(p) - counted.size);
  const left = Math.min(want, free.length);
  return { length, dates: free, left, missed: want - left };
}

/** What each practice still needs this week. Skipped, paused and ended practices need nothing, nor does a week gone by. */
export function practicesLeft(
  practices: readonly Practice[],
  ctx: SlotContext,
  skipped: readonly string[] = [],
  skippedSessions: readonly string[] = [],
): PracticeLeft[] {
  if (addDays(ctx.week, 6) < ctx.earliest.date) return [];
  return practices
    .filter((p) => isLive(p, skipped))
    .flatMap((p) => {
      const { length, dates, left, missed } = practiceNeed(p, ctx, skippedSessions);
      if (left === 0) return [];
      return [{ practice: p, length, sessions: left, minutes: left * length, ...(p.per === 'day' ? { dates } : { missed }) }];
    });
}

/** k of the sessions, evenly spread: on the practice's days first, then the others. */
function spread(found: PracticeSession[], k: number, p: Practice): PracticeSession[] {
  const pick = (xs: PracticeSession[], n: number) => (n >= xs.length ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor(((i + 0.5) * xs.length) / n)]!));
  const first = found.filter((s) => practiceDays(p).includes(weekday(s.date)));
  const rest = found.filter((s) => !first.includes(s));
  return [...pick(first, k), ...pick(rest, Math.max(0, k - first.length))].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * A week's practice sessions still missing, at sessionStart's time. Set days get one on each day waiting that has room; a
 * count's are spread over the days left that have room, never two on a day. Sessions already placed stay as they are,
 * count toward the week, and the rest work around them.
 */
export function placePractices(
  practices: Practice[],
  ctx: SlotContext,
  { skipped = [], skippedSessions = [] }: { skipped?: readonly string[]; skippedSessions?: readonly string[] } = {},
): PracticeSession[] {
  const sessions: PracticeSession[] = [];
  for (const p of practices) {
    if (!isLive(p, skipped)) continue;
    const { length, dates, left } = practiceNeed(p, ctx, skippedSessions);
    if (left === 0) continue;
    const within = { ...ctx, placed: [...ctx.placed, ...sessions] };
    const found = dates.flatMap((date) => {
      const at = sessionStart(p, date, length, within);
      return at ? [{ practice_id: p.id, date, start: at.start, end: at.start + length, ...(at.note ? { note: at.note } : {}) }] : [];
    });
    sessions.push(...(p.per === 'day' ? found : spread(found, left, p)));
  }
  return sessions;
}

/** One day's session to choose from: where Place the rest puts it, then later open times that day, half an hour apart. */
export function sessionOffers(p: Practice, date: LocalDate, ctx: SlotContext, count = 3): PracticeSession[] {
  const length = sessionLength(p);
  const first = sessionStart(p, date, length, ctx);
  if (!first) return [];
  const out: PracticeSession[] = [{ practice_id: p.id, date, start: first.start, end: first.start + length, ...(first.note ? { note: first.note } : {}) }];
  for (let m = first.start + 30; out.length < count && m + length <= 1440; m += GRID) {
    if (m - out[out.length - 1]!.start >= 30 && fits(date, m, length, 'project', ctx)) out.push({ practice_id: p.id, date, start: m, end: m + length });
  }
  return out;
}

/** Where a practice's next sessions would go, as Place the rest puts them. */
export function practiceSlots(p: Practice, ctx: SlotContext, skippedSessions: readonly string[] = []): PracticeSession[] {
  return placePractices([p], ctx, { skippedSessions });
}

/** Cuts a time range at each local midnight, keeping only what falls in the week. */
function daySpans(startAt: Instant, endAt: Instant, week: LocalDate, zone: string): Slot[] {
  const end = Math.min(instantMs(endAt), localToMs(addDays(week, 7), 0, zone));
  const spans: Slot[] = [];
  let at = Math.max(instantMs(startAt), localToMs(week, 0, zone));
  while (at < end) {
    const date = localDate(at, zone);
    const midnight = localToMs(addDays(date, 1), 0, zone);
    const stop = Math.min(end, midnight);
    const start = localMinutes(at, zone);
    const until = stop === midnight ? 1440 : localMinutes(stop, zone);
    const real = (stop - at) / 60_000;
    // Back over an hour the clocks repeat, the wall clock runs fewer minutes than the time does, or runs backwards. Each
    // pass of the hour lasts at most the real time, so a span that long from the start and one up to the end cover it.
    // Seconds are dropped, so on any other day the wall clock runs at least the whole minutes.
    if (until - start < Math.floor(real)) {
      const first = { date, start, end: Math.min(1440, start + Math.ceil(real)) };
      const last = { date, start: Math.max(0, until - Math.ceil(real)), end: until };
      spans.push(first, ...(first.start === last.start && first.end === last.end ? [] : [last]));
    } else spans.push({ date, start, end: until });
    at = stop;
  }
  return spans;
}

export interface PlacedBlock {
  id: string;
  start: Instant;
  end: Instant;
  title?: string | null;
  task_kind?: TaskKind | null;
  practice_id?: string | null;
  cancelled?: boolean;
  deleted_at?: Instant | null;
  result?: BlockResult | null;
}

/** Builds the context from records. Busy time is busyEvents, the same events that raise conflicts. */
export function slotContext(input: {
  week: LocalDate;
  availability: AvailabilityBlock[];
  avoided: AvoidedSlot[];
  sources: CalendarSource[];
  calendar: CalendarState | null;
  blocks: PlacedBlock[];
  clock: Clock;
  /** Away dates, which a practice's set days skip. */
  away?: readonly { start: LocalDate; end: LocalDate; deleted_at?: Instant | null }[];
  /** The week plan's kept_free_days. Only the week's own dates count, whatever another device sent. */
  keptFree?: readonly LocalDate[] | null;
}): SlotContext {
  const { week, availability, avoided, sources, calendar, blocks, clock } = input;
  const away = weekDates(week).filter((d) => input.away?.some((a) => !a.deleted_at && a.start <= d && d <= a.end));
  const keptFree = Array.isArray(input.keptFree) ? weekDates(week).filter((d) => input.keptFree!.includes(d)) : [];
  const zone = clock.zone();
  const live = blocks.filter((b) => !b.cancelled && !b.deleted_at);
  const session = (b: PlacedBlock) =>
    b.practice_id ? { for: sessionDay(b.id, b.practice_id) ?? localDate(b.start, zone), ...(b.result === 'not' ? { skipped: true } : {}) } : {};
  return {
    week,
    availability,
    avoided,
    // Planning is busy time, as an event is: it takes open time rather than counting as work.
    busy: [
      ...busyEvents(calendar ?? undefined, sources).flatMap((e) => daySpans(e.start, e.end, week, zone).map((s) => ({ ...s, id: e.id, title: e.title }))),
      ...live.filter((b) => b.task_kind === 'planning').flatMap((b) => daySpans(b.start, b.end, week, zone).map((s) => ({ ...s, id: b.id, title: b.title }))),
    ],
    placed: live.flatMap((b) =>
      daySpans(b.start, b.end, week, zone).map((s) => ({
        ...s,
        id: b.id,
        title: b.title,
        kind: b.practice_id ? ('practice' as const) : b.task_kind,
        practice_id: b.practice_id ?? null,
        ...session(b),
      })),
    ),
    earliest: { date: today(clock), minutes: localMinutes(clock.now(), zone) },
    zone,
    ...(away.length ? { away } : {}),
    ...(keptFree.length ? { keptFree } : {}),
  };
}

/** A week's free time as slotContext sees it, read from the records, with its blocks: the context Week and planning work from. */
export async function weekContext(sql: Sql, week: LocalDate, clock: Clock): Promise<{ ctx: SlotContext; blocks: BlockRow[] }> {
  const [settings, sources, calendar, blocks, away, plan] = await Promise.all([
    getSettings(sql),
    listRecords(sql, 'calendar_source'),
    getRecord(sql, 'calendar', CALENDAR_ID),
    blocksInRange(sql, weekRange(week, clock.zone())),
    listRecords(sql, 'away_period'),
    getRecord(sql, 'week_plan', weekPlanId(week)),
  ]);
  const ctx = slotContext({
    week,
    availability: settings.availability,
    avoided: settings.avoided_slots,
    sources,
    calendar: calendar ?? null,
    blocks,
    clock,
    away,
    keptFree: plan?.kept_free_days,
  });
  return { ctx, blocks };
}

/** Events on information-only calendars, for the Week view. Planning leaves them out, and work can go over them. */
export function infoSpans(input: { week: LocalDate; calendar: CalendarState | null; sources: CalendarSource[]; clock: Clock }): Span[] {
  const info = new Set(input.sources.filter((s) => !s.deleted_at && s.mode === 'info').map((s) => s.google_id));
  return (input.calendar?.events ?? [])
    .filter((e) => !e.all_day && info.has(e.calendar))
    .flatMap((e) => daySpans(e.start, e.end, input.week, input.clock.zone()).map((s) => ({ ...s, id: e.id, title: e.title })));
}

/** A slot as the start and end a time block stores. */
export function slotInstants({ date, start, end }: Slot, zone: string): { start: Instant; end: Instant } {
  return {
    start: localToInstant(date, start, zone),
    end: end >= 1440 ? localToInstant(addDays(date, 1), 0, zone) : localToInstant(date, end, zone),
  };
}
