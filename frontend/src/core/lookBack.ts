// What planning asks about how practices went (screens/kept/Look.tsx): the practices that need a change, in the order
// they're asked about, which of them rest for a while after being passed by, how one went since its last change, and what
// all of them add up to. It's worked out from kept.ts's verdicts and suggestions each time. One thing is stored: the
// practices a finished week plan passed by (passed_practices).

import { addWeeks } from './dates';
import type { Sql } from './db';
import { KEPT } from './kept';
import type { KeptList, KeptPractice, KeptWeek } from './kept';
import { sessionLength, weeklySessions } from './slots';
import type { Instant, LocalDate, Minutes, Practice, WeekPlan } from './types';

export const LOOK = {
  /** Practices asked about at once. */
  shown: 3,
  /** Passed by in this many weeks running, a practice isn't asked about in this many after them. */
  passedWeeks: 2,
  restWeeks: 3,
  /** Sessions wanted since a change, and in as many weeks before it, for a count of each to say anything. */
  changedWanted: 4,
  /** What's done a week is said to the nearest so many minutes. */
  hoursStep: 15,
} as const;

/** Whether there's anything to look back on: a verdict, or sessions whose answers would make one. */
export const canLookBack = (list: KeptList): boolean => list.practices.some((k) => ['kept', 'partly', 'not', 'unanswered'].includes(k.verdict));

/** What helps keep the plan as it is, before what makes the plan smaller, and then sessions to answer. */
const HELPS: readonly string[] = ['day', 'hour', 'untimed'];
const turn = (k: KeptPractice) => (k.verdict === 'unanswered' ? 2 : HELPS.includes(k.suggestion!.rule) ? 0 : 1);

/**
 * Whether a practice has gone to plan so far this week: all that was wanted by now was done, in full, and it's more than
 * half the week's, so that one good Monday doesn't stand for a week. A verdict is on finished weeks alone, which on a Sunday
 * can be behind what has just changed.
 */
export const goneToPlan = ({ now }: KeptPractice): boolean => !now.out && now.done >= now.due && now.done * 2 > now.want;

/** Whether there's something to do about a practice that isn't kept: a suggestion, or sessions to answer. */
const hasQuestion = (k: KeptPractice): boolean => (k.verdict === 'unanswered' ? k.asking.length > 0 : k.verdict !== 'kept' && !!k.suggestion);

/** Whether planning asks about it: not of one that has gone to plan so far this week. */
export const asksFor = (k: KeptPractice): boolean => hasQuestion(k) && !goneToPlan(k);

/** The practices to ask about, of `practices` in the order a screen lists them. */
export const lookAsks = (practices: readonly KeptPractice[]): KeptPractice[] => practices.filter(asksFor).sort((a, b) => turn(a) - turn(b));

/** Those it would ask about, but for how this week has gone. */
export const spared = (practices: readonly KeptPractice[]): KeptPractice[] => practices.filter((k) => hasQuestion(k) && goneToPlan(k));

/**
 * Whether a practice rests as a week is planned: the plans of two weeks running, the last no more than three weeks ago,
 * each passed it by.
 */
export function rests(practiceId: string, plans: readonly WeekPlan[], week: LocalDate): boolean {
  const passed = (n: number) => plans.some((p) => p.week_start === addWeeks(week, -n) && !p.deleted_at && Array.isArray(p.passed_practices) && p.passed_practices.includes(practiceId));
  return Array.from({ length: LOOK.restWeeks }, (_, i) => i + 1).some((n) => Array.from({ length: LOOK.passedWeeks }, (_, i) => n + i).every(passed));
}

const add = (weeks: readonly KeptWeek[]) => ({ done: weeks.reduce((n, w) => n + w.done, 0), want: weeks.reduce((n, w) => n + w.want, 0) });

/**
 * How a practice changed in the last four weeks has gone in the finished weeks since, beside as many before. Null until
 * both have enough sessions. The week it changed in, if it was part way through, is in neither.
 */
export function sinceChange(k: KeptPractice): { since: { done: number; want: number }; before: { done: number; want: number } } | null {
  if (!k.changed || k.verdict === 'paused') return null;
  const { on } = k.changed;
  const counted = k.weeks.filter((w) => !w.out);
  const after = counted.filter((w) => w.week >= on);
  const since = add(after);
  const before = add(counted.filter((w) => addWeeks(w.week, 1) <= on).slice(-after.length || counted.length));
  return since.want >= LOOK.changedWanted && before.want >= LOOK.changedWanted ? { since, before } : null;
}

/** Minutes a week a practice plans. */
const planned = (p: Practice): Minutes => weeklySessions(p) * sessionLength(p);

/**
 * Minutes a week a practice has had over the weeks a verdict counts, whatever it has planned since. A week with no
 * answer at all is left out. In the others a session with none adds nothing, so a few answers never claim the whole plan.
 */
function weeklyDone(k: KeptPractice): number {
  const counted = k.weeks.slice(-KEPT.weeks).filter((w) => !w.out);
  const answered = counted.filter((w) => w.unanswered < w.want).length;
  return answered ? counted.reduce((n, w) => n + w.minutes, 0) / answered : 0;
}

/**
 * What the practices under way add up to: how many, the minutes a week they plan, and the minutes a week done over the
 * four weeks, or null while none has a verdict.
 */
export function practiceHours(list: KeptList): { count: number; planned: Minutes; done: Minutes | null } {
  const on = list.practices.filter((k) => k.verdict !== 'paused');
  const total = (f: (k: KeptPractice) => number) => on.reduce((n, k) => n + f(k), 0);
  const said = on.some((k) => ['kept', 'partly', 'not'].includes(k.verdict));
  const done = total(weeklyDone);
  return { count: on.length, planned: total((k) => planned(k.practice)), done: said ? Math.round(done / LOOK.hoursStep) * LOOK.hoursStep : null };
}

/** A practice's next session still to come, which says when a new schedule is on the calendar from. */
export const nextSession = (sql: Sql, args: { id: string; now: Instant }): Promise<{ start: Instant; tz: string | null } | undefined> =>
  sql.get('SELECT start, tz FROM time_block WHERE practice_id = :id AND start > :now AND cancelled IS NOT 1 AND deleted_at IS NULL ORDER BY start LIMIT 1', args);
