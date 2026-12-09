// The One offs aim counts one offs only, on Week, Pick tasks and Review alike, as Pick's suggestions do. Planning
// tasks and Inbox tasks have no project either, but their time isn't one offs'.

import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { openDb } from '../../../core/db';
import { transact, updateSettings } from '../../../core/records';
import { ONE_OFFS_BUCKET } from '../../../core/types';
import { nodeSqliteDriver } from '../../../platform/node-sqlite';
import { loadWeek, weekModel as weekView } from '../week/data';
import { loadPlanning, weekModel } from './model';
import { seedWeek } from './testing';

const NOW = '2026-11-02T20:00:00Z';
const WEEK = '2026-11-02';

/** A One offs aim of 1h, with 1h30m of one offs on Wednesday, then an hour of planning and an hour of an Inbox task. */
async function open() {
  const clock = fixedClock(NOW, 'America/Chicago');
  const db = await openDb(nodeSqliteDriver());
  await transact(db, clock, async (w) => {
    await seedWeek(w);
    await updateSettings(w, { one_offs_weekly_aim: 60 });
    await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'] }, 'plan');
    await w.create('task', { kind: 'inbox', title: 'Call the plumber' }, 'call');
    const blocks = [
      ['o2', '15:00', '16:00'],
      ['o1', '16:00', '16:30'],
      ['plan', '17:00', '18:00'],
      ['call', '19:00', '20:00'],
    ];
    for (const [task, start, end] of blocks) {
      await w.create('time_block', { task_id: task, start: `2026-11-04T${start}:00Z`, end: `2026-11-04T${end}:00Z`, tz: 'America/Chicago' });
    }
  });
  return { db, clock };
}

describe('the One offs aim', () => {
  it('counts only one offs on Pick tasks and on Review', async () => {
    const { db, clock } = await open();
    const m = weekModel(await loadPlanning(db, clock, WEEK), clock);
    const oneOffs = (got: Record<string, number>) => m.aimRows(got).find((r) => r.bucket === ONE_OFFS_BUCKET)!.got;
    expect(oneOffs(m.planned)).toBe(90);
    expect(oneOffs(m.placedBy)).toBe(90);
  });

  it('counts only one offs on Week, so planning and Inbox time never crowd out projects', async () => {
    const { db, clock } = await open();
    const view = weekView(await loadWeek(db, clock, WEEK), clock);
    expect(view.alerts.find((a) => a.title === 'One offs are crowding out projects')!.text).toBe(
      "They're 30m over their aim while 2 projects are short.",
    );
  });
});
