import { beforeEach, describe, expect, it } from 'vitest';
import { backlogId } from './backlog';
import { fixedClock, formatClock } from './clock';
import type { Db } from './db';
import { applyRemote, transact } from './records';
import type { Writer } from './records';
import { marks, matcher, readQuery, searchList, words } from './search';
import type { Group } from './search';
import { openTestDb } from '../platform/node-sqlite';

const clock = fixedClock('2026-12-10T15:00:00Z');
const other = (n: number) => formatClock({ wall: Date.parse('2026-12-10T16:00:00Z'), counter: n, device: 'other' });

describe('the matcher', () => {
  it('ignores case and accents', () => {
    expect(matcher('emile').test(['Call Émile'])).toBe(true);
    expect(matcher('CAFÉ').test(['the cafe on the corner'])).toBe(true);
  });

  it('matches each word at the start of a word, in any of the texts', () => {
    expect(matcher('fen').test(['Fix the fence'])).toBe(true);
    expect(matcher('fen').test(['An offense'])).toBe(false);
    expect(matcher('fence cedar').test(['Fix the fence', 'Cedar posts, 6 ft'])).toBe(true);
    expect(matcher('fence pine').test(['Fix the fence', 'Cedar posts'])).toBe(false);
    // Punctuation splits words, as spaces do.
    expect(matcher('ft').test(['Cedar, 6-ft posts'])).toBe(true);
  });

  it('matches anywhere in scripts written without spaces', () => {
    expect(matcher('会議').test(['明日の会議資料'])).toBe(true);
    expect(matcher('資料').test(['明日の会議資料'])).toBe(true);
  });

  it('reads a #word for a known tag as that tag, and any other as a word', () => {
    expect(readQuery('#errands stamps', ['errands'])).toEqual({ tags: ['errands'], words: ['stamps'] });
    expect(readQuery('C# #region', ['errands'])).toEqual({ tags: [], words: ['c', 'region'] });
    const m = matcher('#errands stamps', ['errands']);
    expect(m.test(['Buy stamps'], ['errands'])).toBe(true);
    expect(m.test(['Buy stamps'], ['work'])).toBe(false);
    expect(m.test(['Buy milk'], ['errands'])).toBe(false);
    // The tag alone lists everything that has it.
    expect(matcher('#errands', ['errands']).test(['Buy milk'], ['errands'])).toBe(true);
  });

  it("finds a word in an item's tags", () => {
    expect(matcher('err').test(['Buy stamps'], ['errands'])).toBe(true);
    expect(matcher('#err', ['errands']).test(['Buy stamps'], ['errands'])).toBe(true);
  });

  it('matches everything when nothing is typed', () => {
    expect(matcher('  ').empty).toBe(true);
    expect(matcher('  ').test(['Anything'])).toBe(true);
    expect(matcher('#errands', ['errands']).empty).toBe(false);
  });

  it('marks where each word matched in the text as written', () => {
    expect(marks('Call Émile about the fence', readQuery('emi fen'))).toEqual([
      [5, 8],
      [21, 24],
    ]);
    // A word's start only, and each place it starts.
    expect(marks('offense, fence, Fence', readQuery('fen'))).toEqual([
      [9, 12],
      [16, 19],
    ]);
    expect(marks('明日の会議資料', readQuery('会議'))).toEqual([[3, 5]]);
  });

  it("finds a note's words in its title and description, as Notes searches", () => {
    const notes = [
      { title: 'Émile’s café', body: null },
      { title: 'Bike tyres', body: '700x28c, 85 psi' },
      { title: 'Gate code', body: 'Ask EMILE for the new one' },
    ];
    const find = (q: string) => notes.filter((n) => matcher(q).test([n.title, n.body])).map((n) => n.title);
    expect(find('emile')).toEqual(['Émile’s café', 'Gate code']);
    expect(find('CAFE')).toEqual(['Émile’s café']);
    expect(find('85 PSI')).toEqual(['Bike tyres']);
    expect(find('  ')).toEqual(['Émile’s café', 'Bike tyres', 'Gate code']);
    expect(find('nothing')).toEqual([]);
    expect(marks('Cafe or CAFÉ', readQuery('café'))).toEqual([
      [0, 4],
      [8, 12],
    ]);
    // Accents typed as separate marks, as NFD text has them.
    expect(marks('E\u0301mile', readQuery('emile'))).toEqual([[0, 6]]);
    expect(marks('Bike', readQuery(''))).toEqual([]);
  });

  it('keeps a text as its folded words', () => {
    expect(words('Émile’s café, 6-ft')).toBe(' emile s cafe 6 ft');
    expect(words(null)).toBe('');
  });
});

describe('the search list', () => {
  let db: Db;
  const write = (fn: (w: Writer) => Promise<unknown>) => transact(db, clock, fn);
  const ids = (groups: Group[]) => groups.map((g) => [g.kind, g.hits.map((h) => h.id)]);

  beforeEach(async () => {
    db = await openTestDb();
    await write(async (w) => {
      await w.create('objective', { title: 'New fence', state: 'active', order: 1 }, 'goal');
      await w.create('project', { title: 'Garden', state: 'active', start: '2026-12-01', end: '2027-03-01', weekly_aim: 60 }, 'garden');
      await w.create('task', { kind: 'project', project_id: 'garden', title: 'Buy the posts', notes: 'Cedar, 6 ft, the treated ones' }, 'posts');
      await w.create('task', { kind: 'one_off', title: 'Fix the fence', next_due: '2026-12-12' }, 'fix');
      await w.create('task', { kind: 'inbox', title: 'Fence paint', tags: ['errands'] }, 'paint');
      await w.create('task', { kind: 'one_off', title: 'Fence quote', done_at: '2025-06-14T10:00:00Z' }, 'quote');
      await w.create('task', { kind: 'one_off', title: 'Fence permit', cancelled_at: '2025-10-02T10:00:00Z' }, 'permit');
      await w.create('task', { kind: 'planning', title: 'Plan the fence week' }, 'planning');
      await w.create('memo', { title: 'Gate code', body: 'The fence shop said 4471', saved_on: '2026-11-03' }, 'note:gate');
      await w.create('memo', { title: 'Fence shop', body: 'Open till 5', saved_on: '2026-11-20' }, 'note:shop');
    });
  });

  it('finds open tasks, then notes, then done ones, by any word, leaving planning tasks out', async () => {
    const list = searchList(db);
    await list.ready();
    expect(ids(list.find('fence'))).toEqual([
      ['task', ['paint', 'fix']],
      ['note', ['note:shop', 'note:gate']],
      ['done', ['permit', 'quote']],
    ]);
    expect(ids(list.find('cedar'))).toEqual([['task', ['posts']]]);
    // By its home's name.
    expect(ids(list.find('garden'))).toEqual([['task', ['posts']]]);
    expect(list.find('xq')).toEqual([]);
    expect(list.find('')).toEqual([]);
  });

  it("says each hit's state, day and whether its title holds every word", async () => {
    const list = searchList(db);
    await list.ready();
    const [tasks, , done] = list.find('fence');
    expect(tasks!.hits.map((h) => [h.id, h.state, h.day, h.inTitle])).toEqual([
      ['paint', 'inbox', null, true],
      ['fix', 'open', '2026-12-12', true],
    ]);
    expect(done!.hits.map((h) => [h.state, h.day])).toEqual([
      ['cancelled', '2025-10-02T10:00:00Z'],
      ['done', '2025-06-14T10:00:00Z'],
    ]);
    expect(list.find('cedar')[0]!.hits[0]!.inTitle).toBe(false);
  });

  it('ranks every word in the title first, then a title starting so, then tags, then the rest', async () => {
    await write(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Order stain', notes: 'for the fence' }, 'stain');
      await w.create('task', { kind: 'one_off', title: 'Call Sam', tags: ['fences'] }, 'sam');
      await w.create('task', { kind: 'one_off', title: 'The fence gate latch' }, 'latch');
    });
    const list = searchList(db);
    await list.ready();
    // Fence paint starts with it; Fix the fence and the latch only have it; Call Sam by a tag; the stain by its description.
    expect(list.find('fence')[0]!.hits.map((h) => h.id)).toEqual(['paint', 'fix', 'latch', 'sam', 'stain']);
    expect(list.find('fence gate')[0]!.hits.map((h) => h.id)).toEqual(['latch']);
  });

  it('narrows to a known #tag', async () => {
    const list = searchList(db);
    await list.ready();
    expect(ids(list.find('#errands', ['errands']))).toEqual([['task', ['paint']]]);
    expect(ids(list.find('#errands fence', ['errands']))).toEqual([['task', ['paint']]]);
    expect(list.find('#errands quote', ['errands'])).toEqual([]);
  });

  it('lists the places given after the rest, and first when a name starts with what was typed', async () => {
    const list = searchList(db);
    await list.ready();
    const places = [
      { id: 'goal', type: 'objective' as const, title: 'New fence' },
      { id: 'garden', type: 'project' as const, title: 'Garden' },
    ];
    expect(ids(list.find('fence', [], places)).map(([kind]) => kind)).toEqual(['task', 'note', 'done', 'place']);
    expect(ids(list.find('new fence', [], places))).toEqual([['place', ['goal']]]);
    expect(ids(list.find('gard', [], places))).toEqual([
      ['place', ['garden']],
      ['task', ['posts']],
    ]);
  });

  it("finds a repeat's finishes in Done by the task's words, newest first", async () => {
    await write(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Water the fence hedge', schedule: { type: 'float', every: 1, unit: 'week' } }, 'hedge');
      await w.create('task_completion', { task_id: 'hedge', done_at: '2026-11-01T10:00:00Z' }, 'hedge:1');
      await w.create('task_completion', { task_id: 'hedge', done_at: '2026-11-08T10:00:00Z' }, 'hedge:2');
    });
    const list = searchList(db);
    await list.ready();
    const hits = list.find('hedge');
    expect(ids(hits)).toEqual([
      ['task', ['hedge']],
      ['done', ['hedge:2', 'hedge:1']],
    ]);
    expect(hits[1]!.hits[0]!.of).toBe('hedge');
    await write((w) => w.set('task', 'hedge', { title: 'Trim the box' }));
    await list.ready();
    expect(list.find('hedge')).toEqual([]);
    expect(ids(list.find('box'))).toEqual([
      ['task', ['hedge']],
      ['done', ['hedge:2', 'hedge:1']],
    ]);
  });

  it('lists a ticked one-time task once, from the task, not again from its completion', async () => {
    // Ticking a one off writes done_at on the task and a completion: one finish, one row.
    await write(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Repair the fence', done_at: '2026-11-02T10:00:00Z' }, 'repair');
      await w.create('task_completion', { task_id: 'repair', done_at: '2026-11-02T10:00:00Z' }, 'repair:1');
    });
    const list = searchList(db);
    await list.ready();
    expect(ids(list.find('repair'))).toEqual([['done', ['repair']]]);
  });

  it('holds a change for a reader that heard of it before the list did', async () => {
    // A screen's query was there first when the list is first built by it, so it hears of each change first.
    let seen: Promise<unknown> | undefined;
    const stop = db.subscribe(() => (seen = searchList(db).ready().then(() => ids(searchList(db).find('hinges')))));
    await searchList(db).ready();
    await write((w) => w.create('task', { kind: 'one_off', title: 'Oil the hinges' }, 'hinges'));
    stop();
    expect(await seen).toEqual([['task', ['hinges']]]);
  });

  it('finds a task made a moment ago, and lets go of one deleted, reading only the records named', async () => {
    const list = searchList(db);
    await list.ready();
    const reads = spyReads(db);
    await write(async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Fence stain' }, 'new');
      await w.delete('task', 'fix');
    });
    await list.ready();
    expect(list.find('fence')[0]!.hits.map((h) => h.id)).toEqual(['paint', 'new']);
    expect(reads()).toEqual(['searchChanged']);
  });

  it('patches the records a sync page names, and a renamed home', async () => {
    const list = searchList(db);
    await list.ready();
    await applyRemote(db, [
      { type: 'task', id: 'posts', fields: { notes: { v: 'Larch this time', c: other(1) } } },
      { type: 'project', id: 'garden', fields: { title: { v: 'Allotment', c: other(1) } } },
    ]);
    await list.ready();
    expect(list.find('cedar')).toEqual([]);
    expect(ids(list.find('larch'))).toEqual([['task', ['posts']]]);
    expect(list.find('garden')).toEqual([]);
    expect(ids(list.find('allot'))).toEqual([['task', ['posts']]]);
  });

  it("names a goal's backlog by its goal", async () => {
    await write(async (w) => {
      await w.create('project', { title: 'New fence, No project', state: 'active', start: '2026-12-01', end: '2027-12-01', weekly_aim: 0 }, backlogId('goal'));
      await w.create('task', { kind: 'project', project_id: backlogId('goal'), title: 'Ask the neighbours' }, 'ask');
    });
    const list = searchList(db);
    await list.ready();
    expect(ids(list.find('new fence neighbours'))).toEqual([['task', ['ask']]]);
  });

  it("doesn't refresh while a first sync is landing, and reads everything once when it ends", async () => {
    const list = searchList(db);
    await list.ready();
    const reads = spyReads(db);
    await applyRemote(db, [{ type: 'task', id: 'p1', fields: { kind: { v: 'inbox', c: other(1) }, title: { v: 'Fence wire', c: other(1) } } }], { landing: true });
    await list.ready();
    expect(list.find('wire')).toEqual([]);
    expect(reads()).toEqual([]);
    await applyRemote(db, [{ type: 'task', id: 'p2', fields: { kind: { v: 'inbox', c: other(2) }, title: { v: 'Fence nails', c: other(2) } } }]);
    await list.ready();
    expect(list.find('wire nails')).toEqual([]);
    expect(ids(list.find('wire'))).toEqual([['task', ['p1']]]);
    expect(ids(list.find('nails'))).toEqual([['task', ['p2']]]);
    expect(reads()).toEqual(['searchList']);
  });

  it('reads everything again after a change that names no records, and nothing after one that names none changed', async () => {
    const list = searchList(db);
    await list.ready();
    const reads = spyReads(db);
    db.notifyChanged({ source: 'remote', ids: [] });
    await list.ready();
    expect(reads()).toEqual([]);
    db.notifyChanged({ source: 'remote' });
    await list.ready();
    expect(reads()).toEqual(['searchList']);
  });

  it("reads nothing for a sync's status change, which ends a first sync's landing", async () => {
    const list = searchList(db);
    await list.ready();
    const reads = spyReads(db);
    db.notifyChanged({ source: 'status' });
    await list.ready();
    expect(reads()).toEqual([]);
    // A landing whose last page brought nothing new ends with the sync's status, and then everything is read once.
    await applyRemote(db, [{ type: 'task', id: 'p1', fields: { kind: { v: 'inbox', c: other(1) }, title: { v: 'Fence wire', c: other(1) } } }], { landing: true });
    await list.ready();
    expect(list.find('wire')).toEqual([]);
    db.notifyChanged({ source: 'status' });
    await list.ready();
    expect(ids(list.find('wire'))).toEqual([['task', ['p1']]]);
    expect(reads()).toEqual(['searchList']);
  });

  it('runs one refresh at a time', async () => {
    const list = searchList(db);
    const reads = spyReads(db);
    await Promise.all([list.ready(), list.ready(), list.ready()]);
    expect(reads()).toEqual(['searchList']);
  });

  it('builds again after being dropped', async () => {
    const list = searchList(db);
    await list.ready();
    list.drop();
    expect(list.find('fence')).toEqual([]);
    await list.ready();
    expect(list.find('fence')).not.toEqual([]);
    expect(searchList(db)).toBe(list);
  });
});

/** Which of the search list's reads ran since, by name. */
function spyReads(db: Db): () => string[] {
  const seen: string[] = [];
  const all = db.all.bind(db);
  db.all = ((sql: string, params?: Record<string, unknown>) => {
    if (sql.includes("'$.deleted_at') AS fields")) seen.push(sql.includes('json_each(:ids)') ? 'searchChanged' : 'searchList');
    return all(sql, params as never);
  }) as Db['all'];
  return () => seen.splice(0);
}
