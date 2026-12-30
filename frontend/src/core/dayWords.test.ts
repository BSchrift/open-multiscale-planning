import { describe, expect, it } from 'vitest';
import type { DayListRow } from './dayList';
import { addTaskFor, dayListTitle, listCount, minutesSaid, noDaySaid, rowWords, timesSaid, weekSaid, whenWords } from './dayWords';
import type { Task } from './types';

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

  it("names its Add task by the day, said in full", () => {
    expect(addTaskFor(WED, WED)).toBe('Add task for today');
    expect(addTaskFor('2026-12-10', WED)).toBe('Add task for tomorrow');
    expect(addTaskFor('2026-12-11', WED)).toBe('Add task for Friday');
  });
});

describe('noDaySaid', () => {
  it("counts a week's tasks with no day, saying which week", () => {
    expect(noDaySaid(5, '2026-12-07', '2026-12-07')).toBe('No day yet, 5 tasks this week');
    expect(noDaySaid(1, '2026-12-14', '2026-12-07')).toBe('No day yet, 1 task next week');
    expect(weekSaid('2026-12-21', '2026-12-07')).toBe('the week of Dec 21');
  });
});

describe('rowWords', () => {
  it("shows a row's estimate, or its set time, and says it in words", () => {
    expect(rowWords(row({}, { estimate_min: 15 }), WED)).toEqual({ meta: '15m', said: '15 minutes', overdue: false, clock: false });
    expect(rowWords(row({}, { estimate_min: 90 }), WED)).toMatchObject({ meta: '1h 30m', said: '1 hour 30 minutes' });
    expect(rowWords(row({}, { estimate_min: 15, time: 600, schedule: { type: 'once', from: WED } }), WED)).toMatchObject({ meta: '10am', said: 'at 10am' });
    expect(rowWords(row(), WED)).toEqual({ meta: '', said: '', overdue: false, clock: false });
  });

  it('says its times in words, and leaves the rest', () => {
    expect(['45m', '1h', '2h 30m', '1h of 3h left', 'Not done Nov 1', 'usually 7am'].map(timesSaid)).toEqual(['45 minutes', '1 hour', '2 hours 30 minutes', '1 hour of 3 hours left', 'Not done Nov 1', 'usually 7am']);
  });

  it('says where a leftover is from, when a deadline is due, and the days of a run', () => {
    expect(rowWords(row({ reason: 'carried', day: '2026-12-07' }), WED)).toMatchObject({ meta: 'From Mon', said: 'carried from Monday' });
    expect(rowWords(row({ reason: 'deadline', day: WED }), WED)).toMatchObject({ meta: 'Due today', said: 'due today' });
    // Planned for the day, its estimate and then its deadline.
    expect(rowWords(row({ day: WED, due: '2026-12-11' }, { estimate_min: 20 }), WED)).toMatchObject({ meta: '20m · Due Fri', said: '20 minutes, due Friday' });
    expect(rowWords(row({ reason: 'carried', day: '2026-12-07', due: '2026-12-18' }), WED)).toMatchObject({ meta: 'From Mon · Due Dec 18', said: 'carried from Monday, due Friday Dec 18' });
    expect(rowWords(row({ reason: 'deadline', day: '2026-12-11' }), WED)).toMatchObject({ meta: 'Due Fri', said: 'due Friday' });
    // Only due, it says how long it takes, as doing it early depends on that.
    expect(rowWords(row({ reason: 'deadline', day: '2026-12-11' }, { estimate_min: 90 }), WED)).toMatchObject({ meta: '1h 30m · Due Fri', said: '1 hour 30 minutes, due Friday' });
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
    expect(listCount([])).toEqual({ shown: '', said: 'no tasks' });
  });

  it('counts the time left on a task worked on, rather than its estimate', () => {
    expect(listCount([row({}, { estimate_min: 60, remaining_min: 20 })])).toMatchObject({ shown: '1 · 20m' });
  });
});

describe('minutesSaid', () => {
  it('says minutes and hours in words', () => {
    expect(minutesSaid(1)).toBe('1 minute');
    expect(minutesSaid(60)).toBe('1 hour');
    expect(minutesSaid(150)).toBe('2 hours 30 minutes');
  });
});

describe('whenWords', () => {
  const once = (from: string, to?: string) => ({ schedule: { type: 'once' as const, from, ...(to ? { to } : {}) } });
  it("says a task's day: today, tomorrow, a weekday this week, else the date", () => {
    expect(whenWords(once(WED), WED)).toEqual({ shown: 'Today', said: 'today', clock: false });
    expect(whenWords(once('2026-12-10'), WED)).toEqual({ shown: 'Tomorrow', said: 'tomorrow', clock: false });
    expect(whenWords(once('2026-12-11'), WED)).toEqual({ shown: 'Fri', said: 'Friday', clock: false });
    expect(whenWords(once('2026-12-18'), WED)).toEqual({ shown: 'Fri Dec 18', said: 'Friday Dec 18', clock: false });
    expect(whenWords(once('2026-12-07'), WED)).toEqual({ shown: 'Mon Dec 7', said: 'Monday Dec 7', clock: false });
  });

  it('says a run of days, a deadline and a time range', () => {
    expect(whenWords(once(WED, '2026-12-11'), WED)).toMatchObject({ shown: 'Today to Fri', said: 'today to Friday' });
    expect(whenWords({ ...once('2026-12-11'), deadline: true }, WED)).toMatchObject({ shown: 'Due Fri', said: 'due Friday' });
    expect(whenWords({ ...once(WED), deadline: true }, WED)).toMatchObject({ shown: 'Due today', said: 'due today' });
    // A plan and a deadline, each said.
    const both = (from: string, due: string) => whenWords({ ...once(due), deadline: true, planned_for: { from } }, WED);
    expect(both('2026-12-10', '2026-12-11')).toMatchObject({ shown: 'Tomorrow, due Fri', said: 'tomorrow, due Friday' });
    expect(both(WED, '2026-12-18')).toMatchObject({ shown: 'Today, due Dec 18', said: 'today, due Friday Dec 18' });
    expect(both(WED, '2026-12-10')).toMatchObject({ shown: 'Today, due tomorrow' });
    expect(whenWords({ ...once(WED), between_from: 900, between_to: 1020 }, WED)).toEqual({ shown: 'Today, 3pm to 5pm', said: 'today, between 3pm and 5pm', clock: true });
    expect(whenWords({ ...once('2026-12-11'), between_to: 960 }, WED)).toMatchObject({ shown: 'Fri, before 4pm', clock: true });
  });

  it('says nothing for no day or a repeat', () => {
    expect(whenWords({}, WED)).toBeNull();
    expect(whenWords({ schedule: { type: 'recurring', every: 1, unit: 'week', anchor: WED } }, WED)).toBeNull();
  });
});
