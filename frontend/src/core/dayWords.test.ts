import { describe, expect, it } from 'vitest';
import type { DayListRow } from './dayList';
import { dayListTitle, listCount, oneOffLine, rowWords, taskWhen, whenWords } from './dayWords';
import type { Task, TaskSchedule } from './types';
import { dayWords, spokenMinutes } from './dates';

const WED = '2026-12-09';
const row = (extra: Partial<DayListRow> = {}, task: Partial<Task> = {}): DayListRow => ({
  task: { id: 't', kind: 'one_off', title: 'Buy stamps', ...task },
  reason: 'own',
  day: WED,
  done: false,
  ...extra,
});

describe('dayListTitle', () => {
  it('names the list for today, tomorrow, or the day', () => {
    expect(dayListTitle(WED, WED)).toBe('For today');
    expect(dayListTitle('2026-12-10', WED)).toBe('For tomorrow');
    expect(dayListTitle('2026-12-11', WED)).toBe('For Fri');
  });
});

describe('rowWords', () => {
  it("shows a row's estimate, or its set time, and says it in words", () => {
    expect(rowWords(row({}, { estimate_min: 15 }), WED)).toEqual({ meta: '15m', said: '15 minutes', overdue: false, clock: false });
    expect(rowWords(row({}, { estimate_min: 90 }), WED)).toMatchObject({ meta: '1h 30m', said: '1 hour 30 minutes' });
    expect(rowWords(row({}, { estimate_min: 15, time: 600 }), WED)).toMatchObject({ meta: '10am', said: 'at 10am' });
    expect(rowWords(row(), WED)).toEqual({ meta: '', said: '', overdue: false, clock: false });
  });

  it('says where a leftover is from, when a deadline is due, and the days of a run', () => {
    expect(rowWords(row({ reason: 'carried', day: '2026-12-07' }), WED)).toMatchObject({ meta: 'From Mon', said: 'carried from Monday' });
    expect(rowWords(row({ reason: 'deadline', day: WED }), WED)).toMatchObject({ meta: 'Due today', said: 'due today' });
    expect(rowWords(row({ reason: 'deadline', day: '2026-12-11' }), WED)).toMatchObject({ meta: 'Due Fri', said: 'due Friday' });
    expect(rowWords(row({ reason: 'run', from: '2026-12-08', day: '2026-12-10' }), WED)).toMatchObject({ meta: 'Tue to Thu', said: 'any day Tuesday to Thursday' });
  });

  it("shows a time range's hours by the clock, with one end alone as before or after", () => {
    expect(rowWords(row({ reason: 'range', between: { from: 900, to: 1020 } }), WED)).toEqual({ meta: '3pm to 5pm', said: 'between 3pm and 5pm', overdue: false, clock: true });
    expect(rowWords(row({ reason: 'range', between: { from: null, to: 960 } }), WED)).toMatchObject({ meta: 'Before 4pm', said: 'before 4pm' });
    expect(rowWords(row({ reason: 'range', between: { from: 840, to: null } }), WED)).toMatchObject({ meta: 'After 2pm', said: 'after 2pm' });
  });

  it('shows Overdue, and says what it was due by', () => {
    expect(rowWords(row({ reason: 'overdue', day: '2026-12-08', between: { from: 900, to: 1020 } }), WED)).toEqual({
      meta: 'Overdue',
      said: 'overdue, was due Tuesday between 3pm and 5pm',
      overdue: true,
      clock: false,
    });
    expect(rowWords(row({ reason: 'overdue', day: '2026-12-08' }), WED)).toMatchObject({ said: 'overdue, was due Tuesday' });
    expect(rowWords(row({ reason: 'overdue', day: WED, between: { from: 600, to: 660 } }), WED)).toMatchObject({ said: 'overdue, was due today between 10am and 11am' });
  });
});

describe('listCount', () => {
  it('counts the open rows and the time they add up to, with a plus when some have no estimate', () => {
    const rows = [row({}, { estimate_min: 15 }), row({}, { estimate_min: 45 }), row(), row(), row({ done: true }, { estimate_min: 30 })];
    expect(listCount(rows)).toEqual({ shown: '4 · 1h+', said: '4 tasks, 1 hour, 2 not estimated' });
    expect(listCount([row({}, { estimate_min: 15 })])).toEqual({ shown: '1 · 15m', said: '1 task, 15 minutes' });
    expect(listCount([row()])).toEqual({ shown: '1', said: '1 task, not estimated' });
    expect(listCount([row({ done: true })])).toEqual({ shown: '1 done', said: '1 done' });
  });

  it('counts the time left on a task worked on, rather than its estimate', () => {
    expect(listCount([row({}, { estimate_min: 60, remaining_min: 20 })])).toMatchObject({ shown: '1 · 20m' });
  });
});

describe('spokenMinutes', () => {
  it('says minutes and hours in words', () => {
    expect(spokenMinutes(1)).toBe('1 minute');
    expect(spokenMinutes(60)).toBe('1 hour');
    expect(spokenMinutes(150)).toBe('2 hours 30 minutes');
  });
});

describe('whenWords', () => {
  const once = (from: string, to?: string) => ({ schedule: { type: 'once' as const, from, ...(to ? { to } : {}) } });
  it("says a task's day: today, tomorrow, a weekday this week, else the date", () => {
    expect(whenWords(once(WED), WED)).toEqual({ shown: 'Today', said: 'today', clock: false });
    expect(whenWords(once('2026-12-10'), WED)).toEqual({ shown: 'Tomorrow', said: 'tomorrow', clock: false });
    expect(whenWords(once('2026-12-11'), WED)).toEqual({ shown: 'Fri', said: 'Friday', clock: false });
    expect(whenWords(once('2026-12-18'), WED)).toEqual({ shown: 'Fri Dec 18', said: 'Friday, December 18', clock: false });
    expect(whenWords(once('2026-12-07'), WED)).toEqual({ shown: 'Mon Dec 7', said: 'Monday, December 7', clock: false });
  });

  it('says a run of days, a deadline and a time range', () => {
    expect(whenWords(once(WED, '2026-12-11'), WED)).toMatchObject({ shown: 'Today to Fri', said: 'today to Friday' });
    expect(whenWords({ ...once('2026-12-11'), deadline: true }, WED)).toMatchObject({ shown: 'Due Fri', said: 'due Friday' });
    expect(whenWords({ ...once(WED), deadline: true }, WED)).toMatchObject({ shown: 'Due today', said: 'due today' });
    expect(whenWords({ ...once(WED), between_from: 900, between_to: 1020 }, WED)).toEqual({ shown: 'Today, 3pm to 5pm', said: 'today, between 3pm and 5pm', clock: true });
    expect(whenWords({ ...once('2026-12-11'), between_to: 960 }, WED)).toMatchObject({ shown: 'Fri, before 4pm', clock: true });
  });

  it('says nothing for no day or a repeat', () => {
    expect(whenWords({}, WED)).toBeNull();
    expect(whenWords({ schedule: { type: 'recurring', every: 1, unit: 'week', anchor: WED } }, WED)).toBeNull();
  });
});

describe('dayWords', () => {
  it('says a day as a row does, and in full words aloud', () => {
    expect(dayWords(WED, WED)).toEqual({ shown: 'Today', said: 'today' });
    expect(dayWords('2026-12-15', WED)).toEqual({ shown: 'Tue', said: 'Tuesday' });
    expect(dayWords('2027-03-01', WED)).toEqual({ shown: 'Mon Mar 1, 2027', said: 'Monday, March 1, 2027' });
  });
});

describe('oneOffLine', () => {
  const t = (schedule: TaskSchedule | null, extra: Partial<Task> = {}): Task => ({ id: 't', kind: 'one_off', title: 'Pay the gas bill', schedule, ...extra });
  const line = (task: Task, checked = false) => oneOffLine({ task, checked }, WED);

  it("says a one-time task's day as the Inbox does, its hours, a deadline and its estimate", () => {
    expect(line(t({ type: 'once' }))).toMatchObject({ day: null, shown: 'No date', said: 'No date', overdue: false });
    expect(line(t({ type: 'once', from: '2026-12-11' }, { deadline: true, estimate_min: 10 }))).toMatchObject({
      day: { shown: 'Due Fri', said: 'due Friday' },
      rest: { shown: '10m', said: '10 minutes' },
      shown: 'Due Fri, 10m',
      said: 'due Friday, 10 minutes',
    });
    expect(line(t({ type: 'once', from: '2026-12-11' }, { between_from: 840, between_to: 960 })).shown).toBe('Fri, 2pm to 4pm');
    expect(line(t({ type: 'once', from: WED }, { time: 900 })).shown).toBe('Today, 3pm');
    expect(line(t({ type: 'once', from: '2026-12-21', to: '2026-12-23' }, { estimate_min: 90 })).shown).toBe('Mon Dec 21 to Wed Dec 23, 1h 30m');
  });

  it('marks a past day Overdue', () => {
    expect(line(t({ type: 'once', from: '2026-12-07' }, { estimate_min: 15 }))).toMatchObject({ shown: 'Mon Dec 7, 15m', overdue: true });
    expect(line(t({ type: 'once', from: '2026-12-07' }), true).overdue).toBe(false);
  });

  it("says a repeat's next day, dropping next for today and tomorrow", () => {
    const daily: TaskSchedule = { type: 'recurring', every: 1, unit: 'day', anchor: '2026-11-01' };
    const weekly: TaskSchedule = { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-05' };
    const monthly: TaskSchedule = { type: 'recurring', every: 1, unit: 'month', anchor: '2026-11-01' };
    expect(line(t(daily, { next_due: WED })).shown).toBe('Daily, today');
    expect(line(t(daily, { next_due: '2026-12-10' })).shown).toBe('Daily, tomorrow');
    expect(line(t(weekly, { next_due: '2026-12-10', estimate_min: 60 })).shown).toBe('Weekly, tomorrow, 1h');
    expect(line(t(weekly, { next_due: '2026-12-11' })).shown).toBe('Weekly, next Fri');
    expect(line(t(monthly, { next_due: '2027-01-01' })).shown).toBe('Monthly on the 1st, next Fri Jan 1, 2027');
    expect(line(t(monthly, { next_due: '2027-01-01' })).said).toBe('Monthly on the 1st, next Friday, January 1, 2027');
    expect(line(t({ type: 'float', every: 6, unit: 'week' }, { next_due: '2026-12-11' })).shown).toBe('6 weeks after last done, next about Fri');
    expect(line(t({ type: 'float', every: 6, unit: 'week' })).shown).toBe('6 weeks after last done, next after first done');
    expect(line(t({ type: 'seasonal', months: [4, 10] }, { next_due: '2027-04-01' })).shown).toBe('In April and October, next in April');
    expect(line(t(weekly, { next_due: '2026-12-17' }), true).shown).toBe('Done today, next Thu Dec 17');
    expect(line(t({ type: 'rule', rrule: 'FREQ=MONTHLY;COUNT=1', anchor: '2026-01-01' })).shown).toBe('Every month for 1 time, no more dates');
  });

  it('says a ticked one-time task is done today', () => {
    expect(line(t({ type: 'once', from: WED }, { estimate_min: 30 }), true)).toMatchObject({ day: null, shown: 'Done today' });
  });
});

describe('taskWhen', () => {
  it("says a one-time task's day or a repeat's next, and nothing with no day", () => {
    const t = (extra: Partial<Task>): Task => ({ id: 't', kind: 'one_off', title: 'Paint the fence', ...extra });
    expect(taskWhen(t({ schedule: { type: 'once', from: '2026-12-09' }, deadline: true }), '2026-12-07')).toEqual({ shown: 'Due Wed', said: 'due Wednesday' });
    expect(taskWhen(t({ schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-05' }, next_due: '2026-12-10' }), '2026-12-07')).toEqual({ shown: 'Weekly, next Thu', said: 'Weekly, next Thursday' });
    expect(taskWhen(t({ schedule: { type: 'once' } }), '2026-12-07')).toBeNull();
    expect(taskWhen(t({}), '2026-12-07')).toBeNull();
  });
});
