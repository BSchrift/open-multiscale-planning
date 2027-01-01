// Practices with weeks behind them, for the tests of the screens that say how each is going. Tests import this file; the
// app never does.

import { addDays, localToInstant } from '../../../core/dates';
import { outcomeId, practiceSessionId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Fields, LocalDate, Practice } from '../../../core/types';
import { EVERY_DAY, LA, on, times, WEEKS } from '../../../test/kept-world';

const LOGGED = { D: 45, S: 20, K: 0 } as const;

/**
 * A practice there for a long time, and its sessions in the weeks to Nov 9, as test/kept-world writes them: D did it, S
 * some, K skipped, ? no answer. `now` is the week after, which Nov 18 is in. `last` is the last of the weeks, where it isn't
 * Nov 9. The lowest clock stands for long ago.
 */
export async function practice(w: Writer, id: string, fields: Partial<Practice>, weeks: readonly string[], now?: string, last: LocalDate = WEEKS.at(-1)!) {
  await w.automatic.create('practice', { title: id, state: 'active', ...fields } as Fields<'practice'>, id);
  for (const [i, days] of [...weeks, ...(now ? [now] : [])].entries()) {
    for (const [d, mark] of [...days].entries()) {
      if (mark === '.') continue;
      const date = addDays(last, 7 * (i - weeks.length + 1) + d);
      const block = practiceSessionId(id, date);
      await w.create('time_block', { practice_id: id, start: localToInstant(date, 540, LA), end: localToInstant(date, 585, LA), tz: LA }, block);
      if (mark !== '?') await w.create('block_outcome', { result: mark === 'K' ? 'not' : 'done', logged_min: LOGGED[mark as keyof typeof LOGGED], answered_at: localToInstant(date, 585, LA) }, outcomeId(block));
    }
  }
}
export const rep = (week: string) => Array<string>(4).fill(week);
export const STRENGTH = (w: Writer) => practice(w, 'Strength', { ...times(3), objective_id: 'fit' }, rep('DDK....'));
export const SCALES = (w: Writer) => practice(w, 'Scales', { ...on(1, 3), preferred_times: [540] }, ['.D.K...', '.D.K...', '.D.K...', '.D.D...', '.K.K...', '.D.K...']);
export const READ = (w: Writer) => practice(w, 'Read', EVERY_DAY, ['DDDDDDK', 'DDDDDDK', 'DDDDDD?', 'DDDDDDS']);
export const MONEY = (w: Writer) => practice(w, 'Money', { title: 'Money review', ...times(1) }, ['D......', '?......', '?......', '?......']);
export async function some(w: Writer) {
  await w.create('objective', { title: 'Keep fit', state: 'active' }, 'fit');
  await STRENGTH(w);
  await SCALES(w);
  await READ(w);
  await MONEY(w);
  await practice(w, 'Stretch', EVERY_DAY, rep('D......'));
  await practice(w, 'Swim', { ...on(5), state: 'paused' }, []);
}
