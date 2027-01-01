// What would make a practice easier to keep, from the weeks kept.ts judged: one suggestion at most, the first rule that
// fits. The rules that help keep the plan as it is, its day, hour and time, come before those that make it smaller. It
// returns numbers, days and times; the screens put them in words (ui/screens/kept/words.ts). Nothing here changes a
// practice.

import { addDays, weekday } from './dates';
import type { KeptWeek, Verdict } from './kept';
import { practicePlan, sessionLength, storedDayTimes, usualTime, weeklySessions } from './slots';
import type { LocalDate, Minutes, Practice, TimeOfDay, Weekday } from './types';

/** The numbers a suggestion turns on. */
export const SUGGEST = {
  /** Counted weeks since the schedule last changed, it was resumed, or Keep it as it is was pressed. */
  minWeeks: 3,
  /** A day nearly always missed: known sessions of the last so many, the share missed, and the other days' share done. */
  dayLast: 6,
  dayKnown: 5,
  dayMissed: 0.8,
  otherDaysDone: 0.6,
  /** Done at another hour: of the last so many done, so many started this far from the set time, this close together. */
  hourLast: 6,
  hourMin: 4,
  hourOff: 60,
  hourWithin: 90,
  /** Never given a time: so many, and this share of what was wanted. */
  untimedMin: 4,
  untimedShare: 0.5,
  /** With fewer sessions done than this, the time offered is 7am. */
  timeMin: 3,
  timeElse: 7 * 60,
  /** Cut short: so many, and this share of the sessions done. */
  shortMin: 4,
  shortShare: 0.5,
  /** Almost nothing: this share of what was wanted, or less. */
  littleShare: 0.25,
  /** Ready for the old plan: weeks since, each done in full. */
  backWeeks: 4,
} as const;

/** A session on the calendar, as the rules read it. */
export interface KeptSession {
  id: string;
  /** The day it was on, that day's week, and the day it was set for. */
  date: LocalDate;
  week: LocalDate;
  due: LocalDate;
  answer: 'did' | 'some' | 'skipped' | null;
  /** How much of a session its answer counts as, or null for no answer. */
  worth: number | null;
  /** The minutes its answer says it got. */
  minutes: Minutes;
  /** The minutes logged, for one answered Some below three quarters of its length. */
  cut: Minutes | null;
  /** When it started, in minutes from its day's midnight. */
  at: Minutes;
}

export type Suggestion =
  | { rule: 'day'; day: Weekday; missed: number; known: number }
  | { rule: 'hour'; to: TimeOfDay; from: TimeOfDay }
  /** `set`: it has a set time, which was taken. `at` and `days` are what to fill in where it has none. */
  | { rule: 'untimed'; untimed: number; want: number; set: boolean; at: TimeOfDay; days: Weekday[] }
  | { rule: 'short'; short: number; sessions: number; to: Minutes }
  /** `to`: times a week to make it, or null when it's no more than that already. */
  | { rule: 'little'; sessions: number; want: number; to: number | null }
  /** `days`: for set days, the ones to keep; for a count, as many as it, the ones done most. */
  | { rule: 'under'; plan: number; average: number; days: Weekday[] }
  | { rule: 'back'; now: number; to: number };

const middle = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]!;
const toNearest = (step: number, x: number) => Math.round(x / step) * step;

export function suggestionFor(input: {
  practice: Practice;
  verdict: Verdict;
  /** The finished weeks read, oldest first, and how many of the last of them the verdict covers. */
  weeks: readonly KeptWeek[];
  covers: number;
  /** This week so far, whose sessions already answered are the last of their days. */
  now: KeptWeek;
  sessions: readonly KeptSession[];
  /** The day of the last change to the schedule, resume or Keep it as it is. */
  since: LocalDate;
  /** The count before the last change of plan, when that was a count. */
  before: number | null;
}): Suggestion | null {
  const { practice: p, verdict } = input;
  if (verdict !== 'kept' && verdict !== 'partly' && verdict !== 'not') return null;
  const lately = input.weeks.filter((w) => !w.out && w.week >= input.since);
  const shown = lately.filter((w) => input.weeks.indexOf(w) >= input.weeks.length - input.covers);
  if (shown.length < SUGGEST.minWeeks) return null;
  const plan = weeklySessions(p);
  if (verdict === 'kept') {
    const { before } = input;
    if (p.per !== 'week' || !before || before <= plan || shown.length < SUGGEST.backWeeks || shown.some((w) => w.done < w.want)) return null;
    return { rule: 'back', now: plan, to: before };
  }

  const inWeeks = (weeks: readonly KeptWeek[]) => {
    const those = new Set(weeks.map((w) => w.week));
    return input.sessions.filter((s) => those.has(s.week)).sort((a, b) => (a.date === b.date ? a.at - b.at : a.date < b.date ? -1 : 1));
  };
  const turnedUp = (s: KeptSession) => s.answer === 'did' || s.answer === 'some';
  const all = inWeeks(lately);
  const did = inWeeks(shown).filter(turnedUp);
  const want = shown.reduce((n, w) => n + w.want, 0);
  const average = Math.max(1, Math.ceil(did.length / shown.length));
  const usual = usualTime(p);
  const ownTimes = storedDayTimes(p);
  const { days } = practicePlan(p);
  /** The `n` days done most, of those given in the order ties go. */
  const mostDone = (n: number, among: readonly Weekday[]) => {
    const times = (d: Weekday) => all.filter((s) => turnedUp(s) && weekday(s.date) === d).length;
    return [...among].sort((a, b) => times(b) - times(a)).slice(0, n).sort((a, b) => a - b);
  };
  const everyDay: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
  const countDays = () => mostDone(plan, [...new Set([...(Array.isArray(p.days) ? p.days : []), ...everyDay])]);

  if (days) {
    const rates = days.map((day) => {
      const known = lately.flatMap((w) => {
        // By the day it was set for: Thursday's done on Friday isn't a missed Thursday.
        const set = input.sessions.find((s) => s.due === addDays(w.week, day));
        const mark = set ? set.answer : w.silent ? null : w.marks[day];
        return mark === 'did' || mark === 'some' ? [true] : mark === 'skipped' || mark === 'untimed' ? [false] : [];
      });
      // "The last 6 Thursdays" has this week's among them, once it's been answered.
      const latest = input.now.week >= input.since && input.sessions.find((s) => s.due === addDays(input.now.week, day));
      if (latest && latest.answer) known.push(turnedUp(latest));
      const last = known.slice(-SUGGEST.dayLast);
      return { day, known: last.length, missed: last.filter((done) => !done).length };
    });
    const worst = rates.filter((r) => r.known >= SUGGEST.dayKnown && r.missed / r.known >= SUGGEST.dayMissed).sort((a, b) => b.missed / b.known - a.missed / a.known)[0];
    if (worst) {
      const rest = rates.filter((r) => r !== worst);
      const known = rest.reduce((n, r) => n + r.known, 0);
      const missed = rest.reduce((n, r) => n + r.missed, 0);
      if (!rest.length || (known && 1 - missed / known >= SUGGEST.otherDaysDone)) return { rule: 'day', ...worst };
    }
  }

  if (usual !== null) {
    // Only days that go by the usual time, which is what a press changes.
    const off = did
      .slice(-SUGGEST.hourLast)
      .filter((s) => ownTimes?.[weekday(s.date)] == null && Math.abs(s.at - usual) >= SUGGEST.hourOff)
      .map((s) => s.at)
      .sort((a, b) => a - b);
    const together = off.map((from) => off.filter((at) => at >= from && at <= from + SUGGEST.hourWithin)).sort((a, b) => b.length - a.length)[0];
    if (together && together.length >= SUGGEST.hourMin) return { rule: 'hour', to: (toNearest(15, middle(together)) + 1440) % 1440, from: usual };
  }

  const untimed = shown.reduce((n, w) => n + w.untimed, 0);
  if (untimed >= SUGGEST.untimedMin && untimed >= want * SUGGEST.untimedShare) {
    const at = did.length >= SUGGEST.timeMin ? (toNearest(15, middle(did.map((s) => s.at))) + 1440) % 1440 : SUGGEST.timeElse;
    return { rule: 'untimed', untimed, want, set: usual !== null || !!ownTimes?.some((t) => t !== null), at, days: days ?? countDays() };
  }

  const short = did.flatMap((s) => (s.cut === null ? [] : [s.cut]));
  if (short.length >= SUGGEST.shortMin && short.length >= did.length * SUGGEST.shortShare) {
    const to = Math.max(5, toNearest(5, middle(short)));
    if (to < sessionLength(p)) return { rule: 'short', short: short.length, sessions: did.length, to };
  }

  if (did.length <= want * SUGGEST.littleShare) return { rule: 'little', sessions: did.length, want, to: average < plan ? average : null };

  const under = shown.filter((w) => did.filter((s) => s.week === w.week).length < w.want).length;
  if (under >= shown.length - 1 && average < plan) return { rule: 'under', plan, average, days: days ? mostDone(average, days) : countDays() };
  return null;
}
