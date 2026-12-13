import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { loadRetention, parsePeriod } from '../../../config/retention';
import { clockString, dayString, fc, fuzz, instant, jsonValue } from '../test/fuzz';
import { toInstant } from './dates';
import { expiryFor, trimmedLists } from './retention';
import type { Period, Retention, StoredRecord } from './retention';
import { dayIn } from '../test/fuzz-time';

const io = { read: (path: string) => readFileSync(path, 'utf8'), parse };
const committed = ['prod', 'staging'].map((env) => loadRetention(env, io));

const period: fc.Arbitrary<Period> = fc
  .record({
    years: fc.integer({ min: 0, max: 10 }),
    months: fc.integer({ min: 0, max: 24 }),
    days: fc.integer({ min: 0, max: 400 }),
    hours: fc.integer({ min: 0, max: 48 }),
    minutes: fc.integer({ min: 0, max: 120 }),
    seconds: fc.integer({ min: 0, max: 120 }),
  })
  .map((p) => ({ iso: 'P', ...p }));
const policy: fc.Arbitrary<Retention> = fc.oneof(
  fc.record({ scheduling: period, closed: period, deleted: period }),
  fc.constantFrom(...committed),
);

const pad = (n: number) => String(n).padStart(2, '0');
/** An instant in years 1 to 9998, in the app's format. */
const middleInstant = fc
  .tuple(dayIn(1, 9998), fc.integer({ min: 0, max: 86_399 }))
  .map(([d, s]) => `${d}T${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}Z`);
const when = fc.oneof(
  instant,
  middleInstant,
  dayString,
  fc.constantFrom('9999-12-31T23:59:59Z', '9999-12-31T00:00:00Z', '0000-01-01T00:00:00Z', '0000-01-01T00:00:00+14:00', '2026-03-08T10:00:00.5Z', '9999-12-31T23:59:59-14:00'),
);
const SOURCES = ['deleted_at', 'done_at', 'cancelled_at', 'end', 'answered_at', 'week_start'] as const;

const stored: fc.Arbitrary<StoredRecord> = fc
  .tuple(
    fc.dictionary(fc.constantFrom(...SOURCES), when, { noNullPrototype: true }),
    fc.dictionary(fc.string({ maxLength: 8 }), jsonValue, { maxKeys: 3, noNullPrototype: true }),
    fc.constantFrom('active', 'finished', 'dropped', 'archived'),
    fc.oneof(clockString, jsonValue),
  )
  .map(([sources, other, state, clock]) => ({ data: { ...other, ...sources, state }, clocks: { state: clock } }));
const type = fc.oneof(
  fc.constantFrom('time_block', 'block_outcome', 'week_pick', 'week_plan', 'task_completion', 'away_period', 'task', 'project', 'milestone', 'attachment', 'objective', 'memo'),
  fc.string({ maxLength: 12 }),
);

const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

describe('expiryFor', () => {
  it('R1: reads any record, and gives no expiry or a four-digit instant', () => {
    fuzz(type, stored, policy, fc.option(stored, { nil: undefined }), (t, record, p, parent) => {
      const r = expiryFor(t, record, p, parent);
      if (r !== null) expect(r).toMatch(INSTANT);
    });
  });

  it('R2: a deleted record expires no sooner than it was deleted', () => {
    fuzz(type, stored, middleInstant, policy, (t, record, deleted, p) => {
      const r = expiryFor(t, { ...record, data: { ...record.data, deleted_at: deleted } }, p);
      expect(r === null || r >= toInstant(Date.parse(deleted))).toBe(true);
    });
  });

  it('fixed expiries', () => {
    const none: Period = { iso: 'PT0S', years: 0, months: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
    const p: Retention = { scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') };
    // Once '+010000-01-30T00:00:00Z', which sorts before now, so the record went at once.
    expect(expiryFor('task', { data: { deleted_at: '9999-12-31T00:00:00Z' }, clocks: {} }, p)).toBe('9999-12-31T23:59:59Z');
    expect(expiryFor('away_period', { data: { end: '9999-12-31' }, clocks: {} }, p)).toBe('9999-12-31T23:59:59Z');
    // Once '-000001-12-31T10:00:00Z'.
    expect(expiryFor('task', { data: { deleted_at: '0000-01-01T00:00:00+14:00' }, clocks: {} }, { ...p, deleted: none })).toBe('0000-01-01T00:00:00Z');
    // Once in 1951: years under 100 were read as 1900 and on.
    expect(expiryFor('task', { data: { deleted_at: '0050-06-01T00:00:00Z' }, clocks: {} }, p)).toBe('0050-07-01T00:00:00Z');
  });
});

describe('trimmedLists', () => {
  const lists = fc.record({
    slip_log: fc.array(fc.oneof(fc.record({ at: when }), jsonValue), { maxLength: 5 }),
    plan_stretch: fc.record({ one_offs: fc.array(fc.oneof(fc.record({ end: when }), jsonValue), { maxLength: 5 }), other: jsonValue }),
  });
  const listType = fc.constantFrom('project', 'settings');
  const now = middleInstant.map(Date.parse);
  const listOf = (t: string, data: Record<string, unknown>) => (t === 'project' ? data.slip_log : (data.plan_stretch as { one_offs: unknown[] }).one_offs) as unknown[];
  const isSubsequence = (part: unknown[], whole: unknown[]) => {
    let i = 0;
    for (const x of whole) if (i < part.length && part[i] === x) i++;
    return i === part.length;
  };
  const applied = (data: Record<string, unknown>, changed: Record<string, unknown>) => ({ ...data, ...changed });

  it('R3: only takes entries out, in order, and leaves its input be', () => {
    fuzz(listType, lists, policy, now, (t, data, p, at) => {
      const before = structuredClone(data);
      const changed = trimmedLists(t, data, p, at);
      expect(data).toEqual(before);
      if (Object.keys(changed).length === 0) return;
      const kept = listOf(t, applied(data, changed));
      expect(kept.length).toBeLessThan(listOf(t, data).length);
      expect(isSubsequence(kept, listOf(t, data))).toBe(true);
    });
  });

  it('R4: trimming twice changes nothing more, and later trims keep less', () => {
    fuzz(listType, lists, policy, now, now, (t, data, p, a, b) => {
      const [early, late] = a <= b ? [a, b] : [b, a];
      const once = applied(data, trimmedLists(t, data, p, early));
      expect(trimmedLists(t, once, p, early)).toEqual({});
      const later = listOf(t, applied(data, trimmedLists(t, data, p, late)));
      expect(isSubsequence(later, listOf(t, once))).toBe(true);
    });
  });
});
