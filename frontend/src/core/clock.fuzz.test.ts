// Properties of the hybrid clock that orders field writes across devices (clock.ts).

import { describe, expect, it } from 'vitest';
import { clockWins, formatClock, isClock, nextClock, observeClock, parseClock } from './clock';
import type { Hlc } from './clock';
import { anyText, clockString, fc, fuzz, printableId, validClock } from '../test/fuzz';

const MAX_WALL = 9_999_999_999_999;
const MAX_COUNTER = 999_999;
const MAX_CLOCK_PREFIX = `${MAX_WALL}-${MAX_COUNTER}-`;

const hlc: fc.Arbitrary<Hlc> = fc.record({
  wall: fc.oneof(fc.constantFrom(0, 1, MAX_WALL - 1, MAX_WALL), fc.integer({ min: 0, max: MAX_WALL })),
  counter: fc.oneof(fc.constantFrom(0, MAX_COUNTER - 1, MAX_COUNTER), fc.integer({ min: 0, max: MAX_COUNTER })),
  device: fc.oneof(fc.constantFrom('d', 'dev-a', 'a-b-c', '-'), printableId(12)),
});

// Below 0 and past the widest wall time too, which only a device clock set far wrong reaches.
const nowMs = fc.oneof(
  fc.constantFrom(-5, 0, MAX_WALL - 1, MAX_WALL, MAX_WALL + 1, 10_000_000_000_000),
  fc.integer({ min: -1000, max: 10_000_000_000_000 }),
);

const lastClock = fc.oneof(fc.constant(null), validClock, hlc.map(formatClock));
const isMaxClock = (clock: string | null) => clock !== null && clock.startsWith(MAX_CLOCK_PREFIX);
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

describe('hybrid clock properties', () => {
  it('format and parse round trip', () => {
    fuzz(hlc, (h) => expect(parseClock(formatClock(h))).toEqual(h));
    fuzz(validClock, (s) => expect(formatClock(parseClock(s))).toBe(s));
  });

  it('parseClock throws exactly when isClock is false', () => {
    fuzz(fc.oneof(anyText(), clockString), (s) => {
      let threw = false;
      try {
        parseClock(s);
      } catch {
        threw = true;
      }
      expect(threw).toBe(!isClock(s));
    });
    fuzz(fc.anything().filter((v) => typeof v !== 'string'), (v) => expect(isClock(v)).toBe(false));
  });

  it('string order is (wall, counter, device) order', () => {
    fuzz(hlc, hlc, (a, b) => {
      const tuple = a.wall !== b.wall ? order(String(a.wall).padStart(13, '0'), String(b.wall).padStart(13, '0')) : a.counter !== b.counter ? Math.sign(a.counter - b.counter) : order(a.device, b.device);
      expect(order(formatClock(a), formatClock(b))).toBe(tuple);
    });
  });

  it('clockWins is strictly greater', () => {
    fuzz(validClock, validClock, (a, b) => {
      expect(clockWins(a, b)).toBe(a > b);
      expect(clockWins(a, a)).toBe(false);
      expect(clockWins(a, null)).toBe(true);
      expect(clockWins(a, undefined)).toBe(true);
    });
  });

  it('nextClock is a clock strictly after the last one', () => {
    fuzz(lastClock, nowMs, printableId(12), (last, now, device) => {
      if (isMaxClock(last)) return expect(() => nextClock(last, now, device)).toThrow('Clock exhausted');
      const next = nextClock(last, now, device);
      expect(isClock(next)).toBe(true);
      if (last) expect(next > last).toBe(true);
    });
  });

  it('a sequence of clocks strictly increases, whichever way the device time moves', () => {
    fuzz(lastClock, fc.array(nowMs, { maxLength: 50 }), printableId(12), (start, times, device) => {
      let last = start;
      for (const now of times) {
        if (isMaxClock(last)) return expect(() => nextClock(last, now, device)).toThrow('Clock exhausted');
        const next = nextClock(last, now, device);
        expect(isClock(next)).toBe(true);
        if (last) expect(next > last).toBe(true);
        last = next;
      }
    });
  });

  it('observeClock is the max, and the next local clock sorts after what was observed', () => {
    fuzz(fc.oneof(fc.constant(null), fc.constant(''), validClock), validClock, nowMs, printableId(12), (local, remote, now, device) => {
      const observed = observeClock(local, remote);
      expect(observed).toBe(!local || remote > local ? remote : local);
      if (isMaxClock(observed)) return expect(() => nextClock(observed, now, device)).toThrow('Clock exhausted');
      expect(nextClock(observed, now, device) > remote).toBe(true);
    });
  });

  // A clock past the widest wall time would fail the format, and every later write and rebase that parses it would throw.
  it('never carries past the widest clock, and clamps the device time into range', () => {
    expect(() => nextClock('9999999999999-999999-d', 0, 'd')).toThrow('Clock exhausted');
    expect(nextClock(null, 1e13, 'd')).toBe('9999999999999-000000-d');
    expect(nextClock('9999999999998-999999-d', 0, 'd')).toBe('9999999999999-000000-d');
    expect(nextClock(null, -5, 'd')).toBe('0000000000000-000000-d');
  });
});
