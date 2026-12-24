// Time sources. `Clock` is wall-clock time, injected everywhere so that code and tests can fix "now".
// The rest is the hybrid logical clock that orders field writes across devices.
//
// A hybrid clock is the string `<epoch ms, 13 digits>-<counter, 6 digits>-<device id>`. Comparing two clocks
// as plain strings orders them: time, then counter, with the device id breaking ties. The server uses the
// same format and comparison, and device ids must be printable ASCII with no space.

import { protocol } from '@multiscale/config';

export interface Clock {
  /** Epoch milliseconds. */
  now(): number;
  /** IANA time zone, such as 'America/Chicago'. */
  zone(): string;
}

// The zone as last asked, for as long as the code that asked runs. Each asking builds a formatter, and working out a day
// asks for every task. Asked again after that, since a Mac or a phone can change zones while the app is open.
let zoneNow: string | undefined;

export const systemClock: Clock = {
  now: () => Date.now(),
  zone() {
    if (zoneNow === undefined) {
      zoneNow = Intl.DateTimeFormat().resolvedOptions().timeZone;
      queueMicrotask(() => (zoneNow = undefined));
    }
    return zoneNow;
  },
};

/** A clock stuck at one instant, for tests. Call set to move it. */
export function fixedClock(at: string | number, zone = 'UTC'): Clock & { set(at: string | number): void } {
  let ms = typeof at === 'number' ? at : Date.parse(at);
  return {
    now: () => ms,
    zone: () => zone,
    set(next) {
      ms = typeof next === 'number' ? next : Date.parse(next);
    },
  };
}

export interface Hlc {
  wall: number;
  counter: number;
  device: string;
}

// The server checks clocks against the same format, from config/protocol.yaml.
const COUNTER_LIMIT = protocol.clock.maxCounter;
const CLOCK_RE = new RegExp(protocol.clock.pattern);
/** The widest wall time the pattern's 13 digits hold. */
const MAX_WALL = 9_999_999_999_999;

export function formatClock({ wall, counter, device }: Hlc): string {
  return `${String(wall).padStart(13, '0')}-${String(counter).padStart(6, '0')}-${device}`;
}

export function parseClock(clock: string): Hlc {
  const m = CLOCK_RE.exec(clock);
  if (!m) throw new Error(`Malformed clock: ${clock}`);
  return { wall: Number(m[1]), counter: Number(m[2]), device: m[3]! };
}

export function isClock(value: unknown): value is string {
  return typeof value === 'string' && CLOCK_RE.test(value);
}

/** Whether a field written at `incoming` replaces one written at `current`. Equal clocks are the same write. */
export function clockWins(incoming: string, current: string | null | undefined): boolean {
  return current == null || incoming > current;
}

/** The clock for a local write: after both the last one issued here and the wall clock. */
export function nextClock(last: string | null | undefined, nowMs: number, device: string): string {
  const prev = last ? parseClock(last) : null;
  // A device time outside what the format's 13 digits hold would make a clock that every later parse refuses.
  const now = Math.min(Math.max(nowMs, 0), MAX_WALL);
  if (!prev || now > prev.wall) return formatClock({ wall: now, counter: 0, device });
  if (prev.counter < COUNTER_LIMIT) return formatClock({ wall: prev.wall, counter: prev.counter + 1, device });
  // Thrown rather than issued, so the write rolls back and the stored clock stays one rebaseClocks can bring back.
  if (prev.wall >= MAX_WALL) throw new Error('Clock exhausted');
  return formatClock({ wall: prev.wall + 1, counter: 0, device });
}

/** The highest clock this device has seen, after reading a remote one. Later local writes sort above it. */
export function observeClock(last: string | null | undefined, remote: string): string {
  return !last || remote > last ? remote : last;
}
