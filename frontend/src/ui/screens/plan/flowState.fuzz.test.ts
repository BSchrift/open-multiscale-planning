import { afterEach, describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue, printableId, validDay, validInstant } from '../../../test/fuzz';
import type { PlanProgress } from '../../../core/types';
import { flowOf, goToStep, logChange, markDone, progressOf, readFlow, savedNote, stepOf, unlogChange, withProgress } from './flowState';
import type { PlanFlow, StepKey } from './flowState';

afterEach(() => localStorage.clear());

const KEY = 'multiscale.plan.flow';
const STEPS: StepKey[] = ['start', 'goals', 'practices', 'projects', 'inbox', 'finish'];
const FIVE: StepKey[] = ['goals', 'practices', 'projects', 'inbox', 'finish'];
const SIX: StepKey[] = ['start', ...FIVE];
const FLOW_KEYS = ['begun', 'step', 'stepKey', 'done', 'seen', 'note', 'changes', 'restart', 'begunOn', 'inbox', 'for', 'at'];
const isStepKey = (s: unknown) => typeof s === 'string' && (STEPS as string[]).includes(s);
const textOrNull = (v: unknown) => v === null || typeof v === 'string';

/** Every field of the flow has the type the screens read it as. */
function expectTyped(f: PlanFlow) {
  expect(typeof f.begun).toBe('boolean');
  expect(Number.isFinite(f.step)).toBe(true);
  expect(f.stepKey === null || isStepKey(f.stepKey)).toBe(true);
  expect(f.done.every(isStepKey) && f.seen.every(isStepKey)).toBe(true);
  expect(typeof f.note).toBe('string');
  expect(f.changes.every((c) => c !== null && typeof c === 'object' && typeof c.key === 'string' && typeof c.text === 'string')).toBe(true);
  expect(typeof f.restart).toBe('boolean');
  expect(textOrNull(f.begunOn) && textOrNull(f.for) && textOrNull(f.at)).toBe(true);
  expect(f.inbox === null || (Array.isArray(f.inbox) && f.inbox.every((id) => typeof id === 'string'))).toBe(true);
}

const steps = fc.subarray(STEPS);
const validFlow: fc.Arbitrary<PlanFlow> = fc.record({
  begun: fc.boolean(),
  step: fc.integer({ min: 0, max: 4 }),
  stepKey: fc.oneof(fc.constant(null), fc.constantFrom(...STEPS)),
  done: steps,
  seen: steps,
  note: anyText(),
  changes: fc.array(fc.record({ key: anyText(), text: anyText() }), { maxLength: 3 }),
  restart: fc.boolean(),
  begunOn: fc.oneof(fc.constant(null), validDay),
  inbox: fc.oneof(fc.constant(null), fc.array(printableId(), { maxLength: 3 })),
  for: fc.oneof(fc.constant(null), validDay),
  at: fc.oneof(fc.constant(null), validInstant),
});

// What this device or another version might have stored: anything, or a flow with one field of another type.
const stored = fc.oneof(
  jsonValue.map((v) => JSON.stringify(v)),
  anyText(),
  fc.tuple(validFlow, fc.constantFrom(...FLOW_KEYS), jsonValue).map(([f, key, v]) => JSON.stringify({ ...f, [key]: v })),
);

describe('planning ahead, as stored', () => {
  it('reads anything stored as a flow of the right types, which every change can build on', () => {
    fuzz(stored, (raw) => {
      expectTyped(flowOf(raw));
      localStorage.setItem(KEY, raw);
      expectTyped(readFlow());
      goToStep('projects');
      markDone('goals');
      logChange('k', 'Changed');
      unlogChange('k');
      expectTyped(readFlow());
    });
  });

  it('reads back any flow as written, with fields of other versions kept', () => {
    const extra = fc.tuple(printableId().filter((k) => !FLOW_KEYS.includes(k)), jsonValue);
    fuzz(validFlow, extra, (f, [key, value]) => {
      const written = { ...f, [key]: value };
      expect(flowOf(JSON.stringify(written))).toEqual(written);
    });
  });

  it('shows one of the steps on offer, whatever is stored', () => {
    fuzz(stored, fc.constantFrom(FIVE, SIX), (raw, offered) => expect(offered).toContain(stepOf(flowOf(raw), offered)));
  });

  it('keeps a field another version stored and writes it back', () => {
    expect(flowOf('{"x":1}')).toMatchObject({ x: 1, begun: false });
    localStorage.setItem(KEY, '{"x":1}');
    goToStep('goals');
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ x: 1, stepKey: 'goals' });
  });
});

describe("another device's progress", () => {
  const ON = '2026-12-26';
  const quarters = { plan_cadence: { every: 1, unit: 'quarters' as const }, plan_stretch: { last_planned: '2026-10-01' } };
  const good = {
    for: '2027-01-01',
    step: 'projects',
    done: ['goals', 'practices'],
    seen: ['goals', 'practices', 'projects'],
    begun_on: '2026-12-24',
    note: 'Fewer projects',
    at: '2026-12-26T10:00:00.000Z',
  };
  const progress = fc.oneof(
    jsonValue,
    fc.record({
      for: fc.oneof(fc.constant(good.for), jsonValue),
      step: fc.oneof(fc.constantFrom<unknown>(...STEPS, 'toString', 'constructor', '__proto__'), jsonValue),
      done: fc.oneof(steps, jsonValue),
      seen: fc.oneof(steps, jsonValue),
      begun_on: fc.oneof(fc.constant(good.begun_on), jsonValue),
      note: fc.oneof(fc.constant(good.note), jsonValue),
      at: fc.oneof(fc.constant(good.at), jsonValue),
    }),
  );

  it('brings in progress of any shape without throwing, keeping every field its type', () => {
    fuzz(stored, progress, (raw, p) => {
      const view = withProgress(flowOf(raw), { ...quarters, plan_progress: p as PlanProgress }, ON);
      expectTyped(view);
    }, {
      examples: [
        ['', { ...good, step: 'toString' }],
        ['', { ...good, done: null }],
        ['', { ...good, note: {} }],
        ['', { ...good, for: { toString: 1 } }],
      ] as [string, unknown][],
    });
  });

  it("leaves progress at a step named like an object's own behind", () => {
    const own = flowOf(null);
    for (const step of ['toString', 'constructor', '__proto__']) {
      expect(withProgress(own, { ...quarters, plan_progress: { ...good, step } }, ON)).toBe(own);
    }
    expect(withProgress(own, { ...quarters, plan_progress: { ...good, note: {} } as never }, ON).note).toBe('');
  });
});

describe('the note', () => {
  // Every kind of space, including U+0085, which trim() leaves.
  const SPACES = [' ', '\t', '\n', '\r', '\v', '\f', '\u0085', '\u00a0', '\u1680', '\u2000', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff'];
  const blank = fc.array(fc.constantFrom(...SPACES), { maxLength: 8 }).map((a) => a.join(''));
  const begun = (note: string): PlanFlow => ({ ...flowOf(null), begun: true, for: '2027-01-01', stepKey: 'finish', at: '2026-12-26T10:00:00.000Z', note });

  it('is no note when it holds only space, on Finish and when shared', () => {
    fuzz(blank, (note) => {
      expect(savedNote(note)).toBeNull();
      expect(progressOf(begun(note))!.note).toBeNull();
    }, { examples: [['   '], ['\u0085'], [' \t\n\u3000']] });
  });

  it('keeps any other note as typed, without the space around it', () => {
    const words = anyText({ minLength: 1 }).filter((t) => /[^\s\p{White_Space}]/u.test(t));
    fuzz(blank, words, blank, (before, typed, after) => {
      const note = savedNote(before + typed + after);
      expect(note).toBe(savedNote(typed));
      expect(note).toMatch(/^[^\s\p{White_Space}]/u);
      // Node 26's V8 (14.6) fails a lone [class] before $ with the u flag when the last character is outside the BMP,
      // so the class takes a +, which asks the same of the last character.
      expect(note).toMatch(/[^\s\p{White_Space}]+$/u);
      expect(typed).toContain(note);
      expect(progressOf(begun(before + typed + after))!.note).toBe(note);
    });
  });
});
