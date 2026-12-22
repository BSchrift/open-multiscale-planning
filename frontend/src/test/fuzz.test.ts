import { protocol } from '@multiscale/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  anyText,
  clockString,
  dayString,
  fc,
  fuzz,
  fuzzAsync,
  instant,
  jsonValue,
  longText,
  serverChange,
  tagText,
  title,
  urlish,
  validClock,
  validDay,
  validInstant,
  zone,
} from './fuzz';

afterEach(() => {
  vi.unstubAllEnvs();
});

const failure = (run: () => void): string => {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected the property to fail');
};

const replayLine = (message: string) => /FUZZ_SEED=(-?\d+) FUZZ_PATH=(\S*)/.exec(message);

describe('fuzz', () => {
  it('runs a property as many times as asked, the same inputs each time', () => {
    vi.stubEnv('FUZZ_RUNS', '');
    const drawn: string[][] = [[], []];
    for (const seen of drawn) fuzz(anyText(), (text) => void seen.push(text), { runs: 25 });
    expect(drawn[0]).toHaveLength(25);
    expect(drawn[1]).toEqual(drawn[0]);
  });

  it('scales every count by FUZZ_RUNS once, and reads FUZZ_SEED', () => {
    const ran = (options: { runs?: number }) => {
      let n = 0;
      fuzz(fc.integer(), () => void n++, options);
      return n;
    };
    vi.stubEnv('FUZZ_RUNS', '1000');
    expect(ran({})).toBe(1000);
    expect(ran({ runs: 20 })).toBe(200);
    vi.stubEnv('FUZZ_RUNS', '1');
    expect(ran({ runs: 20 })).toBe(1);

    const seen = (seed: string) => {
      vi.stubEnv('FUZZ_SEED', seed);
      const drawn: number[] = [];
      fuzz(fc.integer(), (n) => void drawn.push(n), { runs: 5 });
      return drawn;
    };
    expect(seen('1')).not.toEqual(seen('2'));
    vi.stubEnv('FUZZ_SEED', 'soon');
    expect(() => fuzz(fc.integer(), () => true)).toThrow('FUZZ_SEED must be a whole number, not soon');
  });

  it('names the seed and path that replay a failure, and replays it', () => {
    const property = () => fuzz(fc.integer(), fc.string(), (n, s) => n < 1000 || s.length < 3);
    const message = failure(property);
    const [, seed, path] = replayLine(message)!;
    const counterexample = /Counterexample: (.*)/.exec(message)![1];
    expect(counterexample).toMatch(/^\[1000,".{3}"\]$/);

    vi.stubEnv('FUZZ_SEED', seed!);
    vi.stubEnv('FUZZ_PATH', path!);
    expect(failure(property)).toContain(`Counterexample: ${counterexample}`);
  });

  it('fails on a throw, so expect works inside the predicate', () => {
    fuzz(fc.nat(), (n) => expect(n).toBeGreaterThanOrEqual(0));
    expect(failure(() => fuzz(fc.nat(), (n) => expect(n).toBeLessThan(10)))).toMatch(/Counterexample: \[10\]/);
  });

  it('tries the examples first', () => {
    const drawn: number[] = [];
    fuzz(fc.integer(), (n) => void drawn.push(n), { runs: 3, examples: [[-7], [42]] });
    expect(drawn.slice(0, 2)).toEqual([-7, 42]);
  });

  it('awaits an async predicate, and reports its failure the same way', async () => {
    await fuzzAsync(fc.nat(), async (n) => n >= 0);
    await expect(fuzzAsync(fc.nat(), async (n) => n < 5)).rejects.toThrow(/FUZZ_SEED=\d+ FUZZ_PATH=\S+/);
  });
});

describe('arbitraries', () => {
  it('keeps text within its length in UTF-16 units, and draws the awkward characters', () => {
    const drawn = fc.sample(anyText({ maxLength: 10 }), { numRuns: 500, seed: 1 }).join('');
    for (const awkward of ['\uD800', '\0', '\u2028', '\r\n', '\u202E', 'e\u0301']) expect(drawn).toContain(awkward);
    fuzz(anyText({ minLength: 2, maxLength: 5 }), (text) => text.length >= 2 && text.length <= 5);
    fuzz(title, (text) => text.length <= protocol.records.maxTitleChars + 5);
  });

  it('makes long text exactly as long as asked', () => {
    expect(longText(100_000)).toHaveLength(100_000);
    expect(longText(7, 'ab')).toBe('abababa');
  });

  it('writes tags with either hash mark', () => {
    const drawn = fc.sample(tagText, { numRuns: 200, seed: 1 }).join('');
    expect(drawn).toContain('#');
    expect(drawn).toContain('＃');
  });

  it('draws real days and instants, and impossible ones beside them', () => {
    fuzz(validDay, (day) => new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day);
    fuzz(validInstant, (at) => new Date(at).toISOString().replace('.000', '') === at);
    const days = fc.sample(dayString, { numRuns: 300, seed: 1 });
    expect(days).toContain('2026-02-30');
    expect(days.some((day) => Number.isNaN(Date.parse(`${day}T00:00:00Z`)))).toBe(true);
    expect(fc.sample(instant, { numRuns: 300, seed: 1 })).toContain('2026-12-31T24:00:00Z');
  });

  it('draws clocks in the protocol format, at its widest, and near misses', () => {
    const pattern = new RegExp(protocol.clock.pattern);
    fuzz(validClock, (clock) => pattern.test(clock));
    const clocks = fc.sample(validClock, { numRuns: 300, seed: 1 });
    expect(clocks.some((clock) => clock.startsWith('9999999999999-'))).toBe(true);
    expect(clocks.some((clock) => clock.includes(`-${protocol.clock.maxCounter}-`))).toBe(true);
    expect(fc.sample(clockString, { numRuns: 100, seed: 1 }).some((clock) => !pattern.test(clock))).toBe(true);
  });

  it('draws only zones Intl knows', () => {
    // Intl throws on a zone it doesn't know, and may name a known one by an older alias, such as Asia/Katmandu.
    fuzz(zone, (tz) => void new Intl.DateTimeFormat('en', { timeZone: tz }).format(0));
  });

  it('draws links of other schemes, in mixed case', () => {
    const links = fc.sample(urlish, { numRuns: 300, seed: 1 });
    expect(links.some((link) => link.includes('JavaScript:'))).toBe(true);
    expect(links.some((link) => /^https?:\/\/[a-z]/.test(link))).toBe(true);
  });

  it('draws JSON that survives a round trip, with prototype names as keys', () => {
    fuzz(jsonValue, (value) => {
      const text = JSON.stringify(value);
      expect(JSON.stringify(JSON.parse(text))).toBe(text);
    });
    const texts = fc.sample(jsonValue, { numRuns: 300, seed: 1 }).map((value) => JSON.stringify(value));
    expect(texts.some((text) => text.includes('"__proto__":'))).toBe(true);
  });

  // The Go server's checks, as far as a property can state them without the server: backend/internal/sync/validate.go.
  it('draws record changes the server takes', () => {
    const id = new RegExp(protocol.records.idPattern);
    const clock = new RegExp(protocol.clock.pattern);
    const depth = (value: unknown): number =>
      value !== null && typeof value === 'object' ? 1 + Math.max(0, ...Object.values(value).map(depth)) : 0;
    fuzz(serverChange, (change) => {
      expect(change.type).toMatch(/^[a-z_]{1,64}$/);
      expect(change.id).toMatch(id);
      for (const [name, { v, c }] of Object.entries(change.fields)) {
        expect(name).toMatch(id);
        expect(name).not.toBe('id');
        expect(c).toMatch(clock);
        expect(Number(c.slice(0, 13))).toBeLessThanOrEqual(Date.UTC(2026, 0, 1));
        expect(depth(v)).toBeLessThan(25);
      }
      expect(new TextEncoder().encode(JSON.stringify(change.fields)).length).toBeLessThanOrEqual(
        protocol.sync.maxRecordBytes,
      );
    });
  });
});
