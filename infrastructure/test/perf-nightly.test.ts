import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const repo = join(import.meta.dirname, '../..');
const { jobs } = parse(readFileSync(join(repo, '.github/workflows/perf-nightly.yml'), 'utf8'));
const step = (job: string, name: RegExp): { run: string; env?: Record<string, string> } => {
  const found = jobs[job].steps.find((s: { name?: string }) => name.test(s.name ?? ''));
  assert.ok(found, `${job} has no step ${name}`);
  return found;
};

const row = (kpi: string, platform: string, scenario: string, p50: number, p95: number) => ({ kpi, platform, scenario, n: 100, p50, p95, p99: p95 });
const night = (day: number, commit: string, rows: object[]) => ({ kind: 'nightly', commit, runner: 'ubuntu-latest', at: `2026-12-${day}T05:00:00.000Z`, rows });
const pulled = (p95: number) => row('sync.pull', 'web-desktop', 'good', 50, p95);

/** A checkout as the workflow's steps find it: the scripts, and an origin whose perf-data branch holds five nights. */
function checkout(): string {
  const root = mkdtempSync(join(tmpdir(), 'perf-nightly-'));
  const origin = join(root, 'origin');
  const git = (...args: string[]) => execFileSync('git', ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
  const put = (path: string, body: string) => {
    mkdirSync(dirname(join(origin, path)), { recursive: true });
    writeFileSync(join(origin, path), body);
  };
  execFileSync('git', ['init', '--quiet', '-b', 'main', origin]);
  for (const path of ['frontend/scripts/perf-data.ts', 'frontend/scripts/perf-report.ts', 'frontend/scripts/perf-stats.ts', 'config/perf.ts']) {
    mkdirSync(dirname(join(origin, path)), { recursive: true });
    cpSync(join(repo, path), join(origin, path));
  }
  put('package.json', '{"type":"module"}');
  put('scripts/test-perf.sh', 'echo "beside $BASE, twin $PERF_TWIN"\n');
  git('add', '-A');
  git('update-index', '--chmod=+x', 'scripts/test-perf.sh');
  git('commit', '--quiet', '-m', 'main');
  git('checkout', '--quiet', '--orphan', 'perf-data');
  git('rm', '-r', '--quiet', '--force', '.');
  for (const day of [10, 11, 12, 13, 14]) {
    // The phone's row didn't run on the last night.
    const rows = [pulled(78 + (day % 3)), row('capture.open', 'web-desktop', 'one-year', 8, 16), ...(day < 14 ? [row('capture.open', 'web-phone', 'one-year', 20, 27)] : [])];
    put(`runs/2026-12-${day}/050000-nightly-${day}.json`, JSON.stringify(night(day, `commit${day}`, rows)));
  }
  git('add', '-A');
  git('commit', '--quiet', '-m', 'nights');
  git('checkout', '--quiet', 'main');
  execFileSync('git', ['clone', '--quiet', origin, join(root, 'work')]);
  return join(root, 'work');
}

/** Runs a step's script as GitHub does: without pipefail, unless the script asks for it. */
const run = (cwd: string, shell: string, script: string, env: Record<string, string> = {}) =>
  spawnSync(shell, ['-e', '-c', script], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: join(cwd, 'summary.md'), RUNNER_TEMP: dirname(cwd), ...env } });

/** The record job's verdict on these results: what each time job found slower, and sync's rows. */
function verdict(slower: string, sync: object[]) {
  const cwd = checkout();
  const put = (path: string, body: string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), body);
  };
  put('results/perf-nightly-web-phone-4/slower.txt', slower);
  put('results/perf-nightly-mac-8/slower.txt', '');
  put('results/perf-nightly-sync/summary/this.json', JSON.stringify(sync));
  const find = run(cwd, 'bash', step('record', /^Find what got slower$/).run);
  assert.equal(find.status, 0, find.stderr);
  const alarm = run(cwd, 'bash', step('record', /^Fail if anything got slower$/).run);
  return { status: alarm.status, said: alarm.stderr, summary: readFileSync(join(cwd, 'summary.md'), 'utf8') };
}

describe('the performance nightly, .github/workflows/perf-nightly.yml', () => {
  it('times each row beside the last night that timed it, and beside itself', () => {
    const { run: script, env } = step('time', /beside the last night's commit/);
    const timed = (platform: string) => {
      const cwd = checkout();
      // The browser's rows run in a container, whose steps run in sh.
      const r = run(cwd, 'sh', script, { PERF_PLATFORMS: platform, PERF_SCENARIOS: 'one-year', PERF_TWIN: env!.PERF_TWIN! });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    assert.equal(timed('web-desktop'), 'beside commit14, twin 1');
    assert.equal(timed('web-phone'), 'beside commit13, twin 1');
  });

  it('fails when a row was slower, and says which', () => {
    const line = 'capture.open on web-phone, one-year: p50 22.8 ms to 30.6 ms, p95 29.9 ms to 38.3 ms\n';
    const r = verdict(line, [pulled(80)]);
    assert.equal(r.status, 1);
    assert.equal(r.said, `Slower than the last night:\n${line}`);
    assert.match(r.summary, /^Slower than the last night:\n- capture\.open on web-phone/);
  });

  it("fails when sync's timings were past every night's", () => {
    const r = verdict('', [pulled(185)]);
    assert.equal(r.status, 1);
    assert.match(r.said, /sync\.pull on web-desktop, good: p95 185 ms, and 80 ms at most on the 5 nights before/);
  });

  it('passes when nothing was', () => {
    const r = verdict('', [pulled(81)]);
    assert.equal(r.status, 0, r.said);
    assert.equal(r.summary, 'Nothing slower than the last night.\n');
  });

  it('adds the night to perf-data before it fails', () => {
    const names = jobs.record.steps.map((s: { name?: string }) => s.name ?? '');
    const add = names.findIndex((name: string) => name.startsWith('Add the run'));
    assert.ok(names.indexOf('Find what got slower') < add && add < names.indexOf('Fail if anything got slower'));
  });
});
