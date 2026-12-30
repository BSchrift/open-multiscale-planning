// Practices with weeks behind them, for the specs of whether each is being kept (kept.spec.ts, a11y.spec.ts and
// large-text-screens.spec.ts): one of each verdict, with a long name, a day nearly always missed, one never given a time,
// one cut short and one with no answers. Chicago time.

import { addDays, localToInstant } from '../src/core/dates';
import type { Seed } from './seed';

const TZ = 'America/Chicago';
/** Did it, some and skipped, as the app writes each. */
const ANSWERS: Record<string, object> = { D: { result: 'done', logged_min: 45 }, S: { result: 'done', logged_min: 25 }, K: { result: 'not', logged_min: 0 } };

/** A practice there long ago, and its sessions in the weeks up to the one starting on `last`: ? is one with no answer. */
export function practiceSeeds(last: string, id: string, fields: Record<string, unknown>, weeks: readonly string[]): Seed[] {
  const seeds: Seed[] = [{ type: 'practice', id, fields: { state: 'active', per: 'week', ...fields }, old: true }];
  weeks.forEach((days, i) =>
    [...days].forEach((mark, d) => {
      if (mark === '.') return;
      const date = addDays(last, 7 * (i - weeks.length + 1) + d);
      const block = `session:${id}:${date}`;
      seeds.push({ type: 'time_block', id: block, fields: { practice_id: id, start: localToInstant(date, 420, TZ), end: localToInstant(date, 465, TZ), tz: TZ } });
      if (ANSWERS[mark]) seeds.push({ type: 'block_outcome', id: `outcome:${block}`, fields: { ...ANSWERS[mark], answered_at: localToInstant(date, 465, TZ) } });
    }),
  );
  return seeds;
}

const times = (n: number) => ({ sessions: n, target_min: 45 * n });
const on = (...days: number[]) => ({ per: 'day', target_min: 45, days });
const four = (week: string) => [week, week, week, week];

export const LONG_NAME = 'Practise the slow movement with the metronome before anything else';

/** The last finished week starts on `last`. */
export const keptSample = (last: string): Seed[] => [
  { type: 'objective', id: 'k-goal', fields: { title: 'Look after my back', state: 'active', order: 9 } },
  ...practiceSeeds(last, 'k-stretch', { title: 'Stretching', objective_id: 'k-goal', ...on(0, 1, 2, 3, 4, 5, 6) }, four('D......')),
  ...practiceSeeds(last, 'k-scales', { title: LONG_NAME, preferred_times: [420], ...on(1, 3) }, ['.D.K...', '.D.K...', '.D.K...', '.D.D...', '.K.K...', '.D.K...']),
  ...practiceSeeds(last, 'k-strength', { title: 'Strength', objective_id: 'k-goal', ...times(3) }, four('DDK....')),
  ...practiceSeeds(last, 'k-spanish', { title: 'Spanish conversation', ...times(2) }, ['S..D...', 'S..D...', 'S..S...', 'S..D...']),
  ...practiceSeeds(last, 'k-money', { title: 'Weekly money review', ...times(1) }, ['D......', '?......', '?......', '?......']),
  ...practiceSeeds(last, 'k-read', { title: 'Read before bed', ...on(0, 1, 2, 3, 4, 5, 6) }, ['DDDDDDK', 'DDDDDDK', 'DDDDDD?', 'DDDDDDS']),
  { type: 'practice', id: 'k-swim', fields: { title: 'Swim', state: 'paused', ...on(5) }, old: true },
];
