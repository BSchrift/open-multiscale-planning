import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addRun, baseline, lastTimed, readRuns, regressions, track } from './perf-data';
import type { Run } from './perf-data';
import type { Row } from './perf-report';

const row = (p95: number) => ({ kpi: 'capture.save', platform: 'web-desktop' as const, scenario: 'one-year', n: 500, p50: p95 / 2, p95, p99: p95 * 1.5 });
const run = (kind: Run['kind'], at: string, p95: number): Run => ({ kind, commit: 'abcdef1234', runner: 'ubuntu-latest', at, rows: [row(p95)] });

describe('perf-data', () => {
  it('keeps each run in a file by day, and reads them back oldest first, or since a time', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-data-'));
    expect(readRuns(dir)).toEqual([]);
    expect(addRun(dir, run('main', '2026-11-15T09:30:05.000Z', 60))).toBe(join('runs', '2026-11-15', '093005-main-abcdef1.json'));
    addRun(dir, run('nightly', '2026-11-14T06:00:00.000Z', 70));
    expect(readRuns(dir).map((r) => r.kind)).toEqual(['nightly', 'main']);
    expect(readRuns(dir, '2026-11-15T00:00:00.000Z').map((r) => r.kind)).toEqual(['main']);
    expect(existsSync(join(dir, 'baseline.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'baseline.json'), 'utf8'))[0]).toMatchObject({ kpi: 'capture.save', p95: 60, runs: 1 });
  });

  it("takes the baseline as the median of main's last 10 runs, leaving out the others", () => {
    const runs = [
      ...Array.from({ length: 12 }, (_, i) => run('main', `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, i < 2 ? 1000 : 50 + i)),
      run('nightly', '2026-11-13T00:00:00.000Z', 5000),
    ];
    const [b] = baseline(runs);
    expect(b).toMatchObject({ runs: 10, n: 5000 });
    // 52..61, so 56.5.
    expect(b!.p95).toBe(56.5);
  });

  it('finds the last night that timed a platform and a scenario, whatever main or a night that missed it did since', () => {
    const missed = { ...run('nightly', '2026-11-04T00:00:00.000Z', 60), commit: 'd', rows: [{ ...row(60), platform: 'mac' as const }] };
    const nights = [{ ...run('nightly', '2026-11-01T00:00:00.000Z', 60), commit: 'a' }, { ...run('nightly', '2026-11-02T00:00:00.000Z', 60), commit: 'b' }];
    const runs = [...nights, { ...run('main', '2026-11-03T00:00:00.000Z', 60), commit: 'c' }, missed];
    expect(lastTimed(runs, 'web-desktop', 'one-year')).toBe('b');
    expect(lastTimed(runs, 'mac', 'one-year')).toBe('d');
    expect(lastTimed(runs, 'web-phone', 'one-year')).toBeUndefined();
  });

  it('finds a KPI timed alone slower than any of the last 10 nights, by half and its floor, at the median or p95', () => {
    const sync = (p50: number, p95: number, more: Partial<Row> = {}): Row => ({ kpi: 'capture.open', platform: 'web-desktop', scenario: 'background-sync', n: 30, p50, p95, p99: p95, ...more });
    const night = (i: number, rows: Row[]): Run => ({ ...run('nightly', `2026-11-${String(i + 10)}T00:00:00.000Z`, 0), rows });
    // The nights' own spread: 14 to 16 ms at the median, 18 to 22 ms at p95.
    const nights = Array.from({ length: 12 }, (_, i) => night(i, [sync(14 + (i % 3), 18 + (i % 5))]));
    expect(regressions(nights, [sync(16, 185)])).toEqual(['capture.open on web-desktop, background-sync: p95 185 ms, and 22 ms at most on the 10 nights before']);
    expect(regressions(nights, [sync(30, 32)])).toEqual(['capture.open on web-desktop, background-sync: p50 30 ms, and 16 ms at most on the 10 nights before']);
    // The slowest night yet, as another machine can be, but not by half.
    expect(regressions(nights, [sync(23, 32)])).toEqual([]);
    // By half, but within capture.open's 5 ms floor.
    expect(regressions(nights.map((n) => ({ ...n, rows: [sync(4, 5)] })), [sync(8, 9)])).toEqual([]);
    // Of ten samples p95 is the slowest alone, which one hiccup decides; the median still counts.
    expect(regressions(nights, [sync(16, 185, { n: 10 })])).toEqual([]);
    expect(regressions(nights, [sync(30, 185, { n: 10 })])).toHaveLength(1);
    // Too few samples or nights to say, a network whose outages decide, and a one-a-run number.
    expect(regressions(nights, [sync(30, 185, { n: 9 })])).toEqual([]);
    expect(regressions(nights.slice(0, 4), [sync(16, 185)])).toEqual([]);
    for (const more of [{ scenario: 'flaky' }, { kpi: 'mem.heap' }, { kpi: 'sync.push' }]) {
      expect(regressions(nights.map((n) => ({ ...n, rows: [sync(14, 20, more)] })), [sync(16, 185, more)])).toEqual([]);
    }
    // Main's runs, on the same names, are no night's.
    expect(regressions(nights.map((n) => ({ ...n, kind: 'main' as const })), [sync(16, 185)])).toEqual([]);
  });

  it("sets the Mac's numbers beside Linux's for the same KPI and scenario", () => {
    const linux = [{ ...row(60), platform: 'mac' as const }];
    const lines = track(linux, [{ ...row(90), platform: 'mac' as const }, { ...row(10), kpi: 'nav.week', platform: 'mac' as const }]);
    expect(lines[0]).toBe('| KPI | Scenario | macOS p50 | macOS p95 | Linux p50 | Linux p95 | macOS ÷ Linux, p95 |');
    expect(lines).toContain('| capture.save | one-year | 45 | 90 | 30 | 60 | 1.5 |');
    expect(lines).toContain('| nav.week | one-year | 5 | 10 | | | |');
  });
});

