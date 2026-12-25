import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, fuzzAsync, jsonValue, tagText } from '../test/fuzz';
import { fixedClock } from './clock';
import { META, setMeta } from './db';
import type { Db } from './db';
import { folded } from './memos';
import { applyPlanChange } from './plan';
import { getRecord, SETTINGS_ID, transact, updateSettings } from './records';
import { colourOf, changeTagColours, matchesFilter, MAX_TAG_COLOURS, MAX_TAGS, normalTag, retag, setTags, suggestTags, TAG_COLOURS, tagColour, tagsShown, tagWords, undoRetag } from './tags';
import type { Retagged } from './tags';
import type { Settings } from './types';
import { openTestDb } from '../platform/node-sqlite';

const TAG = /^\p{L}[\p{L}\p{N}\p{M}_-]*$/u;
const WORD_CHAR = /^[\p{L}\p{N}\p{M}_-]$/u;

// Tags that differ only by case, accent form or #, names an object's prototype has, and both sides of the length limit.
const POOL = [
  'errands', 'Errands', '#Errands', '＃errands', 'café', 'café', 'ΟΔΟΣ', 'οδος', 'İzmir', 'かいもの',
  'constructor', 'toString', '__proto__', 'hasOwnProperty', 'q3_review', 'a'.repeat(32), 'a'.repeat(33),
];
const NORMAL = [...new Set(POOL.map(normalTag).filter((t): t is string => t !== null))];
const pooled = fc.constantFrom(...POOL);
const anyName = fc.oneof(tagText, anyText(), pooled);

describe('normalTag', () => {
  it('gives a tag in one form that reading again leaves as it is', () => {
    fuzz(anyName, (text) => {
      const r = normalTag(text);
      if (r === null) return;
      expect(r).toMatch(TAG);
      expect([...r].length).toBeLessThanOrEqual(32);
      expect(r).toBe(r.normalize('NFC'));
      expect(r).toBe(r.toLowerCase().normalize('NFC'));
      expect(normalTag(r)).toBe(r);
      expect(normalTag('#' + r)).toBe(r);
      expect(normalTag(' ' + r + '\n')).toBe(r);
    });
  });
});

describe('tagWords', () => {
  it('finds tag words only at the start of a word, each whole, in order', () => {
    const text = fc
      .array(fc.oneof(anyText({ maxLength: 8 }), tagText, fc.constantFrom(' #', 'C#', '/#top', '＃', ' ＃かいもの', '#', ' ')), { maxLength: 8 })
      .map((parts) => parts.join(''));
    fuzz(text, (t) => {
      let last = 0;
      for (const { start, end, tag } of tagWords(t)) {
        expect(0 <= start && start < end && end <= t.length && start >= last).toBe(true);
        last = end;
        expect(['#', '＃']).toContain(t[start]);
        expect(start === 0 || /\s/u.test(t[start - 1]!)).toBe(true);
        expect(normalTag(t.slice(start + 1, end))).toBe(tag);
        const next = t.codePointAt(end);
        if (next !== undefined) expect(String.fromCodePoint(next)).not.toMatch(WORD_CHAR);
      }
    });
  });
});

describe("a tag's colour", () => {
  it('is always one of the eight: the one picked for it, else its name’s', () => {
    const colours = fc.oneof(
      jsonValue,
      fc.constant(JSON.parse('{"__proto__":"red"}') as unknown),
      fc.tuple(anyName, fc.oneof(fc.constantFrom(...TAG_COLOURS), jsonValue)).map(([k, v]) => ({ [k]: v }) as unknown),
    );
    fuzz(fc.oneof(anyText(), pooled), colours, (name, tag_colours) => {
      const r = colourOf(name, { tag_colours: tag_colours as Settings['tag_colours'] });
      const own = !!tag_colours && typeof tag_colours === 'object' && Object.hasOwn(tag_colours, name) ? (tag_colours as Record<string, unknown>)[name] : undefined;
      expect(r).toBe(TAG_COLOURS.find((c) => c === own) ?? tagColour(name));
      expect(tagColour(name)).toBe(tagColour(normalTag(name) ?? name));
    });
  });
});

describe('suggestTags', () => {
  it('offers only tags with what is typed, those starting with it first, then the most used', () => {
    const list = fc.array(fc.record({ tag: fc.oneof(pooled, fc.constantFrom(...NORMAL)), n: fc.nat(20) }), { maxLength: 8 });
    fuzz(fc.oneof(anyText({ maxLength: 8 }), tagText, pooled), list, (typed, tags) => {
      const r = suggestTags(typed, tags);
      const q = folded(typed.trim().replace(/^[#＃]/, ''));
      for (const t of r) expect(tags).toContain(t);
      if (q === '') expect(r).toHaveLength(tags.length);
      const band = (t: { tag: string }) => (folded(t.tag).startsWith(q) ? 0 : 1);
      r.forEach((t, i) => {
        expect(folded(t.tag).includes(q)).toBe(true);
        const prev = r[i - 1];
        if (!prev) return;
        expect(band(prev)).toBeLessThanOrEqual(band(t));
        if (band(prev) === band(t)) expect(prev.n).toBeGreaterThanOrEqual(t.n);
      });
    });
  });
});

describe('the tag filter', () => {
  it('shows everything with no filter, all implies any, and shows only tags an item has', () => {
    const tags = fc.uniqueArray(fc.constantFrom(...NORMAL), { maxLength: 4 });
    fuzz(tags, tags, fc.constantFrom('any' as const, 'all' as const), (item, chosen, match) => {
      expect(matchesFilter(item, null)).toBe(true);
      if (matchesFilter(item, { tags: chosen, match: 'all' })) expect(matchesFilter(item, { tags: chosen, match: 'any' })).toBe(true);
      for (const t of tagsShown(item, { tags: chosen, match })) expect(item).toContain(t);
    });
  });
});

// Tags and colours through the database, as the app and other devices change them, checked after each step against the
// step before. Each run opens an in-memory database and makes up to six changes, about a millisecond and a half, so it
// takes the default runs.
const NOW = '2026-12-08T10:00:00Z';
const clock = fixedClock(NOW);
const SEALED = 'e1.ZXJyYW5kcw';
const IDS = [['task', 't0'], ['task', 't1'], ['task', 't2'], ['memo', 'm0'], ['memo', 'm1']] as const;

// A record's tags as stored: none, a sealed space's, or a list holding what this app writes and what it wouldn't.
const storedTags = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.constant(SEALED),
  { weight: 4, arbitrary: fc.array(fc.oneof(fc.constantFrom(...NORMAL), pooled, fc.constantFrom(5, null, {})), { maxLength: 12 }) },
);
const colourValue = fc.oneof(fc.constantFrom(...TAG_COLOURS), jsonValue);
const setup = fc.record({
  tags: fc.tuple(storedTags, storedTags, storedTags, storedTags, storedTags),
  deleted: fc.nat(4),
  snapshot: fc.boolean(),
  colours: fc.oneof(
    fc.constant(null),
    fc.constant(SEALED),
    fc.dictionary(fc.oneof(pooled, fc.constantFrom(...NORMAL), anyText({ maxLength: 6 })), colourValue, { maxKeys: 6 }),
    // Enough to reach the limit, which only a first sync can hold before the unheld ones are dropped.
    fc
      .tuple(fc.oneof(fc.constantFrom(0, 99, 100, 101), fc.nat(101)), colourValue)
      .map(([n, v]) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i ? 'red' : v]))),
  ),
});
const command = fc.oneof(
  fc.record({ kind: fc.constant('set' as const), at: fc.nat(4), add: fc.uniqueArray(pooled, { maxLength: 4 }), remove: fc.uniqueArray(pooled, { maxLength: 3 }) }),
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('retag' as const), from: pooled, to: fc.oneof(pooled, fc.constant(null), fc.constant('two words')) }) },
  fc.record({ kind: fc.constant('foreign' as const), at: fc.nat(4), tags: fc.oneof(fc.constant('last' as const), storedTags) }),
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('undo' as const) }) },
  fc.record({ kind: fc.constant('colours' as const), keys: fc.uniqueArray(fc.constantFrom(...NORMAL), { minLength: 1, maxLength: 5 }) }),
);

/** Each record's tags as stored, absent read as null, as Undo writes it back, and the picked colours. */
async function read(db: Db) {
  const tags = new Map<string, unknown>();
  for (const [, id] of IDS) {
    const row = await db.get<{ data: string }>('SELECT data FROM records WHERE id = :id', { id });
    tags.set(id, (JSON.parse(row!.data) as { tags?: unknown }).tags ?? null);
  }
  const colours: unknown = (await getRecord(db, 'settings', SETTINGS_ID))?.tag_colours ?? null;
  return { tags, colours };
}

type Of<A> = A extends fc.Arbitrary<infer T> ? T : never;
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const keyCount = (v: unknown) => (isMap(v) ? Object.keys(v).length : 0);
const json = (v: unknown) => JSON.stringify(v);
// What undoRetag compares: a list, or null for none. Anything else never matches.
const asWritten = (v: unknown) => (Array.isArray(v) || v === null ? json(v) : undefined);

describe('tags through the database', () => {
  it('change, rename, merge, delete and undo as each says, whatever was stored', async () => {
    await fuzzAsync(
      setup,
      fc.array(command, { maxLength: 6 }),
      async (s, commands) => {
        const db = await openTestDb();
        await transact(db, clock, async (w) => {
          for (const [i, [type, id]] of IDS.entries()) {
            const tags = s.tags[i] === undefined ? {} : { tags: s.tags[i] as string[] };
            const deleted = i === s.deleted ? { deleted_at: NOW } : {};
            if (type === 'task') await w.create('task', { kind: 'inbox', title: id, ...tags, ...deleted }, id);
            else await w.create('memo', { title: id, ...tags, ...deleted }, id);
          }
          if (s.colours !== null) await updateSettings(w, { tag_colours: JSON.parse(json(s.colours)) as Settings['tag_colours'] });
        });
        if (s.snapshot) await setMeta(db, META.snapshot, '42');
        const live = (id: string) => IDS[s.deleted]![1] !== id;
        const done: Retagged[] = [];

        for (const c of commands) {
          const before = await read(db);
          if (c.kind === 'set') {
            const [type, id] = IDS[c.at]!;
            const stored = before.tags.get(id) ?? [];
            // What setTags should do, step by step: refuse, or keep what isn't removed and add each new tag once.
            let refused = !Array.isArray(stored);
            const kept = Array.isArray(stored) ? stored.filter((t) => !c.remove.some((r) => t === r || t === (normalTag(r) ?? r))) : [];
            const expected = [...kept];
            for (const text of c.add) {
              const tag = normalTag(text);
              if (!tag || (!expected.includes(tag) && expected.length >= MAX_TAGS)) refused = true;
              if (refused) break;
              if (!expected.includes(tag)) expected.push(tag);
            }
            const run = transact(db, clock, (w) => setTags(w, type, id, { add: c.add, remove: c.remove }));
            if (refused) {
              await expect(run).rejects.toThrow();
              expect(await read(db)).toEqual(before);
              continue;
            }
            const reverse = await run;
            const after = await read(db);
            expect(after.tags.get(id)).toEqual(expected.length ? expected : null);
            expect(expected.length).toBeLessThanOrEqual(Math.max(MAX_TAGS, kept.length));
            const redo = await transact(db, clock, (w) => applyPlanChange(w, reverse));
            expect(json((await read(db)).tags.get(id))).toBe(json(before.tags.get(id)));
            await transact(db, clock, (w) => applyPlanChange(w, redo));
            expect(await read(db)).toEqual(after);
          } else if (c.kind === 'retag') {
            const target = c.to === null ? null : normalTag(c.to);
            const run = transact(db, clock, (w) => retag(w, c.from, c.to));
            if (c.to !== null && !target) {
              await expect(run).rejects.toThrow('Not a tag');
              expect(await read(db)).toEqual(before);
              continue;
            }
            const r = await run;
            const after = await read(db);
            const names = new Set<unknown>([c.from, normalTag(c.from) ?? c.from]);
            const holds = (v: unknown): v is unknown[] => Array.isArray(v) && v.some((t) => names.has(t));
            const holders = IDS.filter(([, id]) => holds(before.tags.get(id)));
            if ((target !== null && names.has(target)) || holders.length === 0) {
              expect(r.records).toEqual([]);
              expect(after).toEqual(before);
              continue;
            }
            for (const [, id] of IDS) {
              const was = before.tags.get(id);
              const now = after.tags.get(id);
              if (!holds(was)) {
                expect(now).toEqual(was);
                continue;
              }
              const list = (now ?? []) as unknown[];
              expect(list.some((t) => names.has(t))).toBe(false);
              // Every other entry keeps its count and order; the new name is there once.
              const others = (l: unknown[]) => (target === null ? l : l.filter((t) => t !== target));
              if (target !== null) expect(list.filter((t) => t === target)).toHaveLength(1);
              expect(others(list)).toEqual(others(was.filter((t) => !names.has(t))));
            }
            expect(r.tasks + r.notes).toBe(holders.filter(([, id]) => live(id)).length);
            if (isMap(after.colours)) {
              for (const name of names) expect(Object.hasOwn(after.colours, name as string)).toBe(false);
              expect(keyCount(after.colours)).toBeLessThanOrEqual(Math.max(MAX_TAG_COLOURS, keyCount(before.colours)));
            }
            // In memory, as retag left them: a value read back from the database would hide one JSON can't hold.
            if (r.colours?.after) {
              const was = r.colours.before as Record<string, unknown> | null;
              for (const value of Object.values(r.colours.after)) {
                const moved = !!was && Object.keys(was).some((k) => was[k] === value);
                expect(moved || (TAG_COLOURS as readonly unknown[]).includes(value)).toBe(true);
              }
            }
            done.push(r);
          } else if (c.kind === 'foreign') {
            const [type, id] = IDS[c.at]!;
            const last = done.at(-1)?.records.find((r) => r.id === id);
            const tags = c.tags === 'last' ? (last ? last.after : null) : (c.tags ?? null);
            await transact(db, clock, (w) => w.set(type, id, { tags: tags as string[] | null }));
          } else if (c.kind === 'undo') {
            const r = done.pop();
            if (!r) continue;
            await transact(db, clock, (w) => undoRetag(w, r));
            const after = await read(db);
            for (const [, id] of IDS) {
              const changed = r.records.find((x) => x.id === id);
              const back = changed && asWritten(before.tags.get(id)) === json(changed.after);
              expect(after.tags.get(id)).toEqual(back ? changed.before : before.tags.get(id));
            }
            const colours = r.colours && json(before.colours) === json(r.colours.after) ? (r.colours.before ?? null) : before.colours;
            expect(after.colours).toEqual(colours);
          } else {
            const held = new Set<unknown>([...before.tags.values()].flatMap((t) => (Array.isArray(t) ? t.filter((x) => typeof x === 'string') : [])));
            const snapshot = s.snapshot;
            const run = transact(db, clock, (w) => changeTagColours(w, (map) => c.keys.forEach((k) => void (map[k] = 'red'))));
            if (before.colours !== null && !isMap(before.colours)) {
              expect(await run).toBeNull();
              expect(await read(db)).toEqual(before);
              continue;
            }
            const keys = new Set([...Object.keys(before.colours ?? {}), ...c.keys]);
            const count = snapshot ? keys.size : [...keys].filter((k) => held.has(k)).length;
            if (count > MAX_TAG_COLOURS && count > keyCount(before.colours)) {
              await expect(run).rejects.toThrow(`${MAX_TAG_COLOURS} tag colours is the most`);
              expect(await read(db)).toEqual(before);
              continue;
            }
            await run;
            expect(keyCount((await read(db)).colours)).toBeLessThanOrEqual(Math.max(MAX_TAG_COLOURS, keyCount(before.colours)));
          }
        }
      },
      {
        // Found by this property: a delete dropped a null stored beside the tag, and toString read a colour from the
        // prototype.
        examples: [
          [
            { tags: [undefined, ['errands', null], SEALED, undefined, SEALED], deleted: 0, snapshot: false, colours: SEALED },
            [{ kind: 'retag', from: 'errands', to: null }],
          ],
          [
            { tags: [SEALED, SEALED, undefined, ['tostring'], null], deleted: 0, snapshot: false, colours: null },
            [{ kind: 'retag', from: 'toString', to: 'errands' }],
          ],
        ] as [Of<typeof setup>, Of<typeof command>[]][],
      },
    );
  });
});

describe('retag, at the edges', () => {
  async function db(tags: unknown[], colours?: Settings['tag_colours']) {
    const d = await openTestDb();
    await transact(d, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Tagged', tags: tags as string[] }, 't');
      if (colours) await updateSettings(w, { tag_colours: colours });
    });
    return d;
  }

  it('carries the colour a prototype name gives a tag to its new name, and stores only colours', async () => {
    const d = await db(['constructor']);
    const r = await transact(d, clock, (w) => retag(w, 'constructor', 'x'));
    const colours = (await getRecord(d, 'settings', SETTINGS_ID))?.tag_colours ?? null;
    if (tagColour('constructor') !== tagColour('x')) expect(colours).toEqual({ x: tagColour('constructor') });
    for (const v of Object.values(r.colours?.after ?? {})) expect(TAG_COLOURS).toContain(v);
  });

  it('never reads a colour from the prototype for __proto__', async () => {
    const d = await db(['__proto__'], { other: 'blue' });
    const r = await transact(d, clock, (w) => retag(w, '__proto__', 'x'));
    for (const v of Object.values(r.colours?.after ?? {})) expect(typeof v).toBe('string');
    const colours = (await getRecord(d, 'settings', SETTINGS_ID))?.tag_colours ?? {};
    for (const v of Object.values(colours)) expect(typeof v).toBe('string');
  });

  it('writes nothing for a rename to the same tag', async () => {
    const d = await openTestDb();
    await transact(d, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'A', tags: ['Errands'] }, 'a');
      await w.create('task', { kind: 'inbox', title: 'B', tags: ['errands'] }, 'b');
    });
    expect((await transact(d, clock, (w) => retag(w, 'Errands', 'errands'))).records).toEqual([]);
  });

  it('keeps what a later app stored when adding a tag', async () => {
    const d = await db(['Errands', 5, null]);
    await transact(d, clock, (w) => setTags(w, 'task', 't', { add: ['errands'] }));
    expect((await getRecord(d, 'task', 't'))?.tags).toEqual(['Errands', 5, null, 'errands']);
  });
});
