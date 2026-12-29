import { describe, expect, it } from 'vitest';
import { isDay, isTime } from '../../../core/dates';
import { firstDue, hasOneDate, sameSchedule, validateSchedule } from '../../../core/schedule';
import { anySchedule, dayIn, goodRule, tokenRule } from '../../../test/fuzz-time';
import type { Task, TaskSchedule } from '../../../core/types';
import { anyText, fc, fuzz, jsonValue } from '../../../test/fuzz';
import { draftOf, draftProblem, draftSchedule, oneOffFields, repeatOf, repeatPatch, REPEATS, scheduleProblem } from './draft';
import type { OneOffDraft, RuleDay } from './draft';

const TODAY = '2026-12-12';
const RULE_DAYS: RuleDay[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU', 'weekday', 'day'];
const day = dayIn(1990, 2100);
const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 })).map(([h, m]) => `${pad(h)}:${pad(m)}`);

/** What the form can hold: each choice as its controls offer it. */
const formDraft: fc.Arbitrary<OneOffDraft> = fc
  .record({
    title: fc.constantFrom('Renew passport', 'Pay rent'),
    type: fc.constantFrom('once', 'recurring', 'float', 'window', 'seasonal', 'rule'),
    from: fc.option(day, { nil: '' }),
    length: fc.option(fc.integer({ min: 0, max: 30 }), { nil: null }),
    ranged: fc.boolean(),
    unit: fc.constantFrom('day', 'week', 'month', 'year'),
    starts: day,
    days: fc.option(fc.subarray([0, 1, 2, 3, 4, 5, 6], { minLength: 1 }), { nil: null }),
    weeks: fc.integer({ min: 1, max: 52 }),
    window: fc.tuple(fc.integer({ min: 1, max: 24 }), fc.integer({ min: 1, max: 24 })),
    months: fc.subarray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], { minLength: 1 }),
    rulePos: fc.constantFrom(1, 2, 3, 4, -1),
    ruleDay: fc.constantFrom(...RULE_DAYS),
    ruleOf: fc.constantFrom('month', 'quarter', 'year'),
    estimate: fc.integer({ min: 0, max: 600 }),
    time: fc.oneof(fc.constant(''), hhmm),
    deadline: fc.boolean(),
    tod: fc.constantFrom('none', 'between', 'at'),
    betweenFrom: fc.oneof(fc.constant(''), hhmm),
    betweenTo: fc.oneof(fc.constant(''), hhmm),
  })
  .map(({ length, window: [a, b], ...d }) => {
    const to = d.from && length !== null ? new Date(Date.parse(d.from) + length * 86_400_000).toISOString().slice(0, 10) : '';
    return { ...d, to, winMin: Math.min(a, b), winMax: Math.max(a, b) } as OneOffDraft;
  });

/** A saved one off, as sync hands it over, tagged with whether its rule, if any, is one that matches some day. */
const savedTask = fc
  .tuple(
    fc.oneof(
      { weight: 4, arbitrary: anySchedule(goodRule).map((s) => [s, true] as const) },
      { weight: 2, arbitrary: anySchedule(tokenRule).map((s) => [s, false] as const) },
      { weight: 1, arbitrary: fc.constantFrom<unknown>({ type: 'seasonal' }, { type: 'seasonal', months: 3 }, { type: 'seasonal', months: '3' }, { type: 'bogus' }).map((s) => [s as TaskSchedule, true] as const) },
    ),
    fc.oneof(fc.integer({ min: 0, max: 1439 }), jsonValue),
    fc.option(fc.integer({ min: 0, max: 600 }), { nil: null }),
    fc.option(anyText(), { nil: null }),
  )
  .map(([[schedule, terminates], time, estimate_min, notes]) => [{ id: 't1', kind: 'one_off', title: 'Renew passport', schedule, time, estimate_min, notes } as unknown as Task, terminates] as const);

describe('the one off form', () => {
  it('O1: fills in from any saved one off, and the form can draw it', () => {
    const choices = REPEATS.map(([v]) => v);
    fuzz(
      savedTask,
      ([t]) => {
        const d = draftOf(t, TODAY);
        draftSchedule(d);
        scheduleProblem(d);
        draftProblem(d);
        hasOneDate(draftSchedule(d));
        expect(choices).toContain(repeatOf(d));
        expect({ ...d, ...repeatPatch(repeatOf(d)) }).toEqual(d);
        expect(RULE_DAYS).toContain(d.ruleDay);
        expect(Number.isInteger(d.rulePos) && (d.rulePos as number) !== 0 && Math.abs(d.rulePos) <= 366).toBe(true);
        expect(d.time).toMatch(/^(\d\d:\d\d)?$/);
      },
      { runs: 200 },
    );
  });

  it('O2: a schedule from the form comes back the same', () => {
    fuzz(
      formDraft.filter((d) => scheduleProblem(d) === null),
      (d) => {
        const s = draftSchedule(d);
        const back = draftOf({ id: 't1', kind: 'one_off', title: d.title, schedule: s } as Task, TODAY);
        expect(sameSchedule(draftSchedule(back), s)).toBe(true);
      },
    );
  });

  it('O3: nothing broken is saved', () => {
    const KEYS = ['type', 'from', 'to', 'ranged', 'unit', 'starts', 'days', 'weeks', 'winMin', 'winMax', 'months', 'rulePos', 'ruleDay', 'ruleOf'] as const;
    fuzz(savedTask, formDraft, fc.subarray([...KEYS]), ([t, terminates], form, keys) => {
      const d = { ...draftOf(t, TODAY), ...Object.fromEntries(keys.map((k) => [k, form[k]])) } as OneOffDraft;
      if (scheduleProblem(d) !== null) return;
      const s = draftSchedule(d);
      if (s.type === 'rule') expect(s.rrule).not.toMatch(/NaN/);
      if (s.type === 'rule' && !terminates && !keys.includes('rulePos')) return;
      const due = firstDue(s, TODAY);
      expect(due === null || isDay(due)).toBe(true);
      if (due && s.type !== 'once' && s.type !== 'float') expect(due >= TODAY).toBe(true);
    });
  });

  it('O4: a typed time is a time of day, on one date only, once Set time is chosen', () => {
    const timeText = fc.oneof(
      hhmm,
      hhmm.map((t) => `${t}:30`),
      fc.constantFrom('7', '', '25:00', '-1:-30', '7:5', '12:60'),
      anyText({ maxLength: 8 }),
    );
    fuzz(
      formDraft.filter((d) => scheduleProblem(d) === null),
      timeText,
      (form, time) => {
        const d = { ...form, time };
        const r = oneOffFields(d, TODAY).time;
        expect(r === null || r === undefined || isTime(r)).toBe(true);
        if (!hasOneDate(draftSchedule(d)) || d.tod !== 'at') expect(r).toBeNull();
        else if (/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) expect(r).toBe(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
      },
      { runs: 200 },
    );
  });

  it('O5: a saved time of day comes back as it was', () => {
    fuzz(
      savedTask.filter(([t]) => validateSchedule(t.schedule!) === null && hasOneDate(t.schedule!)),
      fc.integer({ min: 0, max: 1439 }),
      ([t], time) => {
        expect(oneOffFields(draftOf({ ...t, time }, TODAY), TODAY).time).toBe(time);
      },
      { runs: 200 },
    );
  });

  it('O6: a title is saved trimmed, and never blank', () => {
    fuzz(
      formDraft,
      anyText(),
      (form, title) => {
        const d = { ...form, title };
        if (draftProblem(d) !== null) return;
        const saved = oneOffFields(d, TODAY).title;
        expect(saved).toBe(title.trim());
        expect(saved).not.toBe('');
      },
      { runs: 200 },
    );
  });

  it('O7: a valid schedule stays valid through the form', () => {
    fuzz(
      savedTask.filter(([t]) => validateSchedule(t.schedule!) === null),
      ([t]) => {
        expect(validateSchedule(draftSchedule(draftOf(t, TODAY)))).toBeNull();
      },
      { runs: 200 },
    );
  });

  it('fixed one offs', () => {
    const task = (schedule: unknown, fields: object = {}) => ({ id: 't1', kind: 'one_off', title: 'Renew passport', schedule, ...fields }) as Task;
    const undated = (schedule: unknown) => {
      const d = draftOf(task(schedule), TODAY);
      expect(d.type).toBe('once');
      expect(d.from).toBe('');
      expect(draftSchedule(d)).toEqual({ type: 'once', from: null, to: null });
    };
    // Each once saved a rule with NaN in it, gave no draft at all, or threw as the form opened.
    undated({ type: 'rule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=abc', anchor: TODAY });
    undated({ type: 'bogus' });
    undated({ type: 'seasonal' });
    undated({ type: 'rule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=0', anchor: TODAY });
    // Found at nightly scale: rrule read the second BYMONTHDAY and the form the first, 0.
    undated({ type: 'rule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=0;BYMONTHDAY=1,15', anchor: TODAY });
    // Also found there: the 9th Monday of a week or year is no Monday of a month; the nearest is the 5th.
    const ninth = draftOf(task({ type: 'rule', rrule: 'FREQ=WEEKLY;BYDAY=+9MO', anchor: TODAY }), TODAY);
    expect([ninth.rulePos, scheduleProblem(ninth)]).toEqual([5, null]);
    // A time that isn't a time of day once read as '-1:-30' and saved as -90; '7' as NaN.
    expect(draftOf(task(null, { time: -30 }), TODAY).time).toBe('');
    expect(oneOffFields({ ...draftOf(task({ type: 'once', from: TODAY }), TODAY), time: '7' }, TODAY).time).toBeNull();
    // A list reads as its first value, as the form offers one.
    const list = draftOf(task({ type: 'rule', rrule: 'FREQ=MONTHLY;BYMONTHDAY=1,15', anchor: TODAY }), TODAY);
    expect([list.rulePos, scheduleProblem(list)]).toEqual([1, null]);
    expect(draftSchedule(list)).toMatchObject({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1' });
    const setpos = draftOf(task({ type: 'rule', rrule: 'FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1,-1', anchor: TODAY }), TODAY);
    expect([setpos.rulePos, scheduleProblem(setpos)]).toEqual([1, null]);
  });
});
