// A practice and its sessions over the weeks kept.ts judges, for its tests and its suggestions'. Beside the shared harness,
// since core imports nothing from outside it.

import { openTestDb } from '../platform/node-sqlite';
import { fixedClock } from '../core/clock';
import { addDays, addWeeks, localToInstant } from '../core/dates';
import { loadKept } from '../core/kept';
import type { KeptPractice } from '../core/kept';
import { applyPlanChange } from '../core/plan';
import type { PlanChange } from '../core/plan';
import { getRecord, outcomeId, practiceSessionId, transact } from '../core/records';
import type { Writer } from '../core/records';
import { pausePractice, resumePractice } from '../core/setTimes';
import { withWas } from '../core/slots';
import type { BlockOutcome, Fields, LocalDate, Practice } from '../core/types';

// Wednesday, so the last four finished weeks are Oct 19 to Nov 15, with the clocks going back on Nov 1.
export const NOW = '2026-11-18T20:00:00Z';
export const LA = 'America/Los_Angeles';
export const WEEKS = ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'] as const;
const LONG_AGO = '2026-08-03T16:00:00Z';

export type Answer = Pick<BlockOutcome, 'result' | 'logged_min'>;
/**
 * Did it, Some, Skipped, or no answer, on a day of a week written Monday first, such as 'D.S.K.?', each as the app writes
 * it for a practice's 45 minutes.
 */
const ANSWERS: Record<string, Answer | null> = { D: { result: 'done', logged_min: 45 }, S: { result: 'done', logged_min: 25 }, K: { result: 'not', logged_min: 0 }, '?': null };

/** times a week, or on set days, 45 minutes each. */
export const times = (n: number): Partial<Practice> => ({ per: 'week', sessions: n, target_min: 45 * n });
export const on = (...days: NonNullable<Practice['days']>): Partial<Practice> => ({ per: 'day', target_min: 45, days });
export const EVERY_DAY = on(0, 1, 2, 3, 4, 5, 6);

export interface Past {
  runAt<T>(at: string, fn: (w: Writer) => Promise<T>): Promise<T>;
  change(at: string, to: Partial<Practice>): Promise<PlanChange>;
  session(w: Writer, date: LocalDate, answer: Answer | null, minute?: number): Promise<string>;
  practice(): Promise<Practice>;
  pause(at: string): Promise<PlanChange>;
  resume(at: string): Promise<PlanChange>;
}

/**
 * A practice added on Aug 3, and its sessions in the four weeks. Each week also has a task answered, so none is without
 * any answer, unless `silent` names it. More than four weeks begin that many before. `at` is when the sessions start, and
 * `some` what one answered Some logs. `past` runs before those, so that what it writes has the
 * clocks of its own time: a clock never goes back.
 */
export async function world(fields: Partial<Practice>, weeks: readonly string[] = [], options: { added?: string; silent?: readonly LocalDate[]; at?: number; some?: number; past?(t: Past): Promise<unknown> } = {}) {
  const clock = fixedClock(options.added ?? LONG_AGO, LA);
  const db = await openTestDb();
  const run = <T,>(fn: (w: Writer) => Promise<T>) => transact(db, clock, fn);
  /** The same, at another time. */
  const runAt = async <T,>(at: string, fn: (w: Writer) => Promise<T>) => {
    clock.set(at);
    const done = await run(fn);
    clock.set(NOW);
    return done;
  };
  const session = async (w: Writer, date: LocalDate, answer: Answer | null, minute = 540, id = practiceSessionId('p', date)) => {
    await w.create('time_block', { practice_id: 'p', start: localToInstant(date, minute, LA), end: localToInstant(date, minute + 45, LA), tz: LA }, id);
    if (answer) await w.create('block_outcome', { ...answer, answered_at: localToInstant(date, minute + 45, LA) }, outcomeId(id));
    return id;
  };
  const practice = async () => (await getRecord(db, 'practice', 'p'))!;
  /** Changes the practice as its editor does, at a time. */
  const change = (at: string, to: Partial<Practice>) =>
    runAt(at, async (w) => applyPlanChange(w, { writes: [{ type: 'practice', id: 'p', fields: withWas((await getRecord(w.sql, 'practice', 'p'))!, to, clock) }] }));
  await run((w) => w.create('practice', { title: 'Strength', state: 'active', ...times(3), ...fields } as Fields<'practice'>, 'p'));
  const pause = (at: string) => runAt(at, (w) => pausePractice(w, 'p', clock));
  const resume = (at: string) => runAt(at, (w) => resumePractice(w, 'p', clock));
  await options.past?.({ runAt, change, session, practice, pause, resume });
  clock.set(NOW);
  await run(async (w) => {
    await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't');
    for (const week of WEEKS.filter((x) => !options.silent?.includes(x))) {
      await w.create('time_block', { task_id: 't', start: localToInstant(week, 600, LA), end: localToInstant(week, 630, LA), tz: LA }, `task-${week}`);
      await w.create('block_outcome', { result: 'not', answered_at: NOW }, outcomeId(`task-${week}`));
    }
    for (const [i, days] of weeks.entries()) {
      const week = addWeeks(WEEKS[0], i - Math.max(0, weeks.length - WEEKS.length));
      for (const [d, mark] of [...days].entries()) {
        if (mark in ANSWERS) await session(w, addDays(week, d), mark === 'S' && options.some !== undefined ? { result: 'done', logged_min: options.some } : ANSWERS[mark]!, options.at);
      }
    }
  });
  const kept = async (): Promise<KeptPractice> => (await loadKept(db, clock)).practices.find((k) => k.practice.id === 'p')!;
  return { db, clock, run, runAt, session, kept, practice, change, pause, resume };
}
