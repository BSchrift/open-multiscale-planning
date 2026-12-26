import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOCKING, kpi } from '../../config/perf';
import { blocked, changes, confirm, markdown, summaries, table } from './perf-report';
import type { Raw } from './perf-report';
import { percentile, typical } from './perf-stats';

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const raw = (target: string, samples: Record<string, number[]>): Raw => ({ target, platform: 'web-phone', scenario: 'one-year', samples });

describe('the report', () => {
  it("summarizes each KPI in the catalog's order, leaving out names it doesn't know", () => {
    const rows = summaries([raw('pr', { 'nav.week': range(1, 100), 'capture.open': range(1, 100), 'something.else': [1] })]);
    expect(rows.map((r) => r.kpi)).toEqual(['capture.open', 'nav.week']);
    expect(rows[0]).toMatchObject({ n: 100, p50: 50, p95: 95, p99: 99, platform: 'web-phone' });
  });

  it("holds each row to its platform's p95 target, report-only", () => {
    const lines = table(summaries([raw('pr', { 'capture.open': range(1, 100), 'nav.week': range(1, 100) })]));
    expect(lines[0]).toMatch(/^KPI +Platform +Scenario/);
    // capture.open on a phone, calibrated: 39 ms at p95.
    expect(lines[1]).toMatch(/capture\.open .* 39 ms +over, report only$/);
    // Week on a phone, one year: 250 ms.
    expect(lines[2]).toMatch(/nav\.week .* 250 ms +ok$/);
  });

  it('compares two builds, never sync.push or a one-a-run number, and writes the PR comment with slower and faster first', () => {
    const base = raw('main', { 'capture.save': range(40, 139), 'nav.week': range(60, 159), 'capture.open': range(20, 119), 'sync.push': range(1, 100), 'mem.heap': [30] });
    const head = raw('pr', { 'capture.save': range(40, 139).map((x) => x * 1.5), 'nav.week': range(60, 159).map((x) => x * 0.7), 'capture.open': range(20, 119), 'sync.push': range(1, 100).map((x) => x * 3), 'mem.heap': [60] });
    const found = changes([base], [head]);
    expect(found.map((c) => [c.kpi, c.verdict])).toEqual([['capture.open', 'unchanged'], ['capture.save', 'slower'], ['nav.week', 'faster']]);
    const text = markdown(found, 'On the same runner.');
    expect(text).toMatch(/^\*\*Performance: 1 slower, 1 faster, 1 unchanged\.\*\* On the same runner\./);
    expect(text).toContain('| capture.save | web-phone | 89 | 133.5 | 134 | 201 | 207 | +50% slower at p95 |');
    expect(text.indexOf('capture.save')).toBeLessThan(text.indexOf('<details>'));
    expect(text).toContain('`perf-accepted`');
  });

  it('calls a KPI slower or faster only when a second round of fresh samples agrees', () => {
    const base = raw('main', { 'capture.save': range(40, 139), 'nav.week': range(60, 159) });
    const first = changes([base], [raw('pr', { 'capture.save': range(40, 139).map((x) => x * 1.5), 'nav.week': range(60, 159).map((x) => x * 0.7) })]);
    const again = changes([base], [raw('pr', { 'capture.save': range(40, 139).map((x) => x * 1.5), 'nav.week': range(60, 159) })]);
    expect(confirm(first, again).map((c) => [c.kpi, c.verdict])).toEqual([['capture.save', 'slower'], ['nav.week', 'unchanged']]);
  });

  it('calls a KPI slower by its median in both rounds, though its p95 is within the floor in one, as #738 opened Capture', () => {
    // The shape of its check on the phone, 15 December 2026: 21.9 to 31.6 ms at the median and 27.8 to 40.4 at p95, then
    // 23.3 to 31.7 and 35.9 to 40.7, 4.8 ms up against a floor of 5.
    const opened = (p50: number, p95: number) => range(1, 100).map((i) => (i <= 50 ? p50 : i <= 94 ? p50 + ((p95 - p50) * (i - 50)) / 45 : p95));
    const round = (before: [number, number], after: [number, number]) => changes([raw('main', { 'capture.open': opened(...before) })], [raw('pr', { 'capture.open': opened(...after) })]);
    const found = confirm(round([21.9, 27.8], [31.6, 40.4]), round([23.3, 35.9], [31.7, 40.7]));
    expect(found.map((c) => c.verdict)).toEqual(['slower']);
  });

  it("writes what the nightly fails on: slower at the median or p95 than the last night's build, by both timings of tonight's and both rounds", () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-report-'));
    // As #738's own check timed it: the median 40% up in each round, and p95 within the floor in the second.
    const open = range(1, 100).map((i) => 20 + i / 20);
    const up = open.map((x) => x + 8);
    const tail = open.map((x, i) => (i > 93 ? 34 : x));
    // Only one of tonight's timings is slow: noise, and a false alarm.
    const saved = range(40, 139);
    const jumped = saved.map((x) => x * 1.5);
    const round = (name: string, base: number[], twinSaves: number[]) => {
      mkdirSync(join(dir, name));
      const builds = [raw('base', { 'capture.open': base, 'capture.save': saved }), raw('this', { 'capture.open': up, 'capture.save': jumped }), raw('twin', { 'capture.open': up, 'capture.save': twinSaves })];
      for (const b of builds) writeFileSync(join(dir, name, `${b.target}.json`), JSON.stringify(b));
    };
    round('raw', open, saved);
    round('raw-again', tail, saved);
    const report = (...more: string[]) =>
      execFileSync('node', [join(import.meta.dirname, 'perf-report.ts'), join(dir, 'raw'), '--base', 'base', '--head', 'this', '--again', join(dir, 'raw-again'), '--slower', join(dir, 'slower.txt'), '--flagged', join(dir, 'flagged.txt'), ...more], { stdio: 'pipe' });
    report('--twin', 'twin');
    expect(readFileSync(join(dir, 'slower.txt'), 'utf8')).toBe('capture.open on web-phone, one-year: p50 22.5 ms to 30.5 ms, p95 24.8 ms to 32.8 ms\n');
    expect(readFileSync(join(dir, 'flagged.txt'), 'utf8')).toBe('capture.save web-phone one-year\n');
    // The PR check's rule, with one timing of the PR, takes the noise too.
    report();
    expect(readFileSync(join(dir, 'slower.txt'), 'utf8').match(/^\S+/gm)).toEqual(['capture.open', 'capture.save']);
  });

  it('says when there was no base to compare with', () => {
    expect(markdown([], 'Web desktop.', { noBase: true })).toMatch(/^\*\*Performance: no comparison\.\*\* The base is from before the performance runner/);
  });
});

/**
 * What fails the PR check, over samples its own runs recorded from 10 to 25 December 2026, 100 of each KPI per build:
 * trimmed to the KPIs that block, and rounded to 0.1 ms.
 */
describe('what blocks a merge', () => {
  type Round = Raw[];
  const recorded = JSON.parse(readFileSync(join(import.meta.dirname, 'perf-report.fixtures.json'), 'utf8')) as Record<
    'unchanged' | 'worstTypical' | 'worstP95' | 'slower' | 'firstRoundOnly' | 'medianJumped',
    { first: Round; again?: Round }
  >;
  const compared = (round: Round) => changes(round.filter((r) => r.target === 'base'), round.filter((r) => r.target === 'this'));
  const lines = (first: Round, again?: Round) => blocked(compared(first), again && compared(again)).map((b) => b.line);
  /** The round with one KPI's samples in the PR's build made longer. */
  const slowed = (round: Round, name: string, times: number): Round =>
    round.map((r) => (r.target === 'this' && r.samples[name] ? { ...r, samples: { ...r.samples, [name]: r.samples[name].map((x) => x * times) } } : r));

  it('is nothing when a PR changed nothing in the app', () => {
    expect(compared(recorded.unchanged.first)).toHaveLength(11);
    expect(lines(recorded.unchanged.first)).toEqual([]);
  });

  it('is nothing by the worst that noise did to each KPI in 148 runs that timed the same app twice, in the first round alone', () => {
    const worst = compared(recorded.worstTypical.first).map((c) => c.typical.head / c.typical.base - 1);
    expect(worst).toHaveLength(11);
    expect(Math.max(...worst)).toBeGreaterThan(0.2);
    expect(lines(recorded.worstTypical.first)).toEqual([]);
    // Opening Capture on the phone, 6.7 times the base's p95 with nothing changed.
    const tails = compared(recorded.worstP95.first);
    expect(Math.max(...tails.map((c) => c.head.p95 / c.base.p95))).toBeGreaterThan(6);
    expect(lines(recorded.worstP95.first)).toEqual([]);
  });

  it('is a KPI made 30% slower, and only that one, on the platform it is slower on', () => {
    const round = recorded.unchanged.first;
    for (const name of Object.keys(BLOCKING)) {
      for (const platform of ['web-desktop', 'web-phone']) {
        const one = round.filter((r) => r.platform === platform);
        const by = one.find((r) => r.target === 'base')!.samples[name];
        // Week has no tab on the phone, and 30% of opening Capture on desktop, about 8 ms then, is within the 5 ms.
        const caught = by && !(name === 'capture.open' && platform === 'web-desktop');
        const found = lines(slowed(one, name, 1.3), slowed(one, name, 1.3));
        expect(found, `${name} ${platform}`).toHaveLength(caught ? 1 : 0);
        if (caught) expect(found[0]).toMatch(new RegExp(`^${BLOCKING[name]} on ${platform === 'web-phone' ? 'the phone' : 'desktop'}: \\d+% slower, [\\d.]+ ms to [\\d.]+ ms, and in a second round`));
      }
    }
  });

  it('is a slowdown two rounds agree on, said in plain words', () => {
    expect(lines(recorded.slower.first, recorded.slower.again)).toEqual(['Saving a capture on desktop: 37% slower, 26.6 ms to 36.5 ms, and in a second round 33% slower, 27.5 ms to 36.6 ms']);
  });

  it("is nothing when the second round doesn't agree", () => {
    expect(lines(recorded.firstRoundOnly.first)).toEqual(['Saving a capture on the phone: 26% slower, 46.1 ms to 57.9 ms']);
    expect(lines(recorded.firstRoundOnly.first, recorded.firstRoundOnly.again)).toEqual([]);
  });

  it("is nothing when only the median jumped a frame, as half of Capture's openings on desktop were drawn in the next one", () => {
    const [base, head] = recorded.medianJumped.first.map((r) => r.samples['capture.open']!) as [number[], number[]];
    expect(percentile(head, 0.5) / percentile(base, 0.5)).toBeGreaterThan(1.4);
    expect(typical(head) / typical(base)).toBeLessThan(1.2);
    expect(lines(recorded.medianJumped.first)).toEqual([]);
  });

  it('is never another KPI, however much slower, and only KPIs the PR check compares', () => {
    const typed = [raw('base', { 'capture.key': range(40, 139) }), raw('this', { 'capture.key': range(40, 139).map((x) => x * 3) })];
    expect(compared(typed).map((c) => c.verdict)).toEqual(['slower']);
    expect(lines(typed, typed)).toEqual([]);
    for (const name of Object.keys(BLOCKING)) expect(kpi(name), name).toMatchObject({ kind: 'repeatable' });
    for (const name of Object.keys(BLOCKING)) expect(kpi(name)?.trendOnly, name).toBeUndefined();
  });

  it("heads the PR's comment, with its row among the slower ones though the report's own rule leaves it out", () => {
    // Today on desktop a frame longer is under the report's 25 ms for screens.
    const round = slowed(recorded.unchanged.first, 'nav.today', 1.4).filter((r) => r.platform === 'web-desktop');
    const found = compared(round);
    expect(found.find((c) => c.kpi === 'nav.today')?.verdict).toBe('unchanged');
    const text = markdown(found, 'On the same runner.', { blocks: blocked(found, found) });
    expect(text).toMatch(/^\*\*Performance: 1 slower, 0 faster, 5 unchanged\.\*\*/);
    expect(text).toMatch(/\*\*Clearly slower, which blocks the merge:\*\*\n\n- Opening Today on desktop: \d+% slower/);
    expect(text).toMatch(/\| nav\.today \| web-desktop \|.*\| \+\d+% slower, blocks \|/);
    expect(markdown(found, '')).not.toContain('blocks the merge');
  });

  it('is written for the check to fail on, a line each, and empty when nothing is', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-blocked-'));
    const write = (name: string, round: Round) => {
      mkdirSync(join(dir, name));
      for (const r of round) writeFileSync(join(dir, name, `${r.target}--${r.platform}.json`), JSON.stringify(r));
    };
    write('raw', recorded.slower.first);
    write('raw-again', recorded.slower.again!);
    write('same', recorded.unchanged.first);
    const report = (folder: string, ...more: string[]) => {
      execFileSync('node', [join(import.meta.dirname, 'perf-report.ts'), join(dir, folder), '--base', 'base', '--head', 'this', '--blocked', join(dir, 'blocked.txt'), ...more], { stdio: 'pipe' });
      return readFileSync(join(dir, 'blocked.txt'), 'utf8');
    };
    expect(report('raw', '--again', join(dir, 'raw-again'))).toMatch(/^Saving a capture on desktop: 37% slower, .*\n$/);
    expect(report('same')).toBe('');
  });
});
