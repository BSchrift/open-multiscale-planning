import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue } from '../test/fuzz';
import { readSeen, WHATS_NEW_IDS_KEY, WHATS_NEW_KEY, writeSeen } from './whatsNew';

// What a device might hold under each key: anything an older or newer bundle wrote, or any text at all.
const stored = fc.oneof(
  fc.constant(null),
  anyText(),
  jsonValue.map((v) => JSON.stringify(v)),
  fc.array(fc.integer()).map((ids) => JSON.stringify(ids)),
  fc.integer().map(String),
);

const storeOf = (ids: string | null, newest: string | null, blocked = false) => {
  const values = new Map<string, string>();
  if (ids !== null) values.set(WHATS_NEW_IDS_KEY, ids);
  if (newest !== null) values.set(WHATS_NEW_KEY, newest);
  return {
    getItem: (k: string) => {
      if (blocked) throw new Error('blocked');
      return values.get(k) ?? null;
    },
    setItem: (k: string, v: string) => void values.set(k, v),
  };
};

describe("What's new, seen", () => {
  it('reads whatever is stored as nothing, whole-number ids, or a whole-number newest', () => {
    fuzz(stored, stored, fc.boolean(), (ids, newest, blocked) => {
      const seen = readSeen(storeOf(ids, newest, blocked));
      if (seen === null) return;
      if ('ids' in seen) expect([...seen.ids].every(Number.isInteger)).toBe(true);
      else expect(Number.isInteger(seen.newest)).toBe(true);
    });
  });

  it('remembers every line written as seen, and every line seen before', () => {
    const entries = fc.array(fc.record({ id: fc.integer(), text: anyText() }));
    fuzz(stored, stored, entries, (ids, newest, list) => {
      const store = storeOf(ids, newest);
      const before = readSeen(store);
      writeSeen(list, store);
      const after = readSeen(store);
      if (!after || !('ids' in after)) throw new Error(`expected ids, got ${JSON.stringify(after)}`);
      for (const e of list) expect(after.ids.has(e.id)).toBe(true);
      if (before && 'ids' in before) for (const id of before.ids) expect(after.ids.has(id)).toBe(true);
    });
  });
});
