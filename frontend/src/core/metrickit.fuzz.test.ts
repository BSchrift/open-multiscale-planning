import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue } from '../test/fuzz';
import { dailyAttributes, exceptionAttributes, topFrame } from './metrickit';
import type { MetricDay, MetricException } from './metrickit';

// What the native plugin might hand over: MetricKit's JSON as it should be, values of the wrong type, and anything at all.
const plausible = fc.constantFrom<unknown>(null, -1, 1.5, 2 ** 60, 'abc', 0, 42, 'App');
const value = fc.oneof(plausible, jsonValue, anyText({ maxLength: 8 }));
const frameTree = fc.letrec<{ frame: unknown }>((tie) => ({
  frame: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    value,
    fc.record(
      {
        binaryName: fc.oneof(fc.constantFrom('App', 'libsystem_kernel.dylib', ''), value),
        offsetIntoBinaryTextSegment: fc.oneof(fc.nat(), value),
        sampleCount: fc.oneof(fc.nat(), jsonValue),
        subFrames: fc.oneof(fc.array(tie('frame'), { maxLength: 3 }), value),
      },
      { requiredKeys: [] },
    ),
  ),
})).frame;
const callStackTree = fc.oneof(
  jsonValue,
  fc.record({
    callStacks: fc.oneof(
      jsonValue,
      fc.array(
        fc.oneof(
          value,
          fc.record(
            { threadAttributed: fc.oneof(fc.boolean(), value), callStackRootFrames: fc.oneof(fc.array(frameTree, { maxLength: 4 }), jsonValue) },
            { requiredKeys: [] },
          ),
        ),
        { maxLength: 3 },
      ),
    ),
  }),
) as fc.Arbitrary<MetricException['callStackTree']>;

const FRAME = /^.+\+0x[0-9a-f]+$/s;
const finiteNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const tree = (frames: unknown) => ({ callStacks: [{ threadAttributed: true, callStackRootFrames: frames }] }) as MetricException['callStackTree'];

describe('MetricKit reports', () => {
  it('finds the top frame of any call stack tree, as a binary and a hex offset, or none', () => {
    fuzz(callStackTree, (t) => {
      const frame = topFrame(t);
      if (frame !== undefined) expect(frame).toMatch(FRAME);
    }, {
      examples: [
        [tree([{ binaryName: 'App', offsetIntoBinaryTextSegment: null, sampleCount: 3 }])],
        [tree({})],
        [{ callStacks: [null] } as never],
        [tree([{ binaryName: 'App', offsetIntoBinaryTextSegment: 1, sampleCount: { toString: 1 } }])],
      ],
    });
  });

  it('names no frame from an offset that is not a whole number', () => {
    for (const offset of ['abc', -1, 1.5, null]) {
      expect(topFrame(tree([{ binaryName: 'App', offsetIntoBinaryTextSegment: offset, sampleCount: 3 }]))).toBeUndefined();
    }
    expect(topFrame(tree([{ binaryName: 'App', offsetIntoBinaryTextSegment: 0xabc, sampleCount: 3 }]))).toBe('App+0xabc');
  });

  it("reports a day's numbers only as finite numbers", () => {
    const number = fc.oneof(fc.double(), jsonValue, fc.constant(1e307));
    const day = fc.record({
      day: fc.oneof(fc.constant('2026-11-18'), jsonValue),
      cpuSeconds: number,
      gpuSeconds: number,
      cellularBytes: number,
      wifiBytes: number,
      foregroundSeconds: number,
      backgroundSeconds: number,
      hangSeconds: number,
    }) as fc.Arbitrary<MetricDay>;
    fuzz(day, (d) => {
      const { 'energy.day': named, ...numbers } = dailyAttributes(d);
      if (named !== undefined) expect(typeof named).toBe('string');
      for (const n of Object.values(numbers)) expect(finiteNumber(n)).toBe(true);
    });
    expect(dailyAttributes({ day: '2026-11-18', cpuSeconds: 1e307 })).toEqual({ 'energy.day': '2026-11-18' });
  });

  it('reports any exception with a kind and only finite numbers', () => {
    const exception = fc.record({ kind: fc.oneof(fc.constantFrom('cpu', 'disk'), jsonValue), cpuSeconds: value, diskBytes: value, callStackTree }, { requiredKeys: [] }) as fc.Arbitrary<MetricException>;
    fuzz(exception, (e) => {
      const attributes = exceptionAttributes(e);
      expect(typeof attributes['energy.exception.kind']).toBe('string');
      for (const [key, v] of Object.entries(attributes)) {
        if (key === 'energy.exception.kind' || key === 'code.function') expect(typeof v).toBe('string');
        else expect(finiteNumber(v)).toBe(true);
      }
    });
    expect(exceptionAttributes({ kind: {} as never })['energy.exception.kind']).toBe('unknown');
  });
});
