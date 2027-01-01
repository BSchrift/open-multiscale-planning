// Whether each practice is being kept over the last four finished weeks: what each week wanted by the plan that held then,
// what was done, a verdict, and one line for all of them. It's worked out from the sessions, their answers and the
// practice's own fields each time. Two things are stored on a practice for it: what held before each change, pause and
// resume (was, written by withWas in slots.ts), and when Keep it as it is was pressed (kept_as_is_at).

import { workMinutes } from './blocks';
import { isClock, parseClock } from './clock';
import type { Clock } from './clock';
import { addDays, addWeeks, dayRange, diffDays, formatDate, formatDays, instantMs, isDay, isWeekday, localDate, localMinutes, nowInstant, thisWeek, today, weekDates, weekday, weekStart } from './dates';
import { recordsVersion, sharedSql } from './db';
import type { Sql } from './db';
import { suggestionFor } from './keptSuggest';
import type { KeptSession, Suggestion } from './keptSuggest';
import { applyPlanChange } from './plan';
import type { PlanChange } from './plan';
import { keptPractices, rangeBlocks, rangeOutcomes } from './queries';
import type { PracticeHistory } from './queries';
import { isAway } from './queue';
import { getRecords, listRecords, outcomeId, sessionDay, weekPlanId } from './records';
import type { Writer } from './records';
import { practicePlan, samePlan, skippedSessionKey, wasOf } from './slots';
import type { AwayPeriod, BlockOutcome, LocalDate, Minutes, PastPlan, TimeBlock, WeekPlan } from './types';

/** The numbers a verdict turns on. */
export const KEPT = {
  /** The last finished weeks a verdict covers. */
  weeks: 4,
  /** The finished weeks read, since what to change can look further back than the verdict. */
  weeksRead: 8,
  /** With fewer weeks counted, or fewer sessions wanted in them, there's no verdict yet. */
  minWeeks: 2,
  minWanted: 3,
  /** Kept from this share done, and Partly kept from this one. */
  keptShare: 0.8,
  partlyShare: 0.5,
  /** Once a week, in four weeks, one missed is still kept, though it's under the share. */
  onceWanted: 4,
  onceMissed: 1,
  /** Some is a whole session from this share of its length, and counts as this much of one below it. */
  someShare: 0.75,
  someWorth: 0.5,
} as const;

export type Verdict = 'kept' | 'partly' | 'not' | 'early' | 'few' | 'unanswered' | 'paused';

/**
 * A day of a practice's week: how its session went, there was none though one was wanted (untimed), a day away or paused,
 * or nothing to say.
 */
export type Mark = 'did' | 'some' | 'skipped' | 'unanswered' | 'untimed' | 'away' | 'paused' | null;

export interface KeptWeek {
  week: LocalDate;
  /**
   * Why the verdict leaves it out, or null: it began before the first full week after the practice was added, or nothing
   * was wanted in it, being away, paused, or for days kept free or no days chosen.
   */
  out: 'before' | 'away' | 'paused' | 'free' | null;
  /** Sessions wanted, by the plan that held that week. */
  want: number;
  /** Those wanted by now: its set days gone by, and today once that's skipped, or a count's share of its days gone by. */
  due: number;
  /** Sessions done, no more than were wanted. */
  done: number;
  /** The minutes its sessions got, by their answers. */
  minutes: Minutes;
  /** Of those wanted and not done, the ones over with no answer; all of them in a week with no answers at all. */
  unanswered: number;
  /** Nothing at all was answered in it, for any practice or task. */
  silent: boolean;
  /** Its days, Monday first. */
  marks: Mark[];
  /** Sessions wanted that never got a time, or lost it, and weren't skipped ahead. None where no answer says so. */
  untimed: number;
}

export interface KeptPractice {
  practice: PracticeHistory['practice'];
  verdict: Verdict;
  /** The weeks the verdict counts, added up. */
  done: number;
  want: number;
  unanswered: number;
  /** The KEPT.weeksRead finished weeks, oldest first. The verdict is on the last KEPT.weeks of them. */
  weeks: KeptWeek[];
  /** This week so far, which the verdict doesn't count. */
  now: KeptWeek;
  added: LocalDate;
  /** The last change to its days or count, and the plan before it, while a week the verdict counts went by that. */
  changed: { on: LocalDate; from: PastPlan } | null;
  /** The four weeks' sessions with no answer, the oldest first, by their blocks' ids. */
  asking: string[];
  suggestion: Suggestion | null;
}

export interface KeptList {
  /** The Mondays of the weeks the verdicts cover. */
  weeks: LocalDate[];
  /** Those of them in which nothing at all was answered, for any practice or task, though some practice wanted sessions. */
  silent: LocalDate[];
  practices: KeptPractice[];
}

/** Keep it as it is: the weeks up to now no longer argue for a change. Returns the reverse, for Undo. */
export const keepAsIs = (w: Writer, practiceId: string, clock: Clock): Promise<PlanChange> =>
  applyPlanChange(w, { writes: [{ type: 'practice', id: practiceId, fields: { kept_as_is_at: nowInstant(clock) } }] });

/**
 * What an answer says of a session. Some on a practice is stored as done with the minutes it got (MissedSheet's
 * answerFor), so its minutes tell it from Did it: under three quarters of the session's. Done with no minutes, as Mark
 * done now writes, is a whole session.
 */
function answerOf(block: TimeBlock, answer: BlockOutcome | undefined): Pick<KeptSession, 'answer' | 'worth' | 'minutes' | 'cut'> {
  if (answer?.result === 'not') return { answer: 'skipped', worth: 0, minutes: 0, cut: null };
  if (answer?.result !== 'done' && answer?.result !== 'partly') return { answer: null, worth: null, minutes: 0, cut: null };
  const logged = typeof answer.logged_min === 'number' ? answer.logged_min : null;
  const whole = workMinutes(block);
  const enough = logged === null ? answer.result === 'done' : logged >= KEPT.someShare * whole;
  const worth = enough ? 1 : KEPT.someWorth;
  return { answer: enough ? 'did' : 'some', worth, minutes: logged ?? worth * whole, cut: enough ? null : logged };
}

/** A practice's session, on its day where it was placed. */
function sessionOf(block: TimeBlock, practiceId: string, answer: BlockOutcome | undefined, zone: string): KeptSession {
  const tz = block.tz || zone;
  const date = localDate(block.start, tz);
  const began = block.started_at ?? block.start;
  return {
    id: block.id,
    date,
    week: weekStart(date),
    due: sessionDay(block.id, practiceId) ?? date,
    ...answerOf(block, answer),
    at: diffDays(date, localDate(began, tz)) * 1440 + localMinutes(began, tz),
  };
}

/** The day a practice was added: the earliest of its fields' clocks, or its first session if that's earlier. */
function addedOn({ clocks, first }: PracticeHistory, zone: string): LocalDate {
  const written = Object.values(clocks).filter(isClock).map((c) => parseClock(c).wall);
  return localDate(Math.min(...written, ...(first ? [instantMs(first)] : [])), zone);
}

/** What held before, the latest first: only what reads as an entry, since it arrives through sync, and none still to come. */
function pastPlans(history: PracticeHistory, clock: Clock): PastPlan[] {
  // A day's leeway, for a change made in a zone ahead of this one.
  const last = addDays(today(clock), 1);
  return wasOf(history.practice, history.clocks, clock.zone()).flatMap((x): PastPlan[] => {
    if (!isDay(x?.until) || x.until > last) return [];
    const { until, days, sessions } = x;
    if (x.paused === true) return [{ until, paused: true }];
    if (Array.isArray(days)) return days.every(isWeekday) ? [{ until, days: [...new Set(days)] }] : [];
    return Number.isInteger(sessions) && sessions! >= 1 && sessions! <= 7 ? [{ until, sessions: sessions! }] : [];
  });
}

/** Sessions a week a plan asks for. */
const size = (plan: Omit<PastPlan, 'until'>) => plan.days?.length ?? plan.sessions ?? 0;

const judge = (done: number, want: number, onceAWeek: boolean): Verdict =>
  done / want >= KEPT.keptShare || (onceAWeek && want === KEPT.onceWanted && want - done <= KEPT.onceMissed) ? 'kept' : done / want >= KEPT.partlyShare ? 'partly' : 'not';

/** The verdict on the four weeks. Where the answers still missing could change it, there isn't one. */
function verdictOf(four: readonly KeptWeek[], done: number, want: number, unanswered: number): Verdict {
  const counted = four.filter((w) => !w.out);
  if (counted.length < KEPT.minWeeks || want < KEPT.minWanted) return four.some((w) => w.out === 'before') ? 'early' : 'few';
  const onceAWeek = counted.every((w) => w.want === 1);
  const verdict = judge(done, want, onceAWeek);
  return verdict === judge(done + unanswered, want, onceAWeek) ? verdict : 'unanswered';
}

/**
 * The day a suggestion's weeks start from: the last change to its days, count, length or time, its last resume, or Keep it
 * as it is. A length or a time isn't in `was`, so its field's clock gives the day, unless `was` was written with it: then
 * the length only followed the count.
 * shortcut: Undo of a new length or time, as after Make it 25m, moves the field's clock too, so the practice has no
 * suggestion for three weeks after it, which was judged fine; store the day of the last such change if that shows up.
 */
function suggestFrom({ practice, clocks }: PracticeHistory, past: readonly PastPlan[], zone: string): LocalDate {
  const day = (c: string | undefined) => (isClock(c) ? localDate(parseClock(c).wall, zone) : '');
  const pressed = instantMs(practice.kept_as_is_at ?? '');
  const days = [past[0]?.until ?? '', clocks.target_min === clocks.was ? '' : day(clocks.target_min), day(clocks.preferred_times), day(clocks.day_times), Number.isNaN(pressed) ? '' : localDate(pressed, zone)];
  return days.sort().at(-1)!;
}

function keptPractice(
  history: PracticeHistory,
  sessions: readonly KeptSession[],
  { weeks, answered, away, plans, clock }: { weeks: readonly LocalDate[]; answered: ReadonlySet<LocalDate>; away: readonly AwayPeriod[]; plans: ReadonlyMap<LocalDate, WeekPlan>; clock: Clock },
): KeptPractice {
  const { practice } = history;
  const day = today(clock);
  const added = addedOn(history, clock.zone());
  const past = pastPlans(history, clock);
  const current = practicePlan(practice);
  /** What held on a day: the oldest entry still ahead of it, else what holds now. */
  const heldOn = (d: LocalDate) => past.filter((x) => d < x.until).at(-1) ?? (practice.state === 'paused' ? { paused: true } : current);

  /** Over, with no answer. Today's and what's ahead may still get one. */
  const isWaiting = (s: KeptSession) => s.answer === null && s.date < day;

  const all = weeks.map((week): KeptWeek & { by: Omit<PastPlan, 'until'> } => {
    const days = weekDates(week);
    const plan = plans.get(week);
    const keptFree = listOf(plan?.kept_free_days);
    // The week a plan changed goes by the smaller of the two.
    const by = days.map(heldOn).filter((x) => !x.paused).sort((a, b) => size(a) - size(b))[0] ?? current;
    const paused = (d: LocalDate) => !!heldOn(d).paused;
    const off = (d: LocalDate) => isAway(d, away) || paused(d) || (!!by.days && keptFree.includes(d));
    const open = days.filter((d) => !off(d));
    const own = sessions.filter((s) => s.week === week);
    const sum = own.reduce((n, s) => n + (s.worth ?? 0), 0);
    // Never less than what was done, up to the plan, so a week with a session done always counts.
    const want = Math.max(by.days ? open.filter((d) => by.days!.includes(weekday(d))).length : Math.round((size(by) * open.length) / 7), Math.min(size(by), Math.ceil(sum)));
    const done = Math.min(want, sum);
    const minutes = own.reduce((n, s) => n + s.minutes, 0);
    const waiting = own.filter((s) => isWaiting(s) && !off(s.date)).length;
    const silent = !answered.has(week) && days[6]! < day;
    const unanswered = silent ? want - done : Math.min(Math.floor(want - done), waiting);
    const out = week < added ? 'before' : want > 0 ? null : days.some((d) => isAway(d, away)) ? 'away' : days.some(paused) ? 'paused' : 'free';
    const skipped = (d: LocalDate) => listOf(plan?.skipped_practices).includes(practice.id) || listOf(plan?.skipped_sessions).includes(skippedSessionKey(practice.id, d));
    const marks = days.map((d): Mark => {
      const here = own.filter((s) => s.date === d).sort((a, b) => (b.worth ?? -1) - (a.worth ?? -1))[0];
      if (here) return here.answer ?? (isWaiting(here) ? 'unanswered' : null);
      if (out === 'before') return null;
      if (off(d)) return isAway(d, away) ? 'away' : paused(d) ? 'paused' : null;
      if (!by.days?.includes(weekday(d)) || d >= day || own.some((s) => s.due === d)) return null;
      return skipped(d) ? 'skipped' : 'untimed';
    });
    const due = by.days
      ? open.filter((d) => by.days!.includes(weekday(d)) && (d < day || (d === day && marks[weekday(d)] === 'skipped'))).length
      : Math.round((size(by) * open.filter((d) => d < day).length) / 7);
    // A count's sessions have no day until they're placed, so what the week held says how many never were.
    const untimed = out || silent ? 0 : by.days ? marks.filter((m) => m === 'untimed').length : Math.max(0, want - own.length - days.filter(skipped).length);
    return { week, out, want, due, done, minutes, unanswered, silent, marks, untimed, by };
  });
  const four = all.slice(-KEPT.weeks - 1, -1);
  const counted = four.filter((w) => !w.out);
  const sum = (f: (w: KeptWeek) => number) => counted.reduce((n, w) => n + f(w), 0);
  const [done, want, unanswered] = [sum((w) => w.done), sum((w) => w.want), sum((w) => w.unanswered)];
  const i = past.findIndex((x) => !x.paused && !samePlan(x, current));
  // A plan changed during a pause held up to it, and the new one from its end.
  const changed = i >= 0 && counted.some((w) => !samePlan(w.by, current)) ? { on: (past[i - 1]?.paused ? past[i - 1]! : past[i]!).until, from: past[i]! } : null;
  const [now, ...before] = all.map(({ by: _, ...w }) => w).reverse();
  const verdict = practice.state === 'paused' ? 'paused' : verdictOf(four, done, want, unanswered);
  const finished = before.reverse();
  const asking = sessions.filter((s) => isWaiting(s) && counted.some((w) => w.week === s.week && w.marks[weekday(s.date)] === 'unanswered')).sort((a, b) => (a.date < b.date ? -1 : 1));
  const last = past.find((x) => !x.paused && !samePlan(x, current));
  return {
    practice,
    verdict,
    done,
    want,
    unanswered,
    weeks: finished,
    now: now!,
    added,
    changed,
    asking: asking.map((s) => s.id),
    suggestion: suggestionFor({ practice, verdict, weeks: finished, covers: KEPT.weeks, now: now!, sessions, since: suggestFrom(history, past, clock.zone()), before: last?.sessions ?? null }),
  };
}

/** A week plan's list, which arrives through sync. */
const listOf = (x: readonly string[] | null | undefined): readonly string[] => (Array.isArray(x) ? x : []);

async function readKept(sql: Sql, clock: Clock): Promise<KeptList> {
  const zone = clock.zone();
  const now = thisWeek(clock);
  const weeks = Array.from({ length: KEPT.weeksRead + 1 }, (_, i) => addWeeks(now, i - KEPT.weeksRead));
  // A session is on its day in the zone it was placed in, so the range is a day wider at each end, which holds the weeks
  // in any zone.
  const range = { from_utc: dayRange(addDays(weeks[0]!, -1), zone).from_utc, to_utc: dayRange(addDays(now, 7), zone).to_utc };
  const [practices, blocks, outcomes, away, plans] = await Promise.all([
    keptPractices(sql),
    rangeBlocks(sql, range),
    rangeOutcomes(sql, range),
    listRecords(sql, 'away_period'),
    getRecords(sql, 'week_plan', weeks.map(weekPlanId)),
  ]);
  const answers = new Map(outcomes.map((o) => [o.id, o]));
  const sessions = new Map<string, KeptSession[]>();
  const answered = new Set<LocalDate>();
  for (const b of blocks) {
    const answer = answers.get(outcomeId(b.id));
    if (answer) answered.add(weekStart(localDate(b.start, b.tz || zone)));
    if (!b.practice_id || b.cancelled) continue;
    const own = sessions.get(b.practice_id) ?? [];
    own.push(sessionOf(b, b.practice_id, answer, zone));
    sessions.set(b.practice_id, own);
  }
  const planOf = new Map(plans.filter((p) => !p.deleted_at).map((p) => [p.id, p]));
  const byWeek = new Map(weeks.flatMap((week) => (planOf.has(weekPlanId(week)) ? [[week, planOf.get(weekPlanId(week))!] as const] : [])));
  const kept = practices.map((p) => keptPractice(p, sessions.get(p.practice.id) ?? [], { weeks, answered, away, plans: byWeek, clock }));
  const four = weeks.slice(-KEPT.weeks - 1, -1);
  return { weeks: four, silent: four.filter((week) => !answered.has(week) && kept.some((p) => p.weeks.some((w) => w.week === week && !w.out))), practices: kept };
}

const shared = new WeakMap<Sql, { key: string; kept: Promise<KeptList> }>();

/**
 * Every practice that isn't dropped, with its verdict, oldest first. Screens read it again on every change, and more than
 * one shows it, so it's worked out once for a database until a record or the day changes. A Sql that isn't a database
 * made by createDb, such as a transaction, reads it each time.
 */
export function loadKept(read: Sql, clock: Clock): Promise<KeptList> {
  const sql = sharedSql(read);
  const version = recordsVersion(sql);
  if (version === undefined) return readKept(sql, clock);
  const key = `${version} ${today(clock)} ${clock.zone()}`;
  const held = shared.get(sql);
  if (held?.key === key) return held.kept;
  const entry = { key, kept: readKept(sql, clock) };
  shared.set(sql, entry);
  // A read that failed is read again next time.
  entry.kept.catch(() => {
    if (shared.get(sql) === entry) shared.delete(sql);
  });
  return entry.kept;
}

export interface KeptSummary {
  /** "You kept 4 of 8 practices over the last four weeks.", or with one to judge, "You kept Strength over the last four weeks." */
  line: string;
  /** What goes under it, in order: the dates, what isn't counted, the weeks with no answers, and what a verdict needs. */
  under: string[];
  /** What slipped, where there's room for less: "1 not kept, 3 partly kept", or "Strength kept". */
  short: string;
}

/** The answer for every practice at once. */
export function keptSummary({ weeks, silent, practices }: KeptList): KeptSummary {
  const n = (...verdicts: Verdict[]) => practices.filter((p) => verdicts.includes(p.verdict)).length;
  const parts = (...counts: [number, string][]) => counts.filter(([count]) => count).map(([count, words]) => `${count} ${words}`).join(', ');
  const [kept, partly, not, early, unanswered, paused] = [n('kept'), n('partly'), n('not'), n('early', 'few'), n('unanswered'), n('paused')];
  if (paused === practices.length) return { line: paused ? 'All your practices are paused.' : 'No practices yet.', under: [], short: paused ? 'All paused' : 'No practices yet' };
  const dates = `${formatDays(weeks[0]!, addDays(weeks.at(-1)!, 6))}.`;
  const quiet = silent.length ? [`No answers in the ${silent.length === 1 ? 'week' : 'weeks'} of ${new Intl.ListFormat('en-GB').format(silent.map(formatDate))}.`] : [];
  const judged = kept + partly + not;
  const left = parts([early, 'too early to say'], [unanswered, 'without enough answers'], [paused, 'paused']);
  const under = [dates, ...(left ? [`Not counted: ${left}.`] : []), ...quiet];
  if (judged === 1) {
    const { title } = practices.find((p) => p.verdict === 'kept' || p.verdict === 'partly' || p.verdict === 'not')!.practice;
    const [did, short] = kept ? ['You kept', 'kept'] : partly ? ['You partly kept', 'partly kept'] : ["You didn't keep", 'not kept'];
    return { line: `${did} ${title} over the last four weeks.`, under, short: `${title} ${short}` };
  }
  if (!judged) {
    const short = unanswered ? 'Not enough answers to say' : 'Too early to say';
    return { line: `${short}.`, under: [dates, ...quiet, ...(unanswered ? [] : ['A practice needs two full weeks, and three sessions in them.'])], short };
  }
  const all = kept === practices.length;
  return {
    line: `You kept ${all ? `all ${kept} practices` : `${kept} of ${judged} practices`} over the last four weeks.`,
    under,
    short: parts([not, 'not kept'], [partly, 'partly kept']) || (all ? `All ${kept} kept` : `${kept} kept`),
  };
}
