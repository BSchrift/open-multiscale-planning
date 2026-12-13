import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { anyText, fc, fuzzAsync, jsonValue, printableId, validInstant } from '../../test/fuzz';
import { transact } from '../../core/records';
import { SCENARIO_AT, widgetScenario, ZONE } from '../../core/widget-testing';
import { applyWidgetAction, recentStarts, recordOutcome } from '../../core/widgetActions';
import type { WidgetAction, WidgetActionOutcome } from '../../core/widgetActions';
import { nodeSqliteDriver } from '../../platform/node-sqlite';
import { readWidgetHistory } from './widgets';

const KEY = 'multiscale.widgetActions';
const NOW = Date.parse(SCENARIO_AT.now);

// An applied action as this device keeps it, with one field most often gone wrong in a stored copy.
const nearValidEntry = fc
  .tuple(
    fc.record({
      id: printableId(),
      kind: fc.constantFrom('start', 'startEarly', 'pause', 'undo'),
      blockId: fc.constantFrom('spec', 'dentist'),
      baseRev: printableId(8),
      afterRev: printableId(8),
      at: validInstant,
      reverse: fc.constant({ writes: [] }),
      before: fc.oneof(fc.constant(null), fc.record({ start: validInstant, end: validInstant })),
    }),
    fc.constantFrom('at', 'kind', 'before', 'id', 'undone', 'blockId', 'reverse'),
    jsonValue,
  )
  .map(([entry, field, value]) => ({ ...entry, [field]: value }));

const stored = fc.oneof(
  jsonValue.map((v) => JSON.stringify(v)),
  fc.array(jsonValue).map((v) => JSON.stringify(v)),
  anyText(),
  { weight: 3, arbitrary: fc.array(nearValidEntry, { maxLength: 4 }).map((v) => JSON.stringify(v)) },
);

describe('widget history kept on this device', () => {
  let t: Awaited<ReturnType<typeof widgetScenario>>;
  beforeAll(async () => {
    t = await widgetScenario('now', nodeSqliteDriver());
  });
  afterEach(() => localStorage.clear());

  it('reads any stored history as entries the queue can use', async () => {
    // Resume on a running block is dropped without a write, so the one database serves every run.
    const action: WidgetAction = { v: 1, id: `${NOW}-00000000-0000-4000-8000-000000000001.json`, kind: 'resume', blockId: 'spec', rev: 'r', at: SCENARIO_AT.now, target: null };
    await fuzzAsync(stored, async (raw) => {
      localStorage.setItem(KEY, raw);
      const history = readWidgetHistory();
      expect(Array.isArray(history)).toBe(true);
      for (const h of history) {
        expect(h !== null && typeof h === 'object').toBe(true);
        expect(typeof h.at).toBe('string');
        expect(h.before === null || h.before === undefined || typeof h.before === 'object').toBe(true);
      }
      recentStarts(history, NOW);
      const dropped: WidgetActionOutcome = { kind: 'dropped', action, message: '' };
      recordOutcome(history, dropped, NOW);
      const applied: WidgetActionOutcome = { kind: 'applied', action, message: '', applied: { id: action.id, kind: 'start', blockId: 'spec', baseRev: 'r', afterRev: 'r', at: action.at, reverse: { writes: [] }, before: null } };
      recordOutcome(history, applied, NOW);
      await transact(t.db, t.clock, (w) => applyWidgetAction(w, action, history, ZONE));
    }, { examples: [['{}'], ['5'], ['[null]'], ['[{"kind":"start","at":{"toString":1}}]']] });
  });

  it('reads a history that is not a list of entries as none', () => {
    for (const raw of ['{}', '[null]', '[{"kind":"start","at":{"toString":1}}]']) {
      localStorage.setItem(KEY, raw);
      expect(readWidgetHistory()).toEqual([]);
    }
  });
});
