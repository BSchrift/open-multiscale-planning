import { beforeAll, describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, printableId, title } from '../test/fuzz';
import { DAY_MS, instantMs, toInstant } from './dates';
import { nodeSqliteDriver } from '../platform/node-sqlite';
import { SCENARIO_AT, widgetScenario } from './widget-testing';
import { buildWidgetSnapshot, loadWidgetData, WIDGET_MAX_BLOCKS, WIDGET_SNAPSHOT_MAX_BYTES, WIDGET_TITLE_MAX, widgetSnapshotBytes } from './widgetSnapshot';
import type { WidgetData, WidgetRecent, WidgetSnapshot, WidgetSpace } from './widgetSnapshot';
import type { Clock } from './clock';

const KINDS = ['project', 'practice', 'oneoff', 'planning', 'inbox'];
// The format the Swift side's decoder reads. The server writes calendar events to the second (gcal's instantFormat), and
// the app writes its own that way, so every input here is to the second too.
const SWIFT_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DAY_START = Date.parse('2026-11-18T08:00:00Z');
const NOW = Date.parse(SCENARIO_AT.now);

let base: WidgetData;
let clock: Clock;
beforeAll(async () => {
  const t = await widgetScenario('now', nodeSqliteDriver());
  clock = t.clock;
  base = await loadWidgetData(t.db, t.clock);
});

// A name as long as a person might paste, in a script of four bytes a character, or any text, halves of pairs included.
const name = fc.oneof(title, fc.integer({ min: 0, max: 500 }).map((n) => '𝄞'.repeat(n)), anyText());
const space = fc.oneof(fc.constant(null), fc.record({ name, encrypted: fc.boolean() }));
const second = fc.integer({ min: 0, max: (2 * DAY_MS) / 1000 - 1 }).map((s) => toInstant(DAY_START + s * 1000));
const span = fc.integer({ min: 1, max: 240 }).map((m) => m * 60_000);
const taskKind = fc.oneof(fc.constantFrom('project', 'one_off', 'planning', 'inbox', '__proto__', 'toString', 'constructor'), printableId());

/** The example day's data with any number of its blocks, events, aims and practices, named and timed anyhow. */
const data = (): fc.Arbitrary<{ d: WidgetData; recent: WidgetRecent[] }> =>
  fc
    .record({
      blocks: fc.array(fc.record({ from: fc.nat(), title: name, space, start: second, span, kind: taskKind, started: fc.boolean() }), { maxLength: 80 }),
      events: fc.array(fc.record({ title: name, space, start: second, span }), { maxLength: 80 }),
      aims: fc.array(fc.record({ name, space }), { maxLength: 15 }),
      practices: fc.array(fc.record({ name, space }), { maxLength: 15 }),
      // Starts from the widget in the last few minutes, most of them still standing on their block.
      recent: fc.array(fc.record({ block: fc.nat(), standing: fc.boolean(), ago: fc.integer({ min: 0, max: 400 }), early: fc.boolean() }), { maxLength: 4 }),
    })
    .map((g) => {
      const blocks = g.blocks.map((b, i) => {
        const from = base.blocks[b.from % base.blocks.length]!;
        return {
          ...from,
          id: `${from.id}-${i}`,
          title: b.title,
          space: b.space as WidgetSpace | null,
          start: b.start,
          end: toInstant(instantMs(b.start) + b.span),
          task_kind: b.kind as never,
          started_at: b.started ? b.start : null,
        };
      });
      const events = g.events.map((e, i) => ({ id: `e${i}`, calendar: 'work', title: e.title, space: e.space as WidgetSpace | null, start: e.start, end: toInstant(instantMs(e.start) + e.span) }));
      const aim = base.week.aims[0]!;
      const practice = base.week.practices[0]!;
      const d: WidgetData = {
        ...base,
        blocks,
        events,
        week: {
          ...base.week,
          aims: g.aims.map((a) => ({ ...aim, name: a.name, space: a.space as WidgetSpace | null })),
          practices: g.practices.map((p) => ({ ...practice, name: p.name, space: p.space as WidgetSpace | null })),
        },
      };
      const recent: WidgetRecent[] = blocks.length
        ? g.recent.map((r, i) => {
            const b = blocks[r.block % blocks.length]!;
            const at = toInstant(NOW - r.ago * 1000);
            if (r.standing) b.started_at = at;
            return { id: `r${i}`, kind: r.early ? 'startEarly' : 'start', blockId: b.id, at, before: null };
          })
        : [];
      return { d, recent };
    });

const byStart = <T extends { start: string }>(list: readonly T[]) => [...list].sort((a, b) => instantMs(a.start) - instantMs(b.start));
const names = (s: WidgetSnapshot) => [
  ...s.blocks.flatMap((b) => [{ text: b.title, space: b.space }]),
  ...s.events.map((e) => ({ text: e.title, space: null })),
  ...(s.week?.aims ?? []).map((a) => ({ text: a.name, space: a.space })),
  ...(s.week?.practices ?? []).map((p) => ({ text: p.name, space: p.space })),
];
const wellFormed = (text: string) => Array.from(text).length <= WIDGET_TITLE_MAX && !/\p{Cs}/u.test(text);

describe('the widget snapshot', () => {
  it('fits the cap, keeps the earliest, cuts every name to a well-formed 120 characters and hides encrypted ones', () => {
    // Fifty runs: each may encode the snapshot a hundred times as the latest go to fit the cap.
    fuzz(data(), ({ d, recent }) => {
      const s = buildWidgetSnapshot(d, { clock, fromWidget: recent });
      expect(widgetSnapshotBytes(s)).toBeLessThanOrEqual(WIDGET_SNAPSHOT_MAX_BYTES);

      const sortedBlocks = byStart(d.blocks);
      expect(s.blocks.length).toBeLessThanOrEqual(WIDGET_MAX_BLOCKS);
      expect(s.blocks.map((b) => b.id)).toEqual(sortedBlocks.slice(0, s.blocks.length).map((b) => b.id));
      const sortedEvents = byStart(d.events);
      expect(s.events.length).toBeLessThanOrEqual(sortedEvents.length);
      s.events.forEach((e, i) => expect([e.start, e.end]).toEqual([sortedEvents[i]!.start, sortedEvents[i]!.end]));

      for (const { text, space: sp } of names(s)) {
        if (text !== null) expect(wellFormed(text)).toBe(true);
        if (sp) expect(wellFormed(sp.name)).toBe(true);
      }
      for (const b of s.blocks) {
        expect(KINDS).toContain(b.kind);
        if (b.space?.encrypted) expect(b.title).toBeNull();
      }
      for (const a of [...(s.week?.aims ?? []), ...(s.week?.practices ?? [])]) if (a.space?.encrypted) expect(a.name).toBeNull();

      const instants = [s.writtenAt, s.syncedAt, ...s.blocks.flatMap((b) => [b.start, b.end, b.startedAt, b.pausedAt, b.endedAt]), ...s.events.flatMap((e) => [e.start, e.end]), ...s.fromWidget.map((r) => r.at)];
      for (const at of instants) if (at !== null) expect(at).toMatch(SWIFT_INSTANT);

      for (const r of s.fromWidget) {
        expect(recent).toContainEqual(r);
        expect(s.blocks.find((b) => b.id === r.blockId)?.startedAt).toBe(r.at);
      }
    }, { runs: 50 });
  });

  it('writes a half of a pair in a title as the replacement character', () => {
    const blocks = [{ ...base.blocks[0]!, title: 'Call the dentist \uD83D' }];
    const s = buildWidgetSnapshot({ ...base, blocks, events: [{ id: 'e', calendar: 'work', title: '\uDE00 Standup', start: blocks[0]!.start, end: blocks[0]!.end }] }, { clock });
    expect(s.blocks[0]!.title).toBe('Call the dentist �');
    expect(s.events[0]!.title).toBe('� Standup');
  });

  it("draws a block of a kind named like an object's own as a project", () => {
    for (const kind of ['__proto__', 'toString', 'constructor']) {
      const blocks = [{ ...base.blocks.find((b) => !b.practice_id)!, task_kind: kind as never }];
      expect(buildWidgetSnapshot({ ...base, blocks }, { clock }).blocks[0]!.kind).toBe('project');
    }
  });
});
