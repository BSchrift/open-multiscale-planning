import { describe, expect, it } from 'vitest';
import { moveBlock, skipPractice, skipSession } from './blocks';
import { fixedClock } from './clock';
import { addDays, localToInstant } from './dates';
import { keepAsIs } from './kept';
import { EVERY_DAY, LA, on, times, WEEKS, world } from '../test/kept-world';
import type { Answer } from '../test/kept-world';
import type { Suggestion } from './keptSuggest';
import { applyPlanChange } from './plan';
import { practiceSessionId } from './records';
import { addAwayDates } from './setTimes';
import type { LocalDate, Practice } from './types';

const AT = (time: number): Partial<Practice> => ({ preferred_times: [time] });
const rep = (week: string, n = 4) => Array<string>(n).fill(week);
type Options = NonNullable<Parameters<typeof world>[2]>;
const suggested = async (fields: Partial<Practice>, weeks: string[], options: Options = {}): Promise<Suggestion | null> => (await (await world(fields, weeks, options)).kept()).suggestion;
/** 3 a week, always 2 done and one skipped: a count that's always under. */
const UNDER: Suggestion = { rule: 'under', plan: 3, average: 2, days: [0, 1, 2] };
const TWO_OF_THREE = rep('DDK....');

describe('a day nearly always missed', () => {
  const TUE_THU = { ...on(1, 3), ...AT(540) };
  // Thursday missed five of the last six, and Tuesday done five of six.
  const SIX = ['.D.K...', '.D.K...', '.D.K...', '.D.D...', '.K.K...', '.D.K...'];

  it('says how often, of the last six', async () => {
    expect(await suggested(TUE_THU, SIX)).toEqual({ rule: 'day', day: 3, missed: 5, known: 6 });
    expect(await suggested(TUE_THU, ['.D.K...', '.D.K...', ...SIX])).toEqual({ rule: 'day', day: 3, missed: 5, known: 6 });
    // Of eight, only the last six count: missed four of those.
    expect((await suggested(TUE_THU, ['.D.K...', '.D.K...', '.D.K...', '.D.K...', '.D.K...', '.D.K...', '.D.D...', '.D.D...']))?.rule).not.toBe('day');
  });

  it('needs five known, four in five missed, and the other days mostly done', async () => {
    expect((await suggested(TUE_THU, rep('.D.K...', 4), { added: '2026-10-19T12:00:00Z' }))?.rule).toBe('under');
    expect((await suggested(TUE_THU, ['.D.K...', '.D.K...', '.D.D...', '.D.D...', '.D.K...', '.K.K...']))?.rule).not.toBe('day');
    expect((await suggested(TUE_THU, ['.K.K...', '.K.K...', '.D.K...', '.D.K...', '.K.K...', '.D.K...']))?.rule).not.toBe('day');
    // A session with no answer isn't known.
    expect((await suggested(TUE_THU, ['.D.?...', '.D.?...', '.D.K...', '.D.K...', '.D.K...', '.D.K...']))?.rule).not.toBe('day');
  });

  it('goes by the day a session was set for: Thursday’s done on Friday is no missed Thursday', async () => {
    const t = await world(TUE_THU, ['.D.D...', '.D.D...', '.D.D...', '.K.D...', '.K.D...', '.K.D...']);
    for (let i = 0; i < 6; i++) {
      const thursday = addDays('2026-10-08', 7 * i);
      await t.run((w) => moveBlock(w, practiceSessionId('p', thursday), { start: localToInstant(addDays(thursday, 1), 540, LA), end: localToInstant(addDays(thursday, 1), 585, LA) }));
    }
    expect((await t.kept()).suggestion?.rule).not.toBe('day');
  });

  it('and one set for Thursday, moved to Friday and skipped there, is a missed Thursday', async () => {
    const t = await world(TUE_THU, SIX);
    for (const thursday of ['2026-10-08', '2026-10-15', '2026-10-22'] as LocalDate[]) {
      await t.run((w) => moveBlock(w, practiceSessionId('p', thursday), { start: localToInstant(addDays(thursday, 1), 540, LA), end: localToInstant(addDays(thursday, 1), 585, LA) }));
    }
    expect((await t.kept()).suggestion).toEqual({ rule: 'day', day: 3, missed: 5, known: 6 });
  });

  it('counts one skipped ahead or never given a time as missed, and nothing from a day away', async () => {
    const t = await world(TUE_THU, ['.D.....', '.D.....', '.D.....', '.D.....', '.D.....', '.K.....']);
    await t.run((w) => skipSession(w, '2026-11-09', 'p', '2026-11-12', true));
    expect((await t.kept()).suggestion).toEqual({ rule: 'day', day: 3, missed: 6, known: 6 });
    for (const day of ['2026-10-08', '2026-10-15'] as LocalDate[]) await t.run((w) => addAwayDates(w, day, day, t.clock));
    expect((await t.kept()).suggestion?.rule).not.toBe('day');
  });

  it('counts this week’s once it has been answered, since that’s the last one', async () => {
    // Now is Wednesday Nov 18. Tuesday missed five of the six before this week's.
    const TUESDAYS = ['.K.D...', '.K.D...', '.K.D...', '.D.D...', '.K.K...', '.K.D...'];
    const week = async (answer: Answer | null) => {
      const t = await world(TUE_THU, TUESDAYS);
      await t.run((w) => t.session(w, '2026-11-17', answer));
      return (await t.kept()).suggestion;
    };
    expect(await week({ result: 'not', logged_min: 0 })).toEqual({ rule: 'day', day: 1, missed: 5, known: 6 });
    expect((await week({ result: 'done', logged_min: 45 }))?.rule).not.toBe('day');
    // With no answer, and before its day, it says nothing.
    expect(await week(null)).toEqual({ rule: 'day', day: 1, missed: 5, known: 6 });
  });

  it('works for a practice of one day', async () => {
    expect(await suggested({ ...on(4), ...AT(540) }, ['....K..', '....K..', '....K..', '....K..', '....K..', '....K..'])).toEqual({ rule: 'day', day: 4, missed: 6, known: 6 });
  });
});

describe('done at another hour', () => {
  const EVENING = { ...times(2), ...AT(19 * 60) };
  // Six done and two skipped.
  const WEEKS_6 = ['D..D...', 'D..D...', 'D..K...', 'D..K...'];

  it('offers the hour it starts at, to the quarter', async () => {
    expect(await suggested(EVENING, WEEKS_6, { at: 20 * 60 + 33 })).toEqual({ rule: 'hour', to: 20 * 60 + 30, from: 19 * 60 });
    // An hour off is off, and 59 minutes isn't.
    expect(await suggested(EVENING, WEEKS_6, { at: 20 * 60 })).toEqual({ rule: 'hour', to: 20 * 60, from: 19 * 60 });
    expect((await suggested(EVENING, WEEKS_6, { at: 19 * 60 + 59 }))?.rule).not.toBe('hour');
    expect((await suggested({ ...times(2) }, WEEKS_6, { at: 20 * 60 }))?.rule).not.toBe('hour');
  });

  it('goes by when it was started, needs four of the last six, and those within an hour and a half of each other', async () => {
    const starts = async (minutes: number[]) => {
      const t = await world(EVENING, WEEKS_6, { at: 19 * 60 });
      const done = ['2026-10-19', '2026-10-22', '2026-10-26', '2026-10-29', '2026-11-02', '2026-11-09'];
      await t.run(async (w) => {
        for (const [i, m] of minutes.entries()) await w.set('time_block', practiceSessionId('p', done[i]!), { started_at: localToInstant(done[i]!, m, LA) });
      });
      return (await t.kept()).suggestion;
    };
    expect(await starts([1140, 1140, 1230, 1235, 1240, 1250])).toEqual({ rule: 'hour', to: 1230, from: 1140 });
    expect(await starts([1230, 1140, 1140, 1235, 1240, 1250])).toEqual({ rule: 'hour', to: 1230, from: 1140 });
    expect((await starts([1140, 1140, 1140, 1235, 1240, 1250]))?.rule).not.toBe('hour');
    expect((await starts([1140, 1140, 1200, 1230, 1260, 1291]))?.rule).not.toBe('hour');
    // One far off beside four together changes nothing.
    expect(await starts([1140, 600, 1230, 1235, 1240, 1250])).toEqual({ rule: 'hour', to: 1230, from: 1140 });
  });

  it('leaves alone the days with a time of their own', async () => {
    const own = { ...EVENING, day_times: [1230, null, null, 1230, null, null, null] };
    expect((await suggested(own, WEEKS_6, { at: 1230 }))?.rule).not.toBe('hour');
  });
});

describe('never given a time', () => {
  it('comes before almost nothing: every day, 20 of 28 with no time', async () => {
    expect(await suggested(EVERY_DAY, rep('D.D....'))).toEqual({ rule: 'untimed', untimed: 20, want: 28, set: false, at: 9 * 60, days: [0, 1, 2, 3, 4, 5, 6] });
    expect((await suggested(EVERY_DAY, rep('D......')))?.rule).toBe('untimed');
  });

  it('offers 7am with fewer than three done, and a count’s days are the ones done most', async () => {
    expect(await suggested(times(3), [])).toEqual({ rule: 'untimed', untimed: 12, want: 12, set: false, at: 7 * 60, days: [0, 1, 2] });
    expect(await suggested(times(3), rep('...D...'), { at: 1111 })).toEqual({ rule: 'untimed', untimed: 8, want: 12, set: false, at: 1110, days: [0, 1, 3] });
  });

  it('says its time was taken where it has one', async () => {
    expect(await suggested({ ...EVERY_DAY, ...AT(420) }, rep('D.D....'), { at: 420 })).toMatchObject({ rule: 'untimed', untimed: 20, set: true });
  });

  it('needs four, and half of what was wanted, and none skipped ahead', async () => {
    expect((await suggested(times(1), ['', '', '', 'K......']))?.rule).toBe('little');
    expect((await suggested(times(1), []))?.rule).toBe('untimed');
    // 4 of 9 is under half.
    expect((await suggested(times(3), ['', 'DKK....', 'DK.....', '.......'], { added: '2026-10-26T12:00:00Z' }))?.rule).not.toBe('untimed');
    const t = await world(times(3), ['D......', 'D......', 'D......', 'D......']);
    expect((await t.kept()).suggestion?.rule).toBe('untimed');
    for (const week of WEEKS.slice(1)) await t.run((w) => skipPractice(w, week, 'p', true, t.clock));
    expect((await t.kept()).suggestion?.rule).not.toBe('untimed');
  });
});

describe('cut short', () => {
  it('offers the middle of what was logged, to five minutes', async () => {
    const t = { ...times(2) };
    expect(await suggested(t, ['S..D...', 'S..D...', 'S..D...', 'S..S...'], { some: 24 })).toEqual({ rule: 'short', short: 5, sessions: 8, to: 25 });
    expect(await suggested(t, rep('S..S...'), { some: 1 })).toMatchObject({ rule: 'short', to: 5 });
  });

  it('needs four, and half of the sessions', async () => {
    expect((await suggested(times(2), ['S..K...', 'S..K...', 'S..K...', 'D..K...']))?.rule).not.toBe('short');
    // Four of nine.
    expect((await suggested(times(4), ['SKD.D..', 'SKD.K..', 'SKD.K..', 'SKD.K..']))?.rule).not.toBe('short');
  });

  it('never offers the length it is already', async () => {
    expect((await suggested({ per: 'week', sessions: 2, target_min: 10 }, rep('S..S...'), { some: 1 }))?.rule).not.toBe('short');
  });

  it('says nothing of 40 minutes of 45, which is done', async () => {
    const t = await world(times(3), rep('S.S.S..'), { some: 40 });
    expect(await t.kept()).toMatchObject({ verdict: 'kept', done: 12, suggestion: null });
  });
});

describe('almost nothing', () => {
  it('offers the average, once a week at least, or a pause', async () => {
    expect(await suggested(times(3), ['DKK....', 'KKK....', 'KKK....', 'KKD....'])).toEqual({ rule: 'little', sessions: 2, want: 12, to: 1 });
    expect(await suggested(times(4), ['DDKK...', 'KKKK...', 'KKKK...', 'DDKK...'])).toEqual({ rule: 'little', sessions: 4, want: 16, to: 1 });
    // Once a week already.
    expect(await suggested(times(1), ['K......', 'K......', 'K......', 'D......'])).toEqual({ rule: 'little', sessions: 1, want: 4, to: null });
  });

  it('is a quarter at most', async () => {
    expect((await suggested(times(3), ['DKK....', 'DKK....', 'KKK....', 'KKD....']))?.rule).toBe('little');
    expect((await suggested(times(3), ['DKK....', 'DKK....', 'KKK....', 'KDD....']))?.rule).toBe('under');
  });
});

describe('always under', () => {
  it('offers the average of a count, and set days', async () => {
    expect(await suggested(times(3), rep('D..D..K'))).toEqual({ rule: 'under', plan: 3, average: 2, days: [0, 1, 3] });
    // Four a week, done 1, 1, 3 and 3 times: two, not one.
    expect(await suggested(times(4), ['DKKK...', 'DKKK...', 'DDDK...', 'DDDK...'])).toMatchObject({ rule: 'under', plan: 4, average: 2 });
  });

  it('keeps the set days done most, ties to the earlier day', async () => {
    expect(await suggested(on(0, 1, 2, 3, 4), ['DKDKD..', 'DKDKD..', 'KDDKD..', 'DKDDK..'])).toEqual({ rule: 'under', plan: 5, average: 3, days: [0, 2, 4] });
    expect(await suggested(on(0, 1, 2, 3), ['DDKK...', 'KKDD...', 'DDKK...', 'KKDD...'])).toMatchObject({ rule: 'under', days: [0, 1] });
  });

  it('is under in every week, or all but one', async () => {
    expect(await suggested(times(4), ['DDKK...', 'DDDD...', 'DDKK...', 'DDKK...'])).toMatchObject({ rule: 'under', average: 3 });
    expect(await suggested(times(4), ['DDKK...', 'DDDD...', 'DDDD...', 'DKKK...'])).toBeNull();
  });
});

describe('ready for the old plan', () => {
  const lowered = (at: string): Options => ({ past: (t) => t.change(at, times(2)) });
  it('offers it after four weeks done in full', async () => {
    expect(await suggested(times(3), rep('D..D...'), lowered('2026-10-19T16:00:00Z'))).toEqual({ rule: 'back', now: 2, to: 3 });
  });

  it('needs all four since, each in full, and a count that was higher', async () => {
    expect(await suggested(times(3), ['D.D.D..', 'D..D...', 'D..D...', 'D..D...'], lowered('2026-10-26T16:00:00Z'))).toBeNull();
    expect(await suggested(times(3), ['D..D...', 'D..K...', 'D..D...', 'D..D...'], lowered('2026-10-19T16:00:00Z'))).toBeNull();
    expect(await suggested(times(1), rep('D..D...'), lowered('2026-10-19T16:00:00Z'))).toBeNull();
    expect(await suggested(on(0, 1, 2), rep('D..D...'), { past: (t) => t.change('2026-10-19T16:00:00Z', { ...times(2), days: undefined }) })).toBeNull();
    expect(await suggested(times(2), rep('D..D...'))).toBeNull();
  });
});

describe('a suggestion waits', () => {
  const since = async (past: Options['past']) => suggested(times(3), TWO_OF_THREE, { past });

  it('for three counted weeks since a change of days, count, length or time, a resume, or Keep it as it is', async () => {
    expect(await since(undefined)).toEqual(UNDER);
    const waits: Record<string, (at: string) => NonNullable<Options['past']>> = {
      count: (at) => async (t) => {
        await t.change('2026-08-10T16:00:00Z', times(4));
        await t.change(at, times(3));
      },
      length: (at) => (t) => t.change(at, { target_min: 120 }),
      time: (at) => (t) => t.change(at, AT(540)),
      'a day’s own time': (at) => (t) => t.change(at, { day_times: [540, null, null, null, null, null, null] }),
      resume: (at) => async (t) => {
        await t.pause('2026-08-10T16:00:00Z');
        await t.resume(at);
      },
      'Keep it as it is': (at) => (t) => t.runAt(at, (w) => keepAsIs(w, 'p', fixedClock(at, LA))),
    };
    for (const [name, past] of Object.entries(waits)) {
      // Three weeks since a change on Oct 26 or before it, two since one on Oct 27.
      expect(await since(past('2026-10-26T16:00:00Z')), name).toMatchObject({ rule: 'under' });
      expect(await since(past('2026-10-27T16:00:00Z')), name).toBeNull();
    }
  });

  it('and not after a new name, or a change of count or a Keep it as it is undone', async () => {
    expect(await since((t) => t.change('2026-11-10T16:00:00Z', { title: 'Lift' }))).toEqual(UNDER);
    const undone = (act: (t: Parameters<NonNullable<Options['past']>>[0]) => ReturnType<typeof t.change>) =>
      since(async (t) => {
        const undo = await act(t);
        await t.runAt('2026-11-11T16:00:00Z', (w) => applyPlanChange(w, undo));
      });
    expect(await undone((t) => t.change('2026-11-10T16:00:00Z', times(2)))).toEqual(UNDER);
    expect(await undone((t) => t.pause('2026-11-10T16:00:00Z'))).toEqual(UNDER);
    expect(await undone((t) => t.runAt('2026-11-10T16:00:00Z', (w) => keepAsIs(w, 'p', fixedClock('2026-11-10T16:00:00Z', LA))))).toEqual(UNDER);
  });

  it('and says nothing with no verdict', async () => {
    const t = await world(times(3), TWO_OF_THREE);
    await t.pause('2026-11-18T20:00:00Z');
    expect((await t.kept()).suggestion).toBeNull();
    expect(await suggested(times(1), ['D......', '?......', '?......', '?......'])).toBeNull();
  });
});
