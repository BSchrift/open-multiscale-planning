import { describe, expect, it } from 'vitest';
import { WHATS_NEW } from '../whatsNew';
import { entriesFromFiles, newestId, readSeen, unseenEntries, WHATS_NEW_IDS_KEY, WHATS_NEW_KEY, WHATS_NEW_SHOWN, writeEverySeen, writeSeen } from './whatsNew';
import type { WhatsNewEntry } from './whatsNew';

/** Lines 1 to n, newest first, as whatsNew.ts gives them. */
const lines = (n: number): WhatsNewEntry[] => Array.from({ length: n }, (_, i) => ({ id: n - i, text: `Line ${n - i}.` }));
const ids = (entries: readonly WhatsNewEntry[]) => entries.map((e) => e.id);

function memoryStore(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
}

/** What a device that saw these ids remembers. */
const sawIds = (...seen: number[]) => ({ ids: new Set(seen) });
/** What a device remembers from a bundle before lines were named by date: only the newest it saw. */
const sawUpTo = (newest: number) => ({ newest });

describe("what's new", () => {
  it('shows only the lines this device has not seen, newest first', () => {
    expect(ids(unseenEntries(lines(5), sawIds(1, 2, 3)))).toEqual([5, 4]);
  });

  it('shows a line written before one the device has seen but shipped after it', () => {
    // Lines are named by when they were written, so 3, from a change merged late, reaches a phone that already saw 4.
    expect(ids(unseenEntries(lines(5), sawIds(1, 2, 4)))).toEqual([5, 3]);
  });

  it('shows nothing once the device has seen every line, or more from a bundle since rolled back', () => {
    expect(unseenEntries(lines(5), sawIds(1, 2, 3, 4, 5))).toEqual([]);
    expect(unseenEntries(lines(5), sawIds(1, 2, 3, 4, 5, 6, 7))).toEqual([]);
  });

  it('shows the lines of several missed updates together', () => {
    // Seen up to 2 in one update; 3 and 4 came in a second, 5 in a third, all while the phone was away.
    expect(ids(unseenEntries(lines(5), sawIds(1, 2)))).toEqual([5, 4, 3]);
  });

  it(`keeps to the newest ${WHATS_NEW_SHOWN}, dropping older ones quietly`, () => {
    expect(ids(unseenEntries(lines(10), sawIds(1)))).toEqual([10, 9, 8, 7, 6, 5]);
  });

  it('shows the lines newer than the newest seen to a device whose last bundle remembered only that', () => {
    expect(ids(unseenEntries(lines(5), sawUpTo(3)))).toEqual([5, 4]);
    expect(unseenEntries(lines(5), sawUpTo(7))).toEqual([]);
  });

  it('shows the newest lines to a device that ran the app before it recorded any, as one updating to this release does', () => {
    expect(ids(unseenEntries(lines(3), null))).toEqual([3, 2, 1]);
    expect(unseenEntries(lines(9), null)).toHaveLength(WHATS_NEW_SHOWN);
  });

  it('takes the newest id, which a new install records as seen', () => {
    expect(newestId(lines(4))).toBe(4);
    expect(newestId([])).toBe(0);
  });

  it('remembers every line seen on the device, and still the newest for bundles that read only that', () => {
    const store = memoryStore();
    expect(readSeen(store)).toBeNull();
    writeSeen(lines(4), store);
    expect(readSeen(store)).toEqual(sawIds(1, 2, 3, 4));
    expect(store.values.get(WHATS_NEW_KEY)).toBe('4');
  });

  it('adds to what it remembers, so lines seen in a newer bundle stay seen after a roll back', () => {
    const store = memoryStore();
    writeSeen(lines(6), store);
    writeSeen(lines(4), store);
    expect(readSeen(store)).toEqual(sawIds(1, 2, 3, 4, 5, 6));
    expect(store.values.get(WHATS_NEW_KEY)).toBe('6');
  });

  it('reads the newest seen from a bundle before lines were named by date, and nothing from a value it never wrote', () => {
    expect(readSeen(memoryStore({ [WHATS_NEW_KEY]: '23' }))).toEqual(sawUpTo(23));
    expect(readSeen(memoryStore({ [WHATS_NEW_KEY]: 'soon' }))).toBeNull();
    expect(readSeen(memoryStore({ [WHATS_NEW_KEY]: '23', [WHATS_NEW_IDS_KEY]: '{"not":"a list"}' }))).toEqual(sawUpTo(23));
    // A device with a newest from an older bundle and the ids from this one goes by the ids.
    expect(readSeen(memoryStore({ [WHATS_NEW_KEY]: '23', [WHATS_NEW_IDS_KEY]: '[1,2]' }))).toEqual(sawIds(1, 2));
  });

  it("builds the lines from whatsNew/'s files, named by their ids, newest first", () => {
    expect(entriesFromFiles({ './whatsNew/2.txt': 'Two.\n', './whatsNew/202612011530.txt': ' Dated.\n', './whatsNew/10.txt': 'Ten.' })).toEqual([
      { id: 202612011530, text: 'Dated.' },
      { id: 10, text: 'Ten.' },
      { id: 2, text: 'Two.' },
    ]);
  });

  it('records every line as seen without the lines, for a page that cannot load them', () => {
    const store = memoryStore({ [WHATS_NEW_IDS_KEY]: '[1,2]' });
    writeEverySeen(store);
    expect(unseenEntries(lines(5), readSeen(store))).toEqual([]);
    expect(unseenEntries([{ id: 203012312359, text: 'Late.' }], readSeen(store))).toEqual([]);
  });

  it('carries on when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readSeen(blocked)).toBeNull();
    expect(() => writeSeen(lines(1), blocked)).not.toThrow();
    expect(() => writeEverySeen(blocked)).not.toThrow();
  });
});

/** The lines before ids were named by date, numbered in turn. */
const NUMBERED = 23;

describe("whatsNew/'s lines", () => {
  it('each have their own whole-number id, newest first, so a device can tell which it has seen', () => {
    for (const entry of WHATS_NEW) expect(Number.isInteger(entry.id) && entry.id > 0, `${entry.id}`).toBe(true);
    for (let i = 1; i < WHATS_NEW.length; i++) expect(WHATS_NEW[i]!.id, WHATS_NEW[i]!.text).toBeLessThan(WHATS_NEW[i - 1]!.id);
  });

  it('after the numbered ones, are named by the UTC minute they were written, as yyyymmddhhmm', () => {
    const minute = (at: Date) => Number(at.toISOString().replace(/\D/g, '').slice(0, 12));
    const latest = minute(new Date(Date.now() + 86_400_000));
    for (const { id } of WHATS_NEW.filter((e) => e.id > NUMBERED)) {
      const [, y, mo, d, h, mi] = String(id).match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/) ?? [];
      const at = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)));
      expect(!isNaN(at.getTime()) && minute(at) === id, `${id} is a real minute`).toBe(true);
      expect(id, `${id} is from Dec 2026 on`).toBeGreaterThanOrEqual(202612010000);
      expect(id, `${id} isn't in the future`).toBeLessThanOrEqual(latest);
    }
  });

  it('are each one short plain sentence, with no pull request or version in it', () => {
    for (const { text } of WHATS_NEW) {
      expect(text, 'starts with a capital and ends with a full stop').toMatch(/^[A-Z].*\.$/);
      expect(text.slice(0, -1), 'one sentence').not.toMatch(/[.!?] /);
      expect(text, 'no pull request number').not.toMatch(/#\d/);
      expect(text, 'no version or commit').not.toMatch(/\b\d+\.\d+\.\d+\b|\b[0-9a-f]{7,}\b/);
      expect(text.length, text).toBeLessThanOrEqual(100);
    }
  });
});
