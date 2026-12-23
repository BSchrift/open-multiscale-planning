// The perf-data branch (docs/performance.md): one file per main, nightly, iPhone, Mac or staging run, with each KPI's
// percentiles, and baseline.json, each KPI's median over main's last 10 runs, which trends read. Only the main and
// nightly workflows write it. The CloudWatch dashboard's numbers come from these files too.
//   node scripts/perf-data.ts add <perf-data folder> <summary.json>... --kind main --commit <sha> --runner <runner>
//     [--flagged <file of the A/A's flagged KPIs>]
//   node scripts/perf-data.ts last <perf-data folder> <platform> <scenario>
//   node scripts/perf-data.ts regressions <perf-data folder> <summary.json>...
//   node scripts/perf-data.ts track <baseline.json> <summary.json>

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { kpi } from '../../config/perf.ts';
import { compared } from './perf-report.ts';
import type { Row } from './perf-report.ts';

export type Kind = 'main' | 'nightly' | 'ios' | 'mac' | 'staging' | 'aa';

export interface Run {
  kind: Kind;
  commit: string;
  runner: string;
  /** When it ran, as an ISO instant. */
  at: string;
  rows: Row[];
  /** An A/A run's KPIs that its comparison called slower or faster, as "kpi platform scenario": false alarms. */
  flagged?: string[];
}

/** How many of main's runs a baseline is the median of. */
export const BASELINE_RUNS = 10;

const RUNS = 'runs';

/** Adds a run as runs/<day>/<time>-<kind>-<commit>.json, then works out the baseline again. Returns the file's path. */
export function addRun(dir: string, run: Run): string {
  const day = run.at.slice(0, 10);
  const name = `${run.at.slice(11, 19).replaceAll(':', '')}-${run.kind}-${run.commit.slice(0, 7)}.json`;
  mkdirSync(join(dir, RUNS, day), { recursive: true });
  writeFileSync(join(dir, RUNS, day, name), `${JSON.stringify(run, null, 1)}\n`);
  writeFileSync(join(dir, 'baseline.json'), `${JSON.stringify(baseline(readRuns(dir)), null, 1)}\n`);
  return join(RUNS, day, name);
}

/** Every run, oldest first, optionally only those since an instant. */
export function readRuns(dir: string, since?: string): Run[] {
  let days: string[];
  try {
    days = readdirSync(join(dir, RUNS));
  } catch {
    return [];
  }
  return days
    .filter((day) => !since || day >= since.slice(0, 10))
    .flatMap((day) => readdirSync(join(dir, RUNS, day)).map((f) => JSON.parse(readFileSync(join(dir, RUNS, day, f), 'utf8')) as Run))
    .filter((run) => !since || run.at >= since)
    .sort((a, b) => a.at.localeCompare(b.at));
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Each KPI, platform and scenario's median p50, p95 and p99 over main's last BASELINE_RUNS runs that measured it. */
export function baseline(runs: readonly Run[]): (Row & { runs: number })[] {
  const by = new Map<string, Row[]>();
  for (const run of runs.filter((r) => r.kind === 'main')) {
    for (const row of run.rows) {
      const key = `${row.kpi}|${row.platform}|${row.scenario}`;
      by.set(key, [...(by.get(key) ?? []), row].slice(-BASELINE_RUNS));
    }
  }
  return [...by.values()].map((rows) => ({
    kpi: rows[0]!.kpi,
    platform: rows[0]!.platform,
    scenario: rows[0]!.scenario,
    n: rows.reduce((sum, r) => sum + r.n, 0),
    p50: median(rows.map((r) => r.p50)),
    p95: median(rows.map((r) => r.p95)),
    p99: median(rows.map((r) => r.p99)),
    runs: rows.length,
  }));
}

/** The commit of the last nightly run that timed a platform and a scenario, which the next is timed beside. */
export const lastTimed = (runs: readonly Run[], platform: string, scenario: string): string | undefined =>
  runs.findLast((run) => run.kind === 'nightly' && run.rows.some((r) => r.platform === platform && r.scenario === scenario))?.commit;

/** How many samples a night's median and p95 each need to be held against other nights: of fewer, p95 is the slowest one alone. */
const NIGHT_SAMPLES = { p50: 10, p95: 20 };
/** How many nights they need to be held against. */
const NIGHTS = 5;

/**
 * The KPIs the nightly times on tonight's build alone, as sync between two browsers is, and are slower than any of the
 * last 10 nights: the median or p95 more than half again the slowest night's, and the KPI's floor over it. Each night
 * gets another machine, and a quiet one has been a third over the slowest of the ten before, so less than
 * that says nothing. The flaky network's depend on when its resets and outages land, so they're left out.
 */
export function regressions(runs: readonly Run[], rows: readonly Row[]): string[] {
  const nights = runs.filter((run) => run.kind === 'nightly');
  return rows.flatMap((r) => {
    const k = kpi(r.kpi);
    const before = nights
      .flatMap((night) => night.rows.filter((x) => x.kpi === r.kpi && x.platform === r.platform && x.scenario === r.scenario))
      .slice(-BASELINE_RUNS);
    if (!compared(k) || r.scenario === 'flaky' || before.length < NIGHTS) return [];
    return (['p50', 'p95'] as const).flatMap((q) => {
      const slowest = Math.max(...before.map((x) => x[q]));
      if (r.n < NIGHT_SAMPLES[q] || !(r[q] > slowest * 1.5 && r[q] - slowest > (k.floorMs ?? 0))) return [];
      return [`${r.kpi} on ${r.platform}, ${r.scenario}: ${q} ${r[q]} ${k.unit}, and ${slowest} ${k.unit} at most on the ${before.length} nights before`];
    });
  });
}

/** The weekly macOS run beside Linux's baseline for the Mac app, as a table: whether xvfb's numbers still track a Mac's. */
export function track(linux: readonly Row[], mac: readonly Row[]): string[] {
  return [
    '| KPI | Scenario | macOS p50 | macOS p95 | Linux p50 | Linux p95 | macOS ÷ Linux, p95 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...mac.map((r) => {
      const l = linux.find((x) => x.kpi === r.kpi && x.platform === r.platform && x.scenario === r.scenario);
      return `| ${r.kpi} | ${r.scenario} | ${r.p50} | ${r.p95} | ${l ? `${l.p50} | ${l.p95} | ${Math.round((r.p95 / l.p95) * 100) / 100}` : '| |'} |`;
    }),
  ];
}

function main(argv: string[]) {
  const [command, dir, ...rest] = argv;
  if (command === 'track' && dir && rest[0]) {
    // node scripts/perf-data.ts track <baseline.json> <the Mac's summary.json>
    console.log(track(JSON.parse(readFileSync(dir, 'utf8')) as Row[], JSON.parse(readFileSync(rest[0], 'utf8')) as Row[]).join('\n'));
    return 0;
  }
  if (command === 'last' && dir && rest[1]) {
    // node scripts/perf-data.ts last <perf-data folder> <platform> <scenario>: nothing if no night has timed them.
    process.stdout.write(lastTimed(readRuns(dir), rest[0]!, rest[1]) ?? '');
    return 0;
  }
  if (command === 'regressions' && dir) {
    // node scripts/perf-data.ts regressions <perf-data folder> <summary.json>...: a line each, nothing if there are none.
    const found = regressions(readRuns(dir), rest.flatMap((file) => JSON.parse(readFileSync(file, 'utf8')) as Row[]));
    process.stdout.write(found.map((line) => `${line}\n`).join(''));
    return 0;
  }
  const option = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  const summaries = rest.filter((arg, i) => !arg.startsWith('--') && !rest[i - 1]?.startsWith('--'));
  if (command !== 'add' || !dir || summaries.length === 0 || !option('--kind') || !option('--commit')) {
    throw new Error('Usage: node scripts/perf-data.ts add <perf-data folder> <summary.json>... --kind <kind> --commit <sha> [--runner <runner>]');
  }
  // One run, from the summaries of the jobs it was split into.
  const rows = summaries.flatMap((file) => JSON.parse(readFileSync(file, 'utf8')) as Row[]);
  const flaggedFile = option('--flagged');
  const flagged = flaggedFile ? readFileSync(flaggedFile, 'utf8').split('\n').filter(Boolean) : undefined;
  const path = addRun(dir, { kind: option('--kind') as Kind, commit: option('--commit')!, runner: option('--runner') ?? 'unknown', at: new Date().toISOString(), rows, ...(flagged ? { flagged } : {}) });
  console.log(`Added ${path}, ${rows.length} rows.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) process.exit(main(process.argv.slice(2)));
