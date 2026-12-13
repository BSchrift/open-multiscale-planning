import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, fuzzAsync, jsonValue, longText, printableId, validInstant } from '../test/fuzz';
import { moveBlock } from './blocks';
import { DAY_MS, instantMs, toInstant } from './dates';
import { blocksInRange } from './queries';
import { getRecord, transact } from './records';
import type { Writer } from './records';
import { nodeSqliteDriver } from '../platform/node-sqlite';
import { SCENARIO_AT, widgetScenario, ZONE } from './widget-testing';
import { applyWidgetAction, parseWidgetAction, recordOutcome } from './widgetActions';
import type { AppliedWidgetAction, WidgetAction, WidgetActionKind } from './widgetActions';
import { blockRev } from './widgetSnapshot';

const KINDS: WidgetActionKind[] = ['start', 'startEarly', 'pause', 'resume', 'undo'];
const ACTION_KEYS = ['v', 'id', 'kind', 'blockId', 'rev', 'at', 'target'];
const ID = /^\d{13}-[0-9A-Fa-f-]{36}\.json$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

// A queued file's name, as an intent writes it, in either case of hex, and the near misses around it.
const ms = fc.integer({ min: 1e12, max: 9_999_999_999_999 });
const validId = fc.tuple(ms, fc.uuid(), fc.boolean()).map(([t, uuid, upper]) => `${t}-${upper ? uuid.toUpperCase() : uuid}.json`);
const actionId = fc.oneof(
  { weight: 4, arbitrary: validId },
  { weight: 1, arbitrary: anyText() },
  {
    weight: 2,
    arbitrary: fc.tuple(fc.uuid(), fc.constantFrom(
      (u: string) => `${'1'.repeat(12)}-${u}.json`,
      (u: string) => `${'1'.repeat(14)}-${u}.json`,
      (u: string) => `1700000000000-${u}`,
      (u: string) => `1700000000000-${u}.JSON`,
      (u: string) => `1700000000000-${u}.json\n`,
      (u: string) => `1700000000000-${u.slice(1)}.json`,
      (u: string) => `1700000000000-${u}0.json`,
    )).map(([uuid, miss]) => miss(uuid)),
  },
);

const validAction = (id: fc.Arbitrary<string>): fc.Arbitrary<WidgetAction> =>
  fc
    .record({
      id,
      kind: fc.constantFrom(...KINDS),
      blockId: anyText({ minLength: 1, maxLength: 200 }),
      rev: printableId(32),
      at: validInstant,
      target: validId,
    })
    .map((a) => ({ v: 1, ...a, target: a.kind === 'undo' ? a.target : null }));

// For one name, the text its file might hold: anything, any JSON, or what an intent writes with one field gone wrong.
const fileText = (id: string) =>
  fc.oneof(
    anyText(),
    jsonValue.map((v) => JSON.stringify(v)),
    fc
      .tuple(validAction(fc.constant(id)), fc.constantFrom(...ACTION_KEYS), jsonValue)
      .map(([a, key, value]) => JSON.stringify({ ...a, [key]: value })),
  );
const file = actionId.chain((id) => fc.tuple(fc.constant(id), fileText(id)));

describe('reading a queued widget action', () => {
  it('reads any file as exactly what an intent writes, or nothing', () => {
    fuzz(file, ([id, text]) => {
      const a = parseWidgetAction(id, text);
      if (a === null) return;
      expect(Object.keys(a).sort()).toEqual([...ACTION_KEYS].sort());
      expect(a.id).toBe(id);
      expect(a.id).toMatch(ID);
      expect(KINDS).toContain(a.kind);
      expect(a.blockId.length).toBeGreaterThanOrEqual(1);
      expect(a.blockId.length).toBeLessThanOrEqual(200);
      expect(a.rev.length).toBeGreaterThanOrEqual(1);
      expect(a.rev.length).toBeLessThanOrEqual(32);
      if (a.kind === 'undo') expect(a.target).toMatch(ID);
      else expect(a.target).toBeNull();
      expect(a.at).toMatch(INSTANT);
      expect(toInstant(Date.parse(a.at))).toBe(a.at);
    });
  });

  it('reads back every action an intent writes, whatever else the file holds', () => {
    const extra = fc.dictionary(printableId().filter((k) => !ACTION_KEYS.includes(k)), jsonValue, { maxKeys: 3 });
    fuzz(validAction(validId), extra, (a, more) => {
      const text = JSON.stringify({ ...a, ...more });
      fc.pre(text.length <= 4096);
      expect(parseWidgetAction(a.id, text)).toEqual(a);
    });
  });

  it('refuses a tap at a time no calendar has', () => {
    const id = '1763485441000-00000000-0000-4000-8000-000000000001.json';
    const action = (at: string) => JSON.stringify({ v: 1, id, kind: 'start', blockId: 'spec', rev: 'r', at, target: null });
    expect(parseWidgetAction(id, action('2026-11-18T17:04:01Z'))).not.toBeNull();
    expect(parseWidgetAction(id, action('2026-02-30T12:00:00Z'))).toBeNull();
    expect(parseWidgetAction(id, action('2026-01-01T24:00:00Z'))).toBeNull();
  });

  it('refuses a file past 4096 characters, and anything but an object', () => {
    const id = '1763485441000-00000000-0000-4000-8000-000000000001.json';
    const json = JSON.stringify({ v: 1, id, kind: 'start', blockId: 'spec', rev: 'r', at: '2026-11-18T17:04:01Z', target: null });
    expect(parseWidgetAction(id, json.padEnd(4096, ' '))).not.toBeNull();
    expect(parseWidgetAction(id, json.padEnd(4097, ' '))).toBeNull();
    expect(parseWidgetAction(id, longText(4097))).toBeNull();
    for (const text of ['5', '[]', 'null', '"x"']) expect(parseWidgetAction(id, text)).toBeNull();
  });
});

// The widget's queue applied against the example day: taps in any order, on drawings current or stale, with
// duplicates, undos and another device's moves among them.
const BLOCKS = ['spec', 'dentist', 'prs', 'piano', 'notes', 'run', 'gone'];
const NOW = Date.parse(SCENARIO_AT.now);
// Up to a day back, for taps queued while the app was away, and up to 5 minutes ahead, for a device clock out of order.
const tapAt = fc.integer({ min: 1, max: (DAY_MS + 5 * 60_000) / 1000 }).map((s) => toInstant(NOW - DAY_MS + s * 1000));
const op = fc.oneof(
  fc.record({ op: fc.constantFrom<Exclude<WidgetActionKind, 'undo'>>('start', 'startEarly', 'pause', 'resume'), block: fc.constantFrom(...BLOCKS), stale: fc.boolean(), at: tapAt }),
  fc.record({ op: fc.constant('undo' as const), target: fc.nat(), block: fc.constantFrom(...BLOCKS), stale: fc.boolean(), at: tapAt }),
  fc.record({ op: fc.constant('duplicate' as const), which: fc.nat() }),
  fc.record({ op: fc.constant('move' as const), block: fc.constantFrom(...BLOCKS.slice(0, 5)), by: fc.integer({ min: -120, max: 120 }) }),
);

const TIMES = ['start', 'end', 'started_at', 'paused_at', 'paused_min'] as const;
type Times = Partial<Record<(typeof TIMES)[number], unknown>>;

async function revOf(w: Writer, id: string): Promise<string> {
  const record = await getRecord(w.sql, 'time_block', id);
  if (!record) return 'none';
  const from = instantMs(record.start);
  const row = (await blocksInRange(w.sql, { from_utc: toInstant(from), to_utc: toInstant(from + 1000) })).find((b) => b.id === id);
  return row ? blockRev(row) : 'none';
}
const timesOf = async (w: Writer, id: string): Promise<Times> => {
  const r = (await getRecord(w.sql, 'time_block', id)) as Times | undefined;
  return Object.fromEntries(TIMES.map((k) => [k, r?.[k] ?? null]));
};
const allBlocks = (w: Writer) => w.sql.all('SELECT * FROM records WHERE type = :type ORDER BY id', { type: 'time_block' });

describe('applying the widget queue', () => {
  it('drops what it should without a write, applies each tap once, and Undo puts the times back', async () => {
    let n = 0;
    await fuzzAsync(fc.array(op, { minLength: 1, maxLength: 8, size: 'max' }), async (ops) => {
      const t = await widgetScenario('now', nodeSqliteDriver());
      let history: AppliedWidgetAction[] = [];
      const applied: { action: WidgetAction; before: Times }[] = [];
      // The revs of the drawing the widget had when the run began: a tap on it after any change is stale.
      const held = new Map<string, string>();
      await transact(t.db, t.clock, async (w) => {
        for (const id of BLOCKS) held.set(id, await revOf(w, id));
      });
      for (const o of ops) {
        await transact(t.db, t.clock, async (w) => {
          if (o.op === 'move') {
            const r = await getRecord(w.sql, 'time_block', o.block);
            if (r) await moveBlock(w, o.block, { start: toInstant(instantMs(r.start) + o.by * 60_000), end: toInstant(instantMs(r.end) + o.by * 60_000) });
            return;
          }
          let action: WidgetAction;
          if (o.op === 'duplicate') {
            if (!applied.length) return;
            action = applied[o.which % applied.length]!.action;
          } else {
            // An undo is for one of the taps applied, on its block, as the widget offers it.
            const undoing = o.op === 'undo' && applied.length ? applied[o.target % applied.length]!.action : null;
            const block = undoing?.blockId ?? o.block;
            const rev = o.stale ? held.get(block)! : await revOf(w, block);
            const target = o.op === 'undo' ? (undoing?.id ?? validIdFor(++n)) : null;
            action = { v: 1, id: `${instantMs(o.at)}-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}.json`, kind: o.op, blockId: block, rev, at: o.at, target };
          }
          const rowsBefore = await allBlocks(w);
          const timesBefore = await timesOf(w, action.blockId);
          const outcome = await applyWidgetAction(w, action, history, ZONE);
          if (o.op === 'duplicate') expect(outcome.kind).toBe('duplicate');
          if (outcome.kind !== 'applied') expect(await allBlocks(w)).toEqual(rowsBefore);
          else {
            if (action.kind === 'undo') {
              const target = applied.find((a) => a.action.id === action.target)!;
              expect(await timesOf(w, action.blockId)).toEqual(target.before);
            }
            applied.push({ action, before: timesBefore });
          }
          const next = recordOutcome(history, outcome, t.clock.now());
          for (const h of next) expect(instantMs(h.at)).toBeGreaterThan(t.clock.now() - DAY_MS);
          const undone = outcome.kind === 'applied' && action.kind === 'undo' ? action.target : null;
          expect(next.slice(0, history.length)).toEqual(history.map((h) => (h.id === undone ? { ...h, undone: true } : h)));
          expect(next.length).toBe(history.length + (outcome.kind === 'applied' ? 1 : 0));
          history = next;
        });
      }
    }, { runs: 25 });
  });
});

const validIdFor = (n: number) => `1700000000000-00000000-0000-4000-8000-${String(n).padStart(12, '0')}.json`;
