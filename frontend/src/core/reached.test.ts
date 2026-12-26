import { beforeEach, describe, expect, it } from 'vitest';
import { openTestDb } from '../platform/node-sqlite';
import { fixedClock, formatClock } from './clock';
import type { Db } from './db';
import { reached } from './reached';
import { applyRemote, transact } from './records';
import type { Writer } from './records';

const clock = fixedClock('2026-11-04T12:00:00Z');
const firsts = () => performance.getEntriesByName('app.task.first', 'mark').length;
const add = (db: Db, title: string) => transact(db, clock, (w) => w.create('task', { kind: 'inbox', title }));

beforeEach(() => performance.clearMarks());

describe('the first task', () => {
  it('is reached once, by the first task saved here, and never again', async () => {
    const db = await openTestDb();
    const id = await add(db, 'Paint the fence');
    expect(firsts()).toBe(1);
    await add(db, 'Call the bank');
    // Deleted, as Undo leaves it, it was still the first.
    await transact(db, clock, (w) => w.delete('task', id));
    await add(db, 'Buy stamps');
    expect(firsts()).toBe(1);
  });

  it('is neither a planning task nor a record of another kind', async () => {
    const db = await openTestDb();
    await transact(db, clock, async (w: Writer) => {
      await w.automatic.create('task', { kind: 'planning', title: 'Plan the week of Nov 9' }, 'planning:week:2026-11-09');
      await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 16' }, 'planning:week:2026-11-16');
      await w.create('objective', { title: 'Learn to bake bread', state: 'active' });
    });
    expect(firsts()).toBe(0);
    await add(db, 'Paint the fence');
    expect(firsts()).toBe(1);
  });

  it('is not one another device added, nor the next one here after it', async () => {
    const db = await openTestDb();
    const theirs = formatClock({ wall: clock.now(), counter: 0, device: 'd-other' });
    await applyRemote(db, [{ id: 'elsewhere', type: 'task', fields: { kind: { v: 'inbox', c: theirs }, title: { v: 'Call the bank', c: theirs } } }]);
    expect(firsts()).toBe(0);
    await add(db, 'Paint the fence');
    expect(firsts()).toBe(0);
  });

  it('waits for the save, and is not reached by one that fails', async () => {
    const db = await openTestDb();
    await expect(
      transact(db, clock, async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Paint the fence' });
        expect(firsts()).toBe(0);
        throw new Error('disk full');
      }),
    ).rejects.toThrow('disk full');
    expect(firsts()).toBe(0);
  });
});

it('a milestone is a mark of its own name, holding nothing else', () => {
  reached('app.week.planned');
  expect(performance.getEntriesByName('app.week.planned')).toMatchObject([{ entryType: 'mark', detail: null }]);
});
