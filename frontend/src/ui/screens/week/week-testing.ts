// The week shared by Week's desktop tests (week.test.tsx) and Today's phone week (today/weekOnToday.test.tsx).
// Tests import this file; the app never does.

import { CALENDAR_ID, getRecord, updateSettings, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { instantAt } from '../../../core/time-testing';
import type { Harness, HarnessOptions } from '../../app/testing';

// The harness clock reads Monday, Nov 2 at 2pm in Chicago.
export const ZONE = 'America/Chicago';
export const MON = '2026-11-02';
export const TUE = '2026-11-03';
export const WED = '2026-11-04';
export const at = (time: string, date = MON) => instantAt(date, time, ZONE);

/** The week Week's tests use: closed overnight and on weekday working hours, with a block on Monday to Wednesday. */
export async function week(w: Writer) {
  await updateSettings(w, {
    availability: [
      { days: 'all', from: 22 * 60, to: 7 * 60, projects: true, one_offs: true },
      { days: 'weekdays', from: 9 * 60, to: 17 * 60, projects: true, one_offs: true },
    ],
  });
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Draft the summary', estimate_min: 120 }, 't1');
  await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 }, 't2');
  await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
  await w.create('time_block', { task_id: 't1', start: at('18:00', TUE), end: at('19:00', TUE), tz: ZONE }, 'b1');
  await w.create('time_block', { practice_id: 'pr', start: at('07:00', WED), end: at('07:30', WED), tz: ZONE }, 'b2');
  await w.create('time_block', { task_id: 't2', start: at('07:30'), end: at('08:30'), tz: ZONE }, 'b3');
  await w.create('calendar_source', { google_id: 'family', name: 'Family', mode: 'info' }, 'family');
  await w.create(
    'calendar',
    {
      connected: true,
      events: [
        { id: 'e1', calendar: 'work', title: 'Quiz night', start: at('18:30', TUE), end: at('19:30', TUE) },
        { id: 'e2', calendar: 'family', title: 'Street fair', start: at('12:00', '2026-11-05'), end: at('13:00', '2026-11-05') },
      ],
    },
    CALENDAR_ID,
  );
}

export const planned = (w: Writer) => w.create('week_plan', { week_start: '2026-11-02', finished_at: at('08:00', '2026-11-02') }, weekPlanId('2026-11-02'));

export const block = (id: string) => (t: { db: Parameters<typeof getRecord>[0] }) => getRecord(t.db, 'time_block', id);

// Wednesday at noon, after Monday's open evening went to a one off, with 5pm to 9:30pm today planned.
// From now on that leaves 5h today, 7h on Thursday and Friday and 15h each weekend day: 49h. Today's 4h 30m block and
// four piano sessions still to place take 6h 30m of it, so 42h 30m is free.
export const midweek = (open: (options: HarnessOptions) => Promise<Harness>, options: HarnessOptions = {}) =>
  open({
    now: '2026-11-04T18:00:00Z',
    ...options,
    seed: async (w) => {
      await w.create('time_block', { task_id: 't2', start: at('17:00'), end: at('22:00'), tz: ZONE }, 'b4');
      await w.create('time_block', { task_id: 't1', start: at('17:00', WED), end: at('21:30', WED), tz: ZONE }, 'b5');
      await options.seed?.(w);
    },
  });
