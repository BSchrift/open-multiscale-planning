// What Today reads for a day: a block running past midnight is on both days it touches, as Week draws it.

import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { localToInstant } from '../../../core/dates';
import { openDb } from '../../../core/db';
import { transact } from '../../../core/records';
import { nodeSqliteDriver } from '../../../platform/node-sqlite';
import { loadWeek } from '../week/data';
import { dayOfWeek, loadToday } from './data';

const ZONE = 'America/Chicago';
const MON = '2026-11-02';
const TUE = '2026-11-03';
const at = (date: string, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return localToInstant(date, h! * 60 + m!, ZONE);
};

// Monday evening's block, and one from 11:15pm Monday to 1:15am Tuesday.
async function seeded(now: string) {
  const clock = fixedClock(now, ZONE);
  const db = await openDb(nodeSqliteDriver());
  await transact(db, clock, async (w) => {
    await w.create('task', { kind: 'project', project_id: 'p', title: 'Write the report', estimate_min: 180 }, 't1');
    await w.create('time_block', { task_id: 't1', start: at(MON, '20:00'), end: at(MON, '21:00'), tz: ZONE }, 'evening');
    await w.create('time_block', { task_id: 't1', start: at(MON, '23:15'), end: at(TUE, '01:15'), tz: ZONE, started_at: at(MON, '23:15') }, 'late');
  });
  return { db, clock };
}

const ids = (blocks: { id: string }[]) => blocks.map((b) => b.id);

describe('a block running past midnight', () => {
  it("is on Today's timeline the day it starts and the day it ends", async () => {
    const before = await seeded(at(MON, '23:30'));
    expect(ids((await loadToday(before.db, before.clock)).blocks)).toEqual(['evening', 'late']);
    const after = await seeded(at(TUE, '00:30'));
    expect(ids((await loadToday(after.db, after.clock)).blocks)).toEqual(['late']);
  });

  it("is on both days the phone's Today draws from the week", async () => {
    const { db, clock } = await seeded(at(MON, '14:00'));
    const week = await loadWeek(db, clock, MON);
    expect(ids(dayOfWeek(week, MON, ZONE).blocks)).toEqual(['evening', 'late']);
    expect(ids(dayOfWeek(week, TUE, ZONE).blocks)).toEqual(['late']);
  });
});
