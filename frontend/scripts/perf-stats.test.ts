import { describe, expect, it } from 'vitest';
import { compare, inTurn, mannWhitney, percentile, summarize, typical, untilDone } from './perf-stats';

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('waiting for a long setup', () => {
  /** What's left each time it's asked, a second apart by its own clock, the last over and over. */
  const asked = (...left: number[]) => {
    let at = 0;
    const clock = { now: () => at * 1000, wait: async () => void at++ };
    return { left: async () => left[Math.min(at, left.length - 1)]!, clock, seconds: () => at };
  };

  it('goes on for as long as less is left, however long that takes', async () => {
    // On 23 December 2026 a first launch on five years took a slow runner over its two minutes, still getting on.
    const slow = asked(...Array.from({ length: 300 }, (_, i) => 60 - Math.floor(i / 5)), 0);
    await untilDone('The first launch', slow.left, { stuckMs: 10_000, ...slow.clock });
    expect(slow.seconds()).toBe(300);
  });

  it("gives up once nothing more has gone for its time, saying what's left", async () => {
    const stuck = asked(60, 40, 25, 25);
    await expect(untilDone("base's first launch", stuck.left, { stuckMs: 10_000, ...stuck.clock })).rejects.toThrow("base's first launch got no further in 10 s: 25 of 60 left");
    expect(stuck.seconds()).toBe(12);
  });
});

describe('percentiles', () => {
  it('takes the nearest rank, so p99 of 100 samples is the 99th', () => {
    expect(percentile(range(1, 100), 0.5)).toBe(50);
    expect(percentile(range(1, 100), 0.95)).toBe(95);
    expect(percentile(range(1, 100), 0.99)).toBe(99);
    expect(percentile([7], 0.99)).toBe(7);
  });

  it('summarizes samples in any order, rounded to a tenth', () => {
    expect(summarize([3.14159, 1, 2])).toEqual({ n: 3, p50: 2, p95: 3.1, p99: 3.1 });
  });
});

describe('the typical time', () => {
  it("is the average without the fastest and slowest tenth, so a slow tail doesn't move it", () => {
    expect(typical(range(1, 100))).toBe(50.5);
    expect(typical([...range(1, 90), ...range(1, 10).map((x) => x * 1000)])).toBe(50.5);
    expect(typical([7])).toBe(7);
  });

  it('moves by the share of samples a frame later, where the median jumps the whole frame', () => {
    const drawn = (late: number) => range(1, 100).map((i) => (i <= late ? 24 : 7));
    expect([percentile(drawn(45), 0.5), percentile(drawn(55), 0.5)]).toEqual([7, 24]);
    expect(typical(drawn(55)) - typical(drawn(45))).toBeLessThan(3);
  });
});

describe('the Mann-Whitney test', () => {
  it('finds two samples of one spread alike, and two apart different', () => {
    const a = range(1, 100);
    expect(mannWhitney(a, [...a].reverse())).toBeGreaterThan(0.9);
    expect(mannWhitney(a, range(60, 159))).toBeLessThan(0.001);
  });

  it('copes with ties', () => {
    expect(mannWhitney([5, 5, 5, 5], [5, 5, 5, 5])).toBe(1);
  });
});

describe('the builds in turn', () => {
  const turns = (builds: string[], rounds: number) => Array.from({ length: rounds }, (_, round) => inTurn(builds, round).join('')).join(' ');

  it('alternates two, so neither always goes first', () => {
    expect(turns(['a', 'b'], 4)).toBe('ab ba ab ba');
  });

  it('gives each of three every place, and never leaves one always between the others, whose first samples are slower', () => {
    expect(turns(['a', 'b', 'c'], 4)).toBe('abc bca cab abc');
  });
});

describe('a change', () => {
  const base = range(40, 139);

  it('is slower only when it differs, its p95 or its median is more than 10% over, and by more than the floor', () => {
    expect(compare(base, base.map((x) => x * 1.5), 5)).toMatchObject({ verdict: 'slower', at: 'p95' });
    // 10% over but under the floor.
    expect(compare(range(1, 100), range(1, 100).map((x) => x * 1.2), 25).verdict).toBe('unchanged');
    // Within 10%.
    expect(compare(base, base.map((x) => x * 1.05), 1).verdict).toBe('unchanged');
  });

  it('is slower by its median alone, and says so', () => {
    // Half its samples 40% up: the median from 89 to 110, and the same p95.
    const r = compare(base, base.map((x) => (x < 100 ? x * 1.4 : x)), 5);
    expect(r).toMatchObject({ verdict: 'slower', at: 'p50' });
    expect(r.change).toBeCloseTo(110 / 89 - 1);
  });

  it('is faster by the same rule the other way', () => {
    const r = compare(base, base.map((x) => x * 0.6), 5);
    expect(r.verdict).toBe('faster');
    expect(r.change).toBeCloseTo(-0.4, 1);
  });
});
