import { describe, expect, it } from 'vitest';
import { ensureBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import { transact } from '../../../core/records';
import { openTestDb } from '../../../platform/node-sqlite';
import { loadWeek, weekModel } from './data';

const NOW = '2026-11-02T20:00:00Z';

describe('Week with Later', () => {
  it('offers no task set to Later to add to the week, a one off or a backlog task', async () => {
    const clock = fixedClock(NOW, 'America/Chicago');
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
      const backlog = await ensureBacklog(w, 'g1', clock);
      await w.create('task', { kind: 'one_off', title: 'Tidy the shed', estimate_min: 30 }, 'shed');
      await w.create('task', { kind: 'one_off', title: 'Fix the fence', estimate_min: 60, later_on: '2026-10-20' }, 'fence');
      await w.create('task', { kind: 'project', project_id: backlog, title: 'Order rye flour', estimate_min: 15 }, 'flour');
      await w.create('task', { kind: 'project', project_id: backlog, title: 'Try a sourdough class', estimate_min: 120, later_on: '2026-10-20' }, 'class');
    });
    const offered = weekModel(await loadWeek(db, clock, '2026-11-02'), clock).addGroups.flatMap((g) => g.rows.map((r) => r.task.id));
    expect(offered).toEqual(expect.arrayContaining(['shed', 'flour']));
    expect(offered).not.toContain('fence');
    expect(offered).not.toContain('class');
  });
});
