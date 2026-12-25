import { describe, expect, it } from 'vitest';
import { dailyAttributes, exceptionAttributes, topFrame } from './metrickit';
import type { MetricException } from './metrickit';

const at = (binaryName: string, offsetIntoBinaryTextSegment: number, sampleCount?: number, subFrames?: object[]) => ({ binaryName, offsetIntoBinaryTextSegment, sampleCount, subFrames });
const stack = (...callStackRootFrames: object[]) => ({ callStacks: [{ callStackRootFrames }] }) as MetricException['callStackTree'];

// The shape of MXCallStackTree's JSON for an exception: rooted at what started the work, such as a Swift task, with what
// it called below. Here the widgets draw their timeline.
const tree = stack(
  at('libswift_Concurrency.dylib', 0x5384, 40, [
    at('WidgetKit', 0x74d40, 40, [
      at('CaptureWidget', 0x1000, 40, [
        at('SwiftUICore', 0x29127, 38, [at('CaptureWidget', 0x28a3c, 30, [at('CoreText', 0x20, 30)]), at('CaptureWidget', 0x3000, 8)]),
      ]),
    ]),
  ]),
  at('UIKitCore', 1024, 10),
);

describe('MetricKit reports', () => {
  it("names a day's totals, rounded, and leaves out what MetricKit didn't measure", () => {
    expect(
      dailyAttributes({ day: '2026-11-15', cpuSeconds: 100.004, gpuSeconds: 20, cellularBytes: 150_000_000, wifiBytes: 110_000_000, foregroundSeconds: 700, backgroundSeconds: 40, hangSeconds: 1.456 }),
    ).toEqual({
      'energy.day': '2026-11-15',
      'energy.cpu_seconds': 100,
      'energy.gpu_seconds': 20,
      'energy.cellular_bytes': 150_000_000,
      'energy.wifi_bytes': 110_000_000,
      'energy.foreground_seconds': 700,
      'energy.background_seconds': 40,
      'energy.hang_seconds': 1.46,
    });
    expect(dailyAttributes({ day: '2026-11-15', cpuSeconds: 3 })).toEqual({ 'energy.day': '2026-11-15', 'energy.cpu_seconds': 3 });
  });

  it('names our own function that did the most work, however deep in the system code that started it', () => {
    expect(topFrame(tree)).toBe('CaptureWidget+0x28a3c');
    // What a function of ours does itself counts for it, not what it hands to another of ours.
    expect(topFrame(stack(at('App', 0x10, 30, [at('App', 0x20, 5)])))).toBe('App+0x10');
    // A debug build keeps the app's code in a library of its own.
    expect(topFrame(stack(at('App', 0x10, 30, [at('App.debug.dylib', 0x20, 30)])))).toBe('App.debug.dylib+0x20');
    expect(topFrame({ callStacks: [stack(at('WebKit', 1, 50))!.callStacks![0]!, stack(at('App', 0x10, 1))!.callStacks![0]!] })).toBe('App+0x10');
    expect(topFrame(stack(at('App', 0x10)))).toBe('App+0x10');
  });

  it('names the system function the work was in where none of ours was sampled', () => {
    expect(topFrame(stack(at('libswift_Concurrency.dylib', 0x5384, 40, [at('SwiftUICore', 0x20, 5), at('AttributeGraph', 0x30, 35)])))).toBe('AttributeGraph+0x30');
    expect(topFrame({ callStacks: [] })).toBeUndefined();
    expect(topFrame(undefined)).toBeUndefined();
  });

  it('reports a CPU or disk exception by its kind, its size and its function', () => {
    expect(exceptionAttributes({ kind: 'cpu', cpuSeconds: 90.126, callStackTree: tree })).toEqual({
      'energy.exception.kind': 'cpu',
      'energy.exception.cpu_seconds': 90.13,
      'code.function': 'CaptureWidget+0x28a3c',
    });
    expect(exceptionAttributes({ kind: 'disk', diskBytes: 2_147_483_648.4 })).toEqual({ 'energy.exception.kind': 'disk', 'energy.exception.disk_bytes': 2_147_483_648 });
  });
});
