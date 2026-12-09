import { protocol } from '@multiscale/config';
import { describe, expect, it } from 'vitest';
import { fixedClock, formatClock } from './clock';
import { applyPlanChange } from './plan';
import { tagList } from './queries';
import { applyRemote, getRecord, transact } from './records';
import { makeHome } from './tasks';
import { colourOf, hereCounts, matchesFilter, MAX_TAG_CHARS, MAX_TAGS, normalTag, setTags, suggestTags, TAG_COLOURS, tagColour, tagsOf, tagsShown, tagWords } from './tags';
import type { TagChange, TagFilter } from './tags';
import type { Settings } from './types';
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

describe('the limits', () => {
  // The server can only widen safely: an app sending more than the server takes would have its records set aside.
  it("stay within the server's, so the server takes every record this app writes", () => {
    expect([MAX_TAGS, MAX_TAG_CHARS]).toEqual([10, 32]);
    expect(MAX_TAGS).toBeLessThanOrEqual(protocol.records.maxTags);
    expect(MAX_TAG_CHARS).toBeLessThanOrEqual(protocol.records.maxTagChars);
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
