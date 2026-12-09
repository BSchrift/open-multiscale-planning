// Capture's own day and time: what its Day and Starts at fields place, kept within what the calendars draw, where they
// start when the row opens, what the time overlaps, and a day and time found in the name, which Capture only offers.
// Its own rules rather than holdSlot's: a hold drafts an hour and, near the day's end, starts earlier to keep it, while
// here the start is what was typed and the length is Time's.

import { addDays, formatMinutes, formatTimeOfDay, isDay, weekday } from './dates';
import { DRAWN_DAY, firstFit, GRID, isOpen } from './slots';
import type { Slot, SlotContext, WorkKind } from './slots';
import type { LocalDate, Minutes, TimeOfDay } from './types';

/** The last start that leaves a quarter hour before the calendar ends. */
const LAST_START = DRAWN_DAY.to - GRID;

/** "Starts at 1:45pm, the next quarter hour.", a hold's words for a start moved out of the time gone by. */
export const startsNext = (start: TimeOfDay) => `Starts at ${formatTimeOfDay(start)}, the next quarter hour.`;
/** "Ends at 11pm, where the calendar ends.", a hold's words for a block cut short by the end of the day. */
export const endsAt = (to: TimeOfDay) => `Ends at ${formatTimeOfDay(to)}, where the calendar ends.`;

/** What the fields hold, as an `<input type="date">` and an `<input type="time">` give them: '' for an emptied one. */
export interface WhenFields {
  date: string;
  at: string;
}

/** What the fields show once a change has settled, the block that places, and why, when more than rounding happened. */
export interface CaptureWhen extends WhenFields {
  /** Null while a field is empty: Save then saves the task with no block. */
  slot: Slot | null;
  note?: string;
}

/** '09:30', as an `<input type="time">` takes it. */
export const timeField = (minutes: TimeOfDay) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Minutes into the day from an `<input type="time">`'s value, or null for an empty or partial one. */
export function fieldTime(value: string): TimeOfDay | null {
  const m = /^(\d{2}):(\d{2})/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const nextQuarter = (earliest: SlotContext['earliest']) => Math.ceil(earliest.minutes / GRID) * GRID;

/**
 * The block the fields place, with the values to write back into them: Starts at on the quarter hour, a day gone by moved
 * to today, a time gone by to the next quarter hour, and the start kept within 6am and 10:45pm, ending by 11pm. Today
 * with no quarter hour left becomes tomorrow.
 */
export function captureWhen(fields: WhenFields, length: Minutes, earliest: SlotContext['earliest']): CaptureWhen {
  if (!isDay(fields.date)) return { date: '', at: fields.at, slot: null, note: "No day set, so Save won't place it." };
  const typed = fieldTime(fields.at);
  if (typed === null) return { date: fields.date, at: '', slot: null, note: "No start time set, so Save won't place it." };
  const notes: string[] = [];
  let date = fields.date;
  let start = Math.round(typed / GRID) * GRID;
  const next = nextQuarter(earliest);
  if (date < earliest.date) {
    date = earliest.date;
    notes.push('Moved to today, the earliest day.');
  }
  if (date === earliest.date && next > LAST_START) {
    date = addDays(date, 1);
    notes.splice(0, notes.length, 'Moved to tomorrow, the earliest day.');
  }
  if (date === earliest.date && start < next) {
    start = next;
    notes.push(startsNext(start));
  }
  if (start < DRAWN_DAY.from) {
    start = DRAWN_DAY.from;
    notes.push(`Starts at ${formatTimeOfDay(DRAWN_DAY.from)}, where the calendar starts.`);
  }
  start = Math.min(start, LAST_START);
  const end = Math.min(start + length, DRAWN_DAY.to);
  if (start + length > DRAWN_DAY.to) notes.push(endsAt(DRAWN_DAY.to));
  return { date, at: timeField(start), slot: { date, start, end }, ...(notes.length ? { note: notes.join(' ') } : {}) };
}

/** The day the row opens on: today, or tomorrow once today has no quarter hour left before the calendar ends. */
export function openingDay(earliest: SlotContext['earliest']): LocalDate {
  return nextQuarter(earliest) > LAST_START ? addDays(earliest.date, 1) : earliest.date;
}

/**
 * Where Starts at opens on a day: today, the first free time of the length after the next quarter hour, found as Move
 * to finds its Next free time (nothing placed, no other calendar's event, inside the available hours for that kind of
 * work), or the next quarter hour when none is; another day, the first free time from the start of the available hours,
 * or where they start. Without the week's context, as when it couldn't be read, the next quarter hour or 6am.
 */
export function openingStart(date: LocalDate, length: Minutes, kind: WorkKind, earliest: SlotContext['earliest'], ctx: SlotContext | null): TimeOfDay {
  const today = date === earliest.date;
  const from = today ? Math.max(nextQuarter(earliest), DRAWN_DAY.from) : DRAWN_DAY.from;
  const free = ctx ? firstFit(date, from, length, kind, { ...ctx, earliest }) : null;
  if (free !== null) return free;
  if (today || !ctx) return from;
  for (let m = from; m <= LAST_START; m += GRID) if (isOpen(ctx.availability, date, m, kind)) return m;
  return from;
}

/** "Overlaps Team sync prep by 15m.", for the first of these the slot overlaps. */
export function overlapWords(slot: Slot, others: readonly { title: string; start: number; end: number }[]): string | undefined {
  const o = [...others].sort((a, b) => a.start - b.start).find((x) => x.start < slot.end && slot.start < x.end);
  return o && `Overlaps ${o.title} by ${formatMinutes(Math.min(o.end, slot.end) - Math.max(o.start, slot.start))}.`;
}

/** The first block or other calendar's event on the slot's day that it overlaps, by name, untitled ones as Busy. */
export function firstOverlap(slot: Slot, ctx: SlotContext): { title: string; words: string } | undefined {
  const others = [...ctx.placed, ...ctx.busy]
    .filter((o) => o.date === slot.date && o.start < slot.end && slot.start < o.end)
    .map((o) => ({ title: o.title || 'Busy', start: o.start, end: o.end }))
    .sort((a, b) => a.start - b.start);
  const words = overlapWords(slot, others);
  return words ? { title: others[0]!.title, words } : undefined;
}

/** Next free time for a slot that clashes: the first start after it that day where its length fits, or null. */
export function nextFreeStart(slot: Slot, kind: WorkKind, ctx: SlotContext): TimeOfDay | null {
  return firstFit(slot.date, slot.start + GRID, slot.end - slot.start, kind, ctx);
}

/** A day and time found in a name, the name without those words, and the words, which Remove puts back. */
export interface FoundWhen {
  date: LocalDate;
  /** Null when only a day was found: the row then opens on that day's first free time. */
  start: TimeOfDay | null;
  name: string;
  words: string;
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_WORDS = /\b(?:(?:on|this)\s+)?(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi;
// 3pm, 3 pm, 3:30pm, 12am; 15:00 or 06:30 on the 24-hour clock; 6:30, read as a working day's hours.
const TIME_WORDS = /\b(?:at\s+)?(?:(\d{1,2})(?::([0-5]\d))?\s*([ap]m)|(\d{1,2}):([0-5]\d))\b/gi;
// At 2, read as a working day's hours.
const AT_HOUR = /\bat\s+(\d{1,2})\b/gi;
/**
 * Words before a day or a time that make it something other than when to do the task: a deadline (by Friday), a
 * repeat (every Monday), another event (the 3pm meeting), a day's name (Black Friday), or next Thursday, which people
 * say of either week. With one of them, nothing is offered.
 */
const NOT_A_START = new Set(
  ['by', 'before', 'until', 'till', 'after', 'since', 'from', 'for', 'due', 'the', 'every', 'each', 'last', 'next'].concat(
    ['black', 'cyber', 'good', 'super', 'giving', 'ash', 'easter', 'palm', 'holy', 'shrove', 'maundy'],
  ),
);

/** An hour with no am or pm, as a working day has it: 7 to 11 in the morning, 12 to 6 after noon. */
const workingHour = (hour: number) => (hour >= 7 && hour <= 12 ? hour : hour + 12);

function timeOf(m: RegExpExecArray): TimeOfDay | null {
  const minutes = Number(m[2] ?? m[5] ?? 0);
  if (m[3] !== undefined) {
    const hour = Number(m[1]);
    if (hour < 1 || hour > 12) return null;
    return ((hour % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + minutes;
  }
  const hour = Number(m[4] ?? m[1]);
  // 06:30 and 15:00 are the 24-hour clock's; 6:30 and at 2 a working day's.
  if (m[4] !== undefined && (m[4].startsWith('0') || hour >= 13)) return hour <= 23 ? hour * 60 + minutes : null;
  return hour >= 1 && hour <= 12 ? workingHour(hour) * 60 + minutes : null;
}

/** The word before a match, lowercased, without its punctuation. */
const wordBefore = (text: string, m: RegExpExecArray) => (/([\p{L}']+)[^\p{L}']*$/u.exec(text.slice(0, m.index))?.[1] ?? '').toLowerCase();

/** The first match that's a word of its own: not part of a possessive, a name like Monday.com, or a range like 3-4pm. */
function firstWord(re: RegExp, text: string, valid: (m: RegExpExecArray) => boolean = () => true): RegExpExecArray | null {
  for (const m of text.matchAll(re)) {
    const before = text[m.index - 1] ?? '';
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 2);
    if (/[-–/:.]/.test(before) || /^(?:['’.\-–/:]\w|[-–/:%])/.test(after)) continue;
    if (valid(m)) return m;
  }
  return null;
}

/**
 * Today, tomorrow or a weekday, and a time such as 3pm, 3:30pm, 15:00 or at 2, in the name, for Capture to offer, never
 * to place by itself. A weekday is the next one, today's included unless its time has gone by; a time alone is today's,
 * or tomorrow's once it has gone by. Null when the name has neither, when a word before either says it isn't when to do
 * the task, for today alone, which Add a day and time already opens on, when the time wouldn't place as found (gone by
 * today, outside the calendar's hours, off the quarter hour), or when nothing of the name would be left.
 */
export function findWhen(text: string, earliest: SlotContext['earliest']): FoundWhen | null {
  const day = firstWord(DAY_WORDS, text);
  const time = firstWord(TIME_WORDS, text, (m) => timeOf(m) !== null) ?? firstWord(AT_HOUR, text, (m) => timeOf(m) !== null);
  if (!day && !time) return null;
  const found = [day, time].filter((m): m is RegExpExecArray => !!m).sort((a, b) => a.index - b.index);
  if (found.some((m) => NOT_A_START.has(wordBefore(text, m)))) return null;
  let name = text;
  for (const m of [...found].reverse()) name = name.slice(0, m.index) + ' ' + name.slice(m.index + m[0].length);
  name = name
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '');
  if (!name) return null;
  const start = time && timeOf(time);
  const gone = start != null && start < earliest.minutes;
  const word = day?.[1]!.toLowerCase();
  let date = earliest.date;
  if (word === 'tomorrow' || (!word && gone)) date = addDays(date, 1);
  else if (word && word !== 'today') {
    const ahead = (WEEKDAYS.indexOf(word) - weekday(date) + 7) % 7;
    date = addDays(date, ahead === 0 && gone ? 7 : ahead);
  }
  if (start == null) return date === earliest.date ? null : { date, start: null, name, words: day![0] };
  const placed = captureWhen({ date, at: timeField(start) }, GRID, earliest).slot;
  if (placed?.date !== date || placed.start !== start) return null;
  return { date, start, name, words: found.map((m) => m[0]).join(' ') };
}
