import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue } from '../../test/fuzz';
import { stickyValue } from './store';

// The initial values the app's sticky state starts from, of each type it keeps.
const initial = fc.constantFrom<unknown>(false, [], 0, 1, '', 'welcome', 'calendar');
const stored = fc.oneof(jsonValue.map((v) => JSON.stringify(v)), anyText(), fc.constant(null));

const kind = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

describe('sticky state as stored', () => {
  it("reads anything stored as a value of the initial's type, and one of that type as stored", () => {
    fuzz(initial, stored, (init, raw) => {
      const value = stickyValue(raw, init);
      expect(kind(value)).toBe(kind(init));
      let parsed: unknown;
      try {
        parsed = raw === null ? undefined : JSON.parse(raw);
      } catch {
        parsed = undefined;
      }
      if (parsed !== undefined && kind(parsed) === kind(init)) expect(value).toEqual(parsed);
    });
  });

  it('reads a list stored as null or an object as the initial empty list', () => {
    expect(stickyValue('null', [])).toEqual([]);
    expect(stickyValue('{}', [])).toEqual([]);
    expect(stickyValue('{"date":"2026-11-18","id":"b"}', null)).toEqual({ date: '2026-11-18', id: 'b' });
  });
});
