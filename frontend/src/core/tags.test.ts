import { protocol } from '@multiscale/config';
import { describe, expect, it, vi } from 'vitest';
import { fixedClock, formatClock } from './clock';
import { META, setMeta } from './db';
import type { Db } from './db';
import { applyPlanChange } from './plan';
import { cachedTagList, SQL, tagList } from './queries';
import { applyRemote, getRecord, SETTINGS_ID, transact, updateSettings } from './records';
import { configureRetention } from './retention';
import { runSync } from './sync';
import { fakeSyncServer } from './sync-testing';
import { makeHome } from './tasks';
import { changeTagColours, colourOf, pickTagColour, hereCounts, matchesFilter, MAX_TAG_CHARS, MAX_TAG_COLOURS, MAX_TAGS, normalTag, pruneTagColours, retag, setTags, suggestTags, TAG_COLOURS, tagColour, tagsOf, tagsShown, tagWords, undoRetag } from './tags';
import type { Retagged, TagChange, TagFilter } from './tags';
import type { Settings } from './types';
import { parsePeriod } from '../../../config/retention';
import { openTestDb } from '../platform/node-sqlite';

const NOW = '2026-12-08T10:00:00Z';
const clock = fixedClock(NOW);
const other = (iso: string, device = 'phone') => formatClock({ wall: Date.parse(iso), counter: 0, device });
// An encrypted space's tags, as an app from before spaces would pull them.
const SEALED = 'e1.ZXJyYW5kcw';

describe('normalTag', () => {
  it('is a tag in its one form: without its #, lowercase, then composed', () => {
    expect(normalTag('#Errands')).toBe('errands');
    expect(normalTag('  errands ')).toBe('errands');
    // Lowercase first: İ lowercases to i and a combining dot, which stay as they are when composed.
    expect(normalTag('#İzmir')).toBe('i̇zmir');
    expect(normalTag('Émile')).toBe('émile');
    for (const typed of ['#İzmir', 'Émile', 'Q3_Review', 'かいもの']) expect(normalTag(normalTag(typed)!)).toBe(normalTag(typed));
  });

  it('keeps accents, so café and cafe are two tags', () => {
    expect(normalTag('Café')).toBe('café');
    expect(normalTag('cafe')).toBe('cafe');
    expect(normalTag('año')).not.toBe(normalTag('ano'));
  });

  it('takes a letter first, then letters, digits, marks, - and _', () => {
    for (const tag of ['errands', 'client-a', 'q3_review', 'かいもの', 'año', 'x']) expect(normalTag(tag)).toBe(tag);
    for (const text of ['2fa', '42', '-a', '_a', 'two words', 'a.b', 'a/b', 'a#b', '##errands', '', '#', 'tea☕']) expect(normalTag(text), text).toBeNull();
  });

  it('counts up to 32 characters as the server does, in code points', () => {
    expect(normalTag('a'.repeat(32))).toBe('a'.repeat(32));
    expect(normalTag('a'.repeat(33))).toBeNull();
    // Typed decomposed, 32 accented letters are 64 code points until composed.
    expect(normalTag('é'.repeat(32))).toBe('é'.repeat(32));
    // A letter beyond the first plane is one code point and two UTF-16 units.
    expect(normalTag('\u{10400}'.repeat(32))).toBe('\u{10428}'.repeat(32));
    expect(normalTag('\u{10400}'.repeat(33))).toBeNull();
  });
});

describe('tagsOf', () => {
  it('reads a list as stored, and anything else as no tags', () => {
    expect(tagsOf(['errands', 'home'])).toEqual(['errands', 'home']);
    // A later app's wider format shows, filters and survives as stored.
    expect(tagsOf(['2fa', 'Errands'])).toEqual(['2fa', 'Errands']);
    for (const value of [null, undefined, '', SEALED, 7, { errands: true }]) expect(tagsOf(value)).toEqual([]);
    expect(tagsOf(['errands', 7, null])).toEqual(['errands']);
  });

  it('never reads ciphertext as text, so no tag matches part of it', () => {
    expect(tagsOf('e1.errands').includes('errands')).toBe(false);
  });
});

describe('setTags', () => {
  async function item(tags?: unknown) {
    const db = await openTestDb();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Buy a bike lock', ...(tags === undefined ? {} : { tags: tags as string[] }) }, 't'));
    return {
      db,
      set: (change: TagChange) => transact(db, clock, (w) => setTags(w, 'task', 't', change)),
      tags: async () => (await getRecord(db, 'task', 't'))?.tags,
    };
  }
  const named = (n: number) => Array.from({ length: n }, (_, i) => `tag${i}`);

  it('adds each tag in its one form, once, at the end, and Undo puts back what was there', async () => {
    const { db, set, tags } = await item(['home']);
    const reverse = await set({ add: ['#Errands', 'errands', 'bikes', 'home'] });
    expect(await tags()).toEqual(['home', 'errands', 'bikes']);
    await transact(db, clock, (w) => applyPlanChange(w, reverse));
    expect(await tags()).toEqual(['home']);
  });

  it('adds to an item with none, and writes null, never an empty list, once the last goes', async () => {
    const { set, tags } = await item();
    await set({ add: ['errands'] });
    expect(await tags()).toEqual(['errands']);
    await set({ remove: ['#Errands'] });
    expect(await tags()).toBeNull();
  });

  it('takes up to 10, and refuses an 11th, writing nothing', async () => {
    const { set, tags } = await item(named(9));
    await set({ add: ['tag9'] });
    expect(await tags()).toEqual(named(10));
    await expect(set({ add: ['eleventh'] })).rejects.toThrow('10 tags is the most');
    // One it already has adds nothing, so it isn't refused.
    await set({ add: ['tag0'] });
    expect(await tags()).toEqual(named(10));
  });

  it('refuses what is not a tag', async () => {
    const { set, tags } = await item(['home']);
    await expect(set({ add: ['2fa'] })).rejects.toThrow();
    expect(await tags()).toEqual(['home']);
  });

  it("refuses to write over tags it can't read, such as an encrypted space's", async () => {
    const { set, tags } = await item(SEALED);
    await expect(set({ add: ['errands'] })).rejects.toThrow();
    await expect(set({ remove: ['errands'] })).rejects.toThrow();
    expect(await tags()).toBe(SEALED);
  });

  it("keeps what a later app stored that this one wouldn't write: a wider format, and more than 10", async () => {
    const twelve = ['2fa', ...named(11)];
    const { set, tags } = await item(twelve);
    await expect(set({ add: ['thirteenth'] })).rejects.toThrow('10 tags is the most');
    await set({ remove: ['tag3'] });
    expect(await tags()).toEqual(twelve.filter((t) => t !== 'tag3'));
    await set({ remove: ['2fa'] });
    expect(await tags()).toEqual(named(11).filter((t) => t !== 'tag3'));
  });
});

describe('what carries tags', () => {
  it('leaves them on an Inbox item Process makes a goal, project or practice, and gives what it made none', async () => {
    const db = await openTestDb();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Learn Japanese', tags: ['travel'] }, 'i'));
    const { made } = await transact(db, clock, (w) => makeHome(w, 'i', { kind: 'goal', title: 'Learn Japanese', keep: false }, clock));
    expect(await getRecord(db, 'task', 'i')).toMatchObject({ done_at: NOW, became: { type: 'objective', id: made.id }, tags: ['travel'] });
    expect(await getRecord(db, 'objective', made.id)).not.toHaveProperty('tags');
  });
});

describe("a tag's colour", () => {
  it('comes from its name, the same on every device and version', () => {
    // Pinned: the list's order and the hash never change once shipped, or every tag would change colour.
    expect(TAG_COLOURS).toEqual(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']);
    const pinned = {
      errands: 'yellow',
      home: 'purple',
      work: 'red',
      calls: 'purple',
      'client-a': 'red',
      urgent: 'red',
      recipes: 'teal',
      gifts: 'teal',
      café: 'orange',
      q3_review: 'purple',
      writing: 'pink',
      admin: 'teal',
      bikes: 'orange',
      'eng-standup': 'pink',
      sam: 'teal',
      émile: 'teal',
      año: 'orange',
      ano: 'green',
      reading: 'green',
      かいもの: 'pink',
    };
    expect(Object.fromEntries(Object.keys(pinned).map((name) => [name, tagColour(name)]))).toEqual(pinned);
    expect(tagColour('#Errands')).toBe('yellow');
  });

  it('is the one picked for it, when that is one of the eight, and otherwise from its name', () => {
    const colours = (tag_colours: unknown) => ({ tag_colours }) as Pick<Settings, 'tag_colours'>;
    expect(colourOf('errands', colours({ errands: 'blue' }))).toBe('blue');
    expect(colourOf('errands', colours({ home: 'blue' }))).toBe('yellow');
    // A colour from a later app with more of them shows as automatic, and stays stored.
    expect(colourOf('errands', colours({ errands: 'magenta' }))).toBe('yellow');
    for (const value of [null, undefined, SEALED, ['blue']]) expect(colourOf('errands', colours(value))).toBe('yellow');
    expect(colourOf('constructor', colours({}))).toBe(tagColour('constructor'));
  });
});

describe('picking a colour', () => {
  async function tagged(colours?: Record<string, unknown> | string) {
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Post office', tags: ['town', 'errands'] });
      if (colours !== undefined) await updateSettings(w, { tag_colours: colours as Settings['tag_colours'] });
    });
    return {
      pick: (tag: string, colour: (typeof TAG_COLOURS)[number]) => transact(db, clock, (w) => pickTagColour(w, tag, colour)),
      colours: async () => (await getRecord(db, 'settings', SETTINGS_ID))?.tag_colours,
    };
  }

  it("stores a colour picked for a tag, and nothing for its name's own colour, which needs none", async () => {
    const t = await tagged();
    expect(tagColour('errands')).toBe('yellow');
    expect(await t.pick('errands', 'blue')).toEqual({ before: null, after: { errands: 'blue' } });
    expect(colourOf('errands', { tag_colours: (await t.colours()) ?? null })).toBe('blue');
    await t.pick('town', 'green');
    expect(await t.colours()).toEqual({ errands: 'blue', town: 'green' });
    // Back to the name's colour: the entry goes.
    await t.pick('errands', 'yellow');
    expect(await t.colours()).toEqual({ town: 'green' });
    await t.pick('town', tagColour('town'));
    expect(await t.colours()).toBeNull();
    expect(await t.pick('town', tagColour('town'))).toBeNull();
  });

  it("leaves colours it can't read alone, and keeps a later app's entries", async () => {
    const sealed = await tagged(SEALED);
    expect(await sealed.pick('errands', 'blue')).toBeNull();
    expect(await sealed.colours()).toBe(SEALED);
    const later = await tagged({ town: 'magenta' });
    await later.pick('errands', 'blue');
    expect(await later.colours()).toEqual({ town: 'magenta', errands: 'blue' });
  });
});

describe('the limits', () => {
  // The server can only widen safely: an app sending more than the server takes would have its records set aside.
  it("stay within the server's, so the server takes every record this app writes", () => {
    expect([MAX_TAGS, MAX_TAG_CHARS]).toEqual([10, 32]);
    expect(MAX_TAGS).toBeLessThanOrEqual(protocol.records.maxTags);
    expect(MAX_TAG_CHARS).toBeLessThanOrEqual(protocol.records.maxTagChars);
    expect(MAX_TAG_COLOURS).toBe(100);
    expect(MAX_TAG_COLOURS).toBeLessThanOrEqual(protocol.records.maxTagColours);
    for (const colour of TAG_COLOURS) expect([...colour].length).toBeLessThanOrEqual(protocol.records.maxTagColourChars);
  });
});

describe('the tag list', () => {
  it('counts each tag on live tasks and notes, leaving out deleted ones and tags that are not a list', async () => {
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Buy a bike lock', tags: ['errands', 'bikes'] });
      await w.create('task', { kind: 'one_off', title: 'Renew the passport', done_at: NOW, tags: ['errands'] });
      await w.create('memo', { title: 'Gift ideas', tags: ['errands', 'café'] });
      await w.create('task', { kind: 'inbox', title: 'Gone', deleted_at: NOW, tags: ['home'] });
      await w.create('memo', { title: 'Gone too', deleted_at: NOW, tags: ['errands'] });
      await w.create('task', { kind: 'inbox', title: 'Untagged' });
    });
    await applyRemote(db, [{ type: 'memo', id: 'sealed', fields: { title: { v: 'Sealed', c: other(NOW) }, tags: { v: SEALED, c: other(NOW) } } }]);
    expect(await tagList(db)).toEqual([
      { tag: 'bikes', n: 1 },
      { tag: 'café', n: 1 },
      { tag: 'errands', n: 3 },
    ]);
  });
});

describe('the tag list as screens read it', () => {
  it('reads it again only after a change that may have changed the tags, from this device or another', async () => {
    const db = await openTestDb();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Buy a bike lock', tags: ['errands'] }, 't'));
    const all = vi.spyOn(db, 'all');
    const reads = () => all.mock.calls.filter(([query]) => query === SQL.tagList).length;
    expect(await cachedTagList(db)).toEqual([{ tag: 'errands', n: 1 }]);
    expect(await cachedTagList(db)).toEqual([{ tag: 'errands', n: 1 }]);
    expect(reads()).toBe(1);

    // A change to anything but tags, here or from another device, leaves them as they were.
    await transact(db, clock, (w) => w.set('task', 't', { title: 'Buy a D lock', estimate_min: 15 }));
    await applyRemote(db, [{ type: 'task', id: 't', fields: { title: { v: 'Buy a U lock', c: other('2026-12-08T11:00:00Z') } } }]);
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Untagged' }, 'u'));
    expect(await cachedTagList(db)).toEqual([{ tag: 'errands', n: 1 }]);
    expect(reads()).toBe(1);

    // Tags written, a task or note deleted, or either from another device, read it again.
    await transact(db, clock, (w) => w.set('task', 't', { tags: ['errands', 'bikes'] }));
    expect(await cachedTagList(db)).toEqual([{ tag: 'bikes', n: 1 }, { tag: 'errands', n: 1 }]);
    await transact(db, clock, (w) => w.create('memo', { title: 'Gift ideas', tags: ['gifts'] }, 'note:n'));
    expect(await cachedTagList(db)).toEqual([{ tag: 'bikes', n: 1 }, { tag: 'errands', n: 1 }, { tag: 'gifts', n: 1 }]);
    await transact(db, clock, (w) => w.delete('memo', 'note:n'));
    expect(await cachedTagList(db)).toEqual([{ tag: 'bikes', n: 1 }, { tag: 'errands', n: 1 }]);
    await applyRemote(db, [{ type: 'task', id: 't', fields: { tags: { v: ['bikes'], c: other('2026-12-08T11:05:00Z') } } }]);
    expect(await cachedTagList(db)).toEqual([{ tag: 'bikes', n: 1 }]);
    await applyRemote(db, [{ type: 'task', id: 't', fields: { deleted_at: { v: NOW, c: other('2026-12-08T11:10:00Z') } } }]);
    expect(await cachedTagList(db)).toEqual([]);
    expect(reads()).toBe(6);
  });
});

describe('tags in sync', () => {
  it("keeps a task's and a note's tags as pulled, through later writes of other fields here or from an app from before tags", async () => {
    const db = await openTestDb();
    const at = other('2026-12-08T09:00:00Z');
    await applyRemote(db, [
      { type: 'task', id: 't', fields: { kind: { v: 'inbox', c: at }, title: { v: 'Buy a bike lock', c: at }, tags: { v: ['errands'], c: at } } },
      { type: 'memo', id: 'n', fields: { title: { v: 'Gift ideas', c: at }, tags: { v: ['gifts'], c: at } } },
    ]);
    // An app from before tags pushes only the fields it changed.
    await applyRemote(db, [{ type: 'task', id: 't', fields: { title: { v: 'Buy a D lock', c: other('2026-12-08T09:30:00Z', 'old') } } }]);
    await transact(db, clock, (w) => w.set('memo', 'n', { body: 'A scarf' }));
    expect(await getRecord(db, 'task', 't')).toMatchObject({ title: 'Buy a D lock', tags: ['errands'] });
    expect(await getRecord(db, 'memo', 'n')).toMatchObject({ body: 'A scarf', tags: ['gifts'] });
  });

  // The cost of tags being one field, as docs/sync.md says: when two devices change one item's tags before either syncs,
  // the list written later wins whole, whichever device syncs first.
  it("keeps the list written later when two devices change one item's tags, and loses the other's change to it", async () => {
    const db = await openTestDb();
    const here = fixedClock('2026-12-08T09:00:00Z');
    await transact(db, here, (w) => w.create('task', { kind: 'inbox', title: 'Buy a bike lock', tags: ['errand'] }, 't'));
    // This device swaps #errand for #errands at 10:10, while the phone, offline, tagged it #home at 10:05.
    here.set('2026-12-08T10:10:00Z');
    await transact(db, here, (w) => setTags(w, 'task', 't', { remove: ['errand'], add: ['errands'] }));
    await applyRemote(db, [{ type: 'task', id: 't', fields: { tags: { v: ['errand', 'home'], c: other('2026-12-08T10:05:00Z') } } }]);
    expect((await getRecord(db, 'task', 't'))?.tags).toEqual(['errands']);
    // An edit made later on the phone wins in turn.
    await applyRemote(db, [{ type: 'task', id: 't', fields: { tags: { v: ['errands', 'calls'], c: other('2026-12-08T10:20:00Z') } } }]);
    expect((await getRecord(db, 'task', 't'))?.tags).toEqual(['errands', 'calls']);
  });
});

describe('retag: rename, merge and delete', () => {
  const tagsOn = async (db: Db, id: string) => (JSON.parse((await db.get<{ data: string }>('SELECT data FROM records WHERE id = :id', { id }))!.data) as { tags?: unknown }).tags;
  const clocksOf = async (db: Db, id: string) => JSON.parse((await db.get<{ clocks: string }>('SELECT clocks FROM records WHERE id = :id', { id }))!.clocks) as Record<string, string>;
  // Tasks and notes with #town, live, done and deleted, beside one whose tags are sealed and one in a later app's wider format.
  async function tagged(colours?: Record<string, unknown> | string) {
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Post office', tags: ['town', 'errands'] }, 'a');
      await w.create('task', { kind: 'one_off', title: 'Bank', done_at: NOW, tags: ['errands', 'town'] }, 'b');
      await w.create('memo', { title: 'Market days', tags: ['town'] }, 'n');
      await w.create('memo', { title: 'Old bus times', deleted_at: NOW, tags: ['town', '2fa'] }, 'gone');
      await w.create('task', { kind: 'inbox', title: 'Home only', tags: ['home'] }, 'h');
      await w.create('task', { kind: 'inbox', title: 'Untagged' }, 'u');
      if (colours !== undefined) await updateSettings(w, { tag_colours: colours as Settings['tag_colours'] });
    });
    await applyRemote(db, [{ type: 'task', id: 'sealed', fields: { title: { v: 'Sealed', c: other(NOW) }, tags: { v: SEALED, c: other(NOW) } } }]);
    return {
      db,
      retag: (from: string, to: string | null) => transact(db, clock, (w) => retag(w, from, to)),
      undo: (done: Retagged) => transact(db, clock, (w) => undoRetag(w, done)),
      tags: (id: string) => tagsOn(db, id),
      colours: async () => (await getRecord(db, 'settings', SETTINGS_ID))?.tag_colours,
    };
  }

  it('renames a tag on every task and note that has it, deleted ones included, in its place, and counts the live ones', async () => {
    const t = await tagged();
    const done = await t.retag('town', '#City');
    expect(await t.tags('a')).toEqual(['city', 'errands']);
    expect(await t.tags('b')).toEqual(['errands', 'city']);
    expect(await t.tags('n')).toEqual(['city']);
    // A deleted note comes back from Deleted notes with the new name.
    expect(await t.tags('gone')).toEqual(['city', '2fa']);
    expect(await t.tags('h')).toEqual(['home']);
    expect(await t.tags('u')).toBeUndefined();
    expect({ tasks: done.tasks, notes: done.notes }).toEqual({ tasks: 2, notes: 1 });
    expect(await tagList(t.db)).toEqual([{ tag: 'city', n: 3 }, { tag: 'errands', n: 2 }, { tag: 'home', n: 1 }]);
  });

  it('merges into a tag an item already has, once, where it first was', async () => {
    const t = await tagged();
    await t.retag('town', 'errands');
    expect(await t.tags('a')).toEqual(['errands']);
    expect(await t.tags('b')).toEqual(['errands']);
    expect(await t.tags('n')).toEqual(['errands']);
    expect(await t.tags('gone')).toEqual(['errands', '2fa']);
  });

  it('deletes a tag, leaving null where none is left', async () => {
    const t = await tagged();
    const done = await t.retag('town', null);
    expect(await t.tags('a')).toEqual(['errands']);
    expect(await t.tags('n')).toBeNull();
    expect(await t.tags('gone')).toEqual(['2fa']);
    expect({ tasks: done.tasks, notes: done.notes }).toEqual({ tasks: 2, notes: 1 });
  });

  it("writes one clock to every record it changes, leaves their expiry as it was, and skips tags it can't read", async () => {
    configureRetention({ scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') });
    try {
      const t = await tagged();
      const expiry = async (id: string) => (JSON.parse((await t.db.get<{ data: string }>('SELECT data FROM records WHERE id = :id', { id }))!.data) as { expires_at?: unknown }).expires_at;
      const expiries = [await expiry('b'), await expiry('gone')];
      expect(expiries.every((e) => typeof e === 'string')).toBe(true);
      await t.retag('town', 'city');
      const clocks = await Promise.all(['a', 'b', 'n', 'gone'].map(async (id) => (await clocksOf(t.db, id)).tags));
      expect(new Set(clocks).size).toBe(1);
      expect([await expiry('b'), await expiry('gone')]).toEqual(expiries);
      expect(await t.tags('sealed')).toBe(SEALED);
      expect((await clocksOf(t.db, 'h')).tags).not.toBe(clocks[0]);
    } finally {
      configureRetention(null);
    }
  });

  it('refuses a new name that is not a tag, writing nothing', async () => {
    const t = await tagged();
    await expect(t.retag('town', 'two words')).rejects.toThrow('Not a tag');
    expect(await t.tags('a')).toEqual(['town', 'errands']);
  });

  it('changes nothing for a rename to the same name, or a tag nothing has', async () => {
    const t = await tagged();
    for (const [from, to] of [['town', 'Town'], ['nowhere', 'somewhere']] as const) {
      const done = await t.retag(from, to);
      expect(done.records).toEqual([]);
    }
    expect(await t.tags('a')).toEqual(['town', 'errands']);
    expect(await t.db.all('SELECT 1 FROM outbox WHERE field = :f', { f: 'tag_colours' })).toEqual([]);
  });

  it('Undo puts back every record still as the retag left it, in one clock, and leaves one changed since', async () => {
    const t = await tagged();
    const done = await t.retag('town', 'city');
    // Since then, a tag added here and a change pulled from another device.
    await transact(t.db, clock, (w) => setTags(w, 'task', 'a', { add: ['urgent'] }));
    await applyRemote(t.db, [{ type: 'memo', id: 'n', fields: { tags: { v: ['city', 'market'], c: other('2026-12-08T11:00:00Z') } } }]);
    await t.undo(done);
    expect(await t.tags('a')).toEqual(['city', 'errands', 'urgent']);
    expect(await t.tags('n')).toEqual(['city', 'market']);
    expect(await t.tags('b')).toEqual(['errands', 'town']);
    expect(await t.tags('gone')).toEqual(['town', '2fa']);
    expect((await clocksOf(t.db, 'b')).tags).toBe((await clocksOf(t.db, 'gone')).tags);
  });

  it('moves a picked colour to the new name, and keeps the colour of a tag with none picked', async () => {
    const t = await tagged({ town: 'teal' });
    await t.retag('town', 'city');
    expect(await t.colours()).toEqual({ city: 'teal' });
    // Without a pick, the colour the old name gave it stays, written under the new name where that gives another.
    expect(tagColour('errands')).not.toBe(tagColour('chores'));
    await t.retag('errands', 'chores');
    expect(await t.colours()).toEqual({ city: 'teal', chores: tagColour('errands') });
  });

  it("keeps the remaining tag's colour in a merge, drops the other's, and drops a deleted tag's", async () => {
    const t = await tagged({ town: 'teal', errands: 'pink' });
    await t.retag('town', 'errands');
    expect(await t.colours()).toEqual({ errands: 'pink' });
    await t.retag('errands', null);
    expect(await t.colours()).toBeNull();
  });

  it("drops the colour of any tag no task or note has, deleted ones counting, and Undo puts the colours back", async () => {
    const t = await tagged({ town: 'teal', '2fa': 'blue', left: 'red' });
    const done = await t.retag('town', 'city');
    expect(await t.colours()).toEqual({ city: 'teal', '2fa': 'blue' });
    await t.undo(done);
    expect(await t.colours()).toEqual({ town: 'teal', '2fa': 'blue', left: 'red' });
  });

  it("leaves colours it can't read alone", async () => {
    const t = await tagged(SEALED);
    await t.retag('town', null);
    expect(await t.colours()).toBe(SEALED);
  });

  it('never takes the picked colours past 100', async () => {
    const db = await openTestDb();
    const named = Array.from({ length: MAX_TAG_COLOURS }, (_, i) => `tag${i}`);
    await transact(db, clock, async (w) => {
      for (const tag of [...named, 'errands']) await w.create('task', { kind: 'inbox', title: tag, tags: [tag] });
      await updateSettings(w, { tag_colours: Object.fromEntries(named.map((tag) => [tag, 'red'])) });
    });
    await transact(db, clock, (w) => retag(w, 'errands', 'chores'));
    const colours = (await getRecord(db, 'settings', SETTINGS_ID))?.tag_colours ?? {};
    expect(Object.keys(colours)).toHaveLength(MAX_TAG_COLOURS);
    expect(colours).not.toHaveProperty('chores');
    await expect(transact(db, clock, (w) => changeTagColours(w, (map) => void (map.chores = 'blue')))).rejects.toThrow('100 tag colours is the most');
  });

  it('two devices renaming one tag at once end with the later name on every record, whichever syncs first', async () => {
    for (const first of ['earlier', 'later'] as const) {
      const server = fakeSyncServer({ now: () => clock.now() });
      const send = (req: Parameters<typeof server.send>[0]) => server.send(req);
      const a = await openTestDb();
      const b = await openTestDb();
      await transact(a, clock, async (w) => {
        for (let i = 0; i < 5; i++) await w.create(i % 2 ? 'memo' : 'task', { ...(i % 2 ? {} : { kind: 'inbox' }), title: `Item ${i}`, tags: ['town', 'errands'] } as never, `item-${i}`);
      });
      await runSync(a, send);
      await runSync(b, send);
      // Offline, a renames #town to #city at 10:05, and b to #village at 10:06.
      await transact(a, fixedClock('2026-12-08T10:05:00Z'), (w) => retag(w, 'town', 'city'));
      await transact(b, fixedClock('2026-12-08T10:06:00Z'), (w) => retag(w, 'town', 'village'));
      const order = first === 'earlier' ? [a, b, a] : [b, a, b];
      for (const db of order) await runSync(db, send);
      for (const db of [a, b]) {
        for (let i = 0; i < 5; i++) expect(await tagsOn(db, `item-${i}`), `${first} first`).toEqual(['village', 'errands']);
      }
    }
  });
});

describe('picked colours after expiry', () => {
  it('drop the colour of a tag no task or note has any more, deleted ones counting, and write nothing otherwise', async () => {
    const db = await openTestDb();
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Post office', tags: ['town'] });
      await w.create('memo', { title: 'Old bus times', deleted_at: NOW, tags: ['bus'] });
      await updateSettings(w, { tag_colours: { town: 'teal', bus: 'blue', left: 'red' } });
    });
    await db.run('DELETE FROM outbox');
    await pruneTagColours(db, clock);
    expect((await getRecord(db, 'settings', SETTINGS_ID))?.tag_colours).toEqual({ town: 'teal', bus: 'blue' });
    await db.run('DELETE FROM outbox');
    await pruneTagColours(db, clock);
    expect(await db.all('SELECT 1 FROM outbox')).toEqual([]);
  });

  it('wait while a first sync is under way, since the items with those tags can still be on their way', async () => {
    const db = await openTestDb();
    await transact(db, clock, (w) => updateSettings(w, { tag_colours: { town: 'teal' } }));
    await setMeta(db, META.snapshot, '42');
    await pruneTagColours(db, clock);
    expect((await getRecord(db, 'settings', SETTINGS_ID))?.tag_colours).toEqual({ town: 'teal' });
  });
});

describe('the tag filter', () => {
  const items = [['errands'], ['errands', 'work'], ['work'], ['home'], []];
  const shown = (filter: TagFilter | null) => items.filter((tags) => matchesFilter(tags, filter));

  it('shows the items with its tag, or every item with none chosen', () => {
    expect(shown({ tags: ['errands'], match: 'any' })).toEqual([['errands'], ['errands', 'work']]);
    expect(shown(null)).toEqual(items);
    expect(shown({ tags: [], match: 'any' })).toEqual(items);
  });

  it('shows the items with any of two tags, or with both', () => {
    expect(shown({ tags: ['errands', 'work'], match: 'any' })).toEqual([['errands'], ['errands', 'work'], ['work']]);
    expect(shown({ tags: ['errands', 'work'], match: 'all' })).toEqual([['errands', 'work']]);
  });

  it('shows nothing for a tag no item has', () => {
    expect(shown({ tags: ['cabin'], match: 'any' })).toEqual([]);
    expect(shown({ tags: ['cabin', 'errands'], match: 'all' })).toEqual([]);
  });

  it("leaves the chosen tags out of a row when every row has them, and keeps them under Any so the match shows", () => {
    expect(tagsShown(['errands', 'calls'], { tags: ['errands'], match: 'any' })).toEqual(['calls']);
    expect(tagsShown(['errands', 'work', 'calls'], { tags: ['errands', 'work'], match: 'all' })).toEqual(['calls']);
    expect(tagsShown(['errands', 'calls'], { tags: ['errands', 'work'], match: 'any' })).toEqual(['errands', 'calls']);
    expect(tagsShown(['errands'], null)).toEqual(['errands']);
  });

  it("counts how many of a screen's items have each tag, for the picker's here", () => {
    expect(hereCounts(items)).toEqual(new Map([['errands', 2], ['work', 2], ['home', 1]]));
  });
});

describe('suggesting tags', () => {
  const list = [
    { tag: 'hobbies', n: 2 },
    { tag: 'home', n: 9 },
    { tag: 'chores', n: 12 },
    { tag: 'café', n: 1 },
    { tag: 'cafe', n: 3 },
    { tag: 'émile', n: 1 },
  ];
  const names = (typed: string) => suggestTags(typed, list).map((t) => t.tag);

  it('puts the tags starting with what is typed first, then by how many items have them', () => {
    expect(names('ho')).toEqual(['home', 'hobbies', 'chores']);
    expect(names('#Ho')).toEqual(['home', 'hobbies', 'chores']);
  });

  it('ignores accents while matching, so cafe offers both and emile offers émile', () => {
    expect(names('cafe')).toEqual(['cafe', 'café']);
    expect(names('emile')).toEqual(['émile']);
  });

  it('offers every tag by how many items have it when nothing is typed', () => {
    expect(names('')).toEqual(['chores', 'home', 'cafe', 'hobbies', 'café', 'émile']);
  });
});

describe('the tag words in a line of text', () => {
  const words = (text: string) => tagWords(text).map(({ start, end, tag }) => [text.slice(start, end), tag]);

  it('finds each # at the start of a word with a letter after it, running over letters, digits, marks, - and _', () => {
    expect(words('Return the books #errands #town')).toEqual([['#errands', 'errands'], ['#town', 'town']]);
    expect(words('#q3_review and #client-a')).toEqual([['#q3_review', 'q3_review'], ['#client-a', 'client-a']]);
    expect(words('Call #Errands')).toEqual([['#Errands', 'errands']]);
  });

  it('ends a word at punctuation, so the full stop after one is left out', () => {
    expect(words('Call Sam #calls. Then #home,')).toEqual([['#calls', 'calls'], ['#home', 'home']]);
  });

  it('counts a full-width ＃ as #', () => {
    expect(words('買い物 ＃errands')).toEqual([['＃errands', 'errands']]);
  });

  it('leaves alone a # with no letter after it, inside a word, in a link, or past 32 characters', () => {
    expect(words('Fix issue #42, #1 priority, ## and #2fa')).toEqual([]);
    expect(words('C# course, issue#3, https://x.com/#top')).toEqual([]);
    expect(words(`#${'a'.repeat(33)}`)).toEqual([]);
  });
});
