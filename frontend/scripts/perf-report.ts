// The performance runner's report (docs/performance.md): each KPI's percentiles per build, platform and scenario
// against its target in config/perf.ts, and with two builds, whether the second made each one slower. It never fails a
// run on a timing: with --blocked it lists what's slower enough to block a merge, and the PR check decides.
// Reads the raw samples e2e/perf writes, and writes one summary per build, which the main and nightly runs keep on the
// perf-data branch.
//   node scripts/perf-report.ts <raw folder> [--summary <folder>]
//     [--base <build> --head <build> [--again <second round's raw folder>] [--notes <file>] [--markdown <file>]
//      [--flagged <file>] [--blocked <file>] [--twin <build>] [--slower <file>]]
// --twin is the head timed a second time, as the nightly does: a KPI is slower only if both say so, and what the head and
// its twin differ in are the false alarms --flagged lists.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BLOCKING, CLEARLY_SLOWER, DEFAULT_SCENARIO, kpi, KPIS, targetFor } from '../../config/perf.ts';
import type { Kpi, Platform } from '../../config/perf.ts';
import { compare, summarize, typical } from './perf-stats.ts';
import type { At, Summary, Verdict } from './perf-stats.ts';

export interface Raw {
  target: string;
  platform: Platform;
  scenario: string;
  samples: Record<string, number[]>;
}

export interface Row extends Summary {
  kpi: string;
  platform: Platform;
  scenario: string;
}

const order = (a: Row, b: Row) =>
  KPIS.findIndex((k) => k.name === a.kpi) - KPIS.findIndex((k) => k.name === b.kpi) || a.platform.localeCompare(b.platform) || a.scenario.localeCompare(b.scenario);

/** Each KPI's percentiles in one build's raw files. */
export function summaries(raws: readonly Raw[]): Row[] {
  return raws
    .flatMap((raw) => Object.entries(raw.samples).filter(([name, values]) => kpi(name) && values.length > 0).map(([name, values]) => ({ kpi: name, platform: raw.platform, scenario: raw.scenario, ...summarize(values) })))
    .sort(order);
}

const unit = (name: string) => kpi(name)?.unit ?? 'ms';
const show = (name: string, value: number | undefined) => (value === undefined ? '' : `${value} ${unit(name)}`);

/** The table a run prints: each row against its target's p95, over it or not. */
export function table(rows: readonly Row[]): string[] {
  const lines = [['KPI', 'Platform', 'Scenario', 'n', 'p50', 'p95', 'p99', 'Target p95', '']];
  for (const r of rows) {
    const target = targetFor(r.kpi, r.platform, r.scenario);
    const limit = target?.p95 ?? target?.p50;
    const value = target?.p95 === undefined ? r.p50 : r.p95;
    lines.push([r.kpi, r.platform, r.scenario, String(r.n), show(r.kpi, r.p50), show(r.kpi, r.p95), show(r.kpi, r.p99), show(r.kpi, limit), limit === undefined ? '' : value > limit ? 'over, report only' : 'ok']);
  }
  const widths = lines[0]!.map((_, i) => Math.max(...lines.map((l) => l[i]!.length)));
  return lines.map((l) => l.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd());
}

export interface Change {
  kpi: string;
  platform: Platform;
  scenario: string;
  base: Summary;
  head: Summary;
  verdict: Verdict;
  /** The percentile that says so, and its change. */
  at: At;
  change: number;
  /** What it typically takes in the base and the head, which is what a merge is blocked on. */
  typical: { base: number; head: number };
}

/** Whether a KPI is ever compared: sync.push is for trends, and one-a-run numbers such as the heap need the nightly's 14 runs. */
export const compared = (k: Kpi | undefined): k is Kpi => !!k && !k.trendOnly && k.kind !== 'run' && k.kind !== 'build';

/** Each KPI both builds measured many times, compared by perf-stats' rule. */
export function changes(base: readonly Raw[], head: readonly Raw[]): Change[] {
  const out: Change[] = [];
  for (const h of head) {
    const b = base.find((r) => r.platform === h.platform && r.scenario === h.scenario);
    if (!b) continue;
    for (const [name, values] of Object.entries(h.samples)) {
      const k = kpi(name);
      const before = b.samples[name];
      if (!compared(k) || !before?.length || !values.length) continue;
      const { verdict, at, change } = compare(before, values, k.floorMs ?? 0);
      out.push({ kpi: name, platform: h.platform, scenario: h.scenario, base: summarize(before), head: summarize(values), verdict, at, change, typical: { base: typical(before), head: typical(values) } });
    }
  }
  return out.sort((a, b) => order({ ...a, ...a.head }, { ...b, ...b.head }));
}

const sameKpi = (a: Change, b: Change) => a.kpi === b.kpi && a.platform === b.platform && a.scenario === b.scenario;

/** The second round's say: a KPI stays slower or faster only if fresh samples find the same. */
export function confirm(first: readonly Change[], again: readonly Change[]): Change[] {
  return first.map((c) => {
    if (c.verdict === 'unchanged') return c;
    const second = again.find((a) => sameKpi(a, c));
    return second && second.verdict === c.verdict ? c : { ...c, verdict: 'unchanged' };
  });
}

const clearlySlower = ({ typical: { base, head } }: Change) => head > base * (1 + CLEARLY_SLOWER.share) && head - base > CLEARLY_SLOWER.ms;

/** A KPI that blocks a merge, and what says so in plain words. */
export interface Block {
  change: Change;
  line: string;
}

/**
 * What blocks a merge: the KPIs in BLOCKING that are clearly slower, in the second round too once there is one. Judged
 * by the typical time alone: a p95 can jump to several times its size between two timings of the same build.
 */
export function blocked(first: readonly Change[], again?: readonly Change[]): Block[] {
  const by = ({ typical: { base, head } }: Change) => `${Math.round((head / base - 1) * 100)}% slower, ${base} ms to ${head} ms`;
  return first.flatMap((change) => {
    if (!BLOCKING[change.kpi] || !clearlySlower(change)) return [];
    const line = `${BLOCKING[change.kpi]} on ${change.platform === 'web-phone' ? 'the phone' : 'desktop'}: ${by(change)}`;
    if (!again) return [{ change, line }];
    const second = again.find((a) => sameKpi(a, change));
    return second && clearlySlower(second) ? [{ change, line: `${line}, and in a second round ${by(second)}` }] : [];
  });
}

/** A slower KPI on one line, as the nightly lists it. */
const slowerLine = (c: Pick<Change, 'kpi' | 'platform' | 'scenario' | 'base' | 'head'>) =>
  `${c.kpi} on ${c.platform}, ${c.scenario}: p50 ${show(c.kpi, c.base.p50)} to ${show(c.kpi, c.head.p50)}, p95 ${show(c.kpi, c.base.p95)} to ${show(c.kpi, c.head.p95)}`;

const percent = (x: number) => `${x > 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)}%`;

/** The PR comment's table: slower and faster first, the rest folded away. */
export function markdown(found: readonly Change[], intro: string, options: { noBase?: boolean; notes?: readonly string[]; blocks?: readonly Block[] } = {}): string {
  const { share, ms } = CLEARLY_SLOWER;
  const names = Object.values(BLOCKING).map((name, i) => (i === 0 ? name : name[0]!.toLowerCase() + name.slice(1)));
  const gate = `${names.slice(0, -1).join(', ')} and ${names.at(-1)} block a merge when they typically take over ${share * 100}% and ${ms} ms longer, in two rounds. The rest report only.`;
  const footer = [...(options.notes ?? []), `${gate} To accept a slowdown on purpose, say why under a "Performance" heading in the PR description, then add the \`perf-accepted\` label.`];
  const blocks = options.blocks ?? [];
  if (options.noBase) return [`**Performance: no comparison.** The base is from before the performance runner, so only this PR was timed. ${intro}`, '', ...footer].join('\n');
  // What blocks is slower whatever the report's own rule says, whose floors leave out a frame more on a desktop screen.
  const isBlock = (c: Change) => blocks.some((b) => sameKpi(b.change, c));
  const slower = found.filter((c) => c.verdict === 'slower' || isBlock(c));
  const faster = found.filter((c) => c.verdict === 'faster');
  const same = found.filter((c) => c.verdict === 'unchanged' && !isBlock(c));
  const row = (c: Change) =>
    `| ${c.kpi} | ${c.platform}${c.scenario === DEFAULT_SCENARIO ? '' : `, ${c.scenario}`} | ${c.base.p50} | ${c.head.p50} | ${c.base.p95} | ${c.head.p95} | ${c.head.p99} | ${isBlock(c) ? `${percent(c.typical.head / c.typical.base - 1)} slower, blocks` : c.verdict === 'unchanged' ? 'no change' : `${percent(c.change)} ${c.verdict} at ${c.at}`} |`;
  const head = '| KPI | Platform | main p50 | PR p50 | main p95 | PR p95 | PR p99 | |\n| --- | --- | --- | --- | --- | --- | --- | --- |';
  return [
    `**Performance: ${slower.length} slower, ${faster.length} faster, ${same.length} unchanged.** ${intro}`,
    '',
    ...(blocks.length > 0 ? ['**Clearly slower, which blocks the merge:**', '', ...blocks.map((b) => `- ${b.line}`), ''] : []),
    ...(slower.length + faster.length > 0 ? [head, ...[...slower, ...faster].map(row), ''] : []),
    ...(same.length > 0 ? ['<details><summary>Unchanged</summary>', '', head, ...same.map(row), '', '</details>', ''] : []),
    ...footer,
  ].join('\n');
}

export function readRaw(folder: string): Raw[] {
  return readdirSync(folder)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(folder, f), 'utf8')) as Raw);
}

function main(argv: string[]) {
  const [folder, ...rest] = argv;
  if (!folder) throw new Error('Usage: node scripts/perf-report.ts <raw folder> [--base <build> --head <build>] [--markdown <file>] [--summary <folder>]');
  const option = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  const raws = readRaw(folder);
  const builds = [...new Set(raws.map((r) => r.target))];
  for (const build of builds) {
    const rows = summaries(raws.filter((r) => r.target === build));
    console.log(`\n${build}\n${table(rows).join('\n')}`);
    const out = option('--summary');
    if (out) {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, `${build}.json`), JSON.stringify(rows, null, 1));
    }
  }
  const [base, head, again, twin] = [option('--base'), option('--head'), option('--again'), option('--twin')];
  if (base && head) {
    const second = again && existsSync(again) ? readRaw(again) : undefined;
    const pair = (all: readonly Raw[], from: string, to: string) => changes(all.filter((r) => r.target === from), all.filter((r) => r.target === to));
    const between = (from: string, to: string) => (second ? confirm(pair(raws, from, to), pair(second, from, to)) : pair(raws, from, to));
    const found = twin ? confirm(between(base, head), between(base, twin)) : between(base, head);
    const notes = option('--notes') && existsSync(option('--notes')!) ? readFileSync(option('--notes')!, 'utf8').split('\n').filter(Boolean) : [];
    // What fails the PR check, unless the slowdown is accepted.
    const blocksFile = option('--blocked');
    const blocks = blocksFile ? blocked(pair(raws, base, head), second && pair(second, base, head)) : [];
    if (blocksFile) writeFileSync(blocksFile, blocks.map((b) => `${b.line}\n`).join(''));
    const text = markdown(found, process.env.PERF_INTRO ?? '', { noBase: !raws.some((r) => r.target === base), notes, blocks });
    console.log(`\n${text}`);
    const file = option('--markdown');
    if (file) writeFileSync(file, `${text}\n`);
    // An A/A run's false alarms, for the nightly to keep: each KPI called slower or faster, as "kpi platform scenario".
    const flagged = option('--flagged');
    if (flagged) writeFileSync(flagged, (twin ? between(head, twin) : found).filter((c) => c.verdict !== 'unchanged').map((c) => `${c.kpi} ${c.platform} ${c.scenario}\n`).join(''));
    // What the nightly fails on: each KPI slower, with its median and p95 before and after.
    const slower = option('--slower');
    if (slower) writeFileSync(slower, found.filter((c) => c.verdict === 'slower').map((c) => `${slowerLine(c)}\n`).join(''));
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) process.exit(main(process.argv.slice(2)));
