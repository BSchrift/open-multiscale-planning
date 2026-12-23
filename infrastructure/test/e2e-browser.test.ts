import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const repo = join(import.meta.dirname, '../..');

interface Job {
  'runs-on': string;
  needs?: string[];
  if?: string;
  container?: unknown;
  strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, unknown> };
  steps: { run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> }[];
}

const ci = parse(readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8')) as { jobs: Record<string, Job> };

interface Listed {
  suites?: Listed[];
  specs?: { id: string; file: string; line: number; title: string; tests: { projectName: string }[] }[];
}

/** Every test Playwright would run in the browser config, as project and spec, for these extra arguments. */
function listed(...args: string[]): string[] {
  const out = execFileSync('npx', ['playwright', 'test', '--list', '--reporter=json', ...args], {
    cwd: join(repo, 'frontend'),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const tests: string[] = [];
  const walk = (suite: Listed) => {
    for (const spec of suite.specs ?? []) for (const test of spec.tests) tests.push(`[${test.projectName}] ${spec.file}:${spec.line} ${spec.id} ${spec.title}`);
    for (const child of suite.suites ?? []) walk(child);
  };
  walk(JSON.parse(out) as Listed);
  return tests;
}

// The screens at desktop and phone sizes outlast every other required job by about 29 minutes on one runner, so they
// run as shards side by side, each with a third of the tests.
describe('the e2e-browser job in .github/workflows/ci.yml', () => {
  const shards = ci.jobs['e2e-browser-shard'];

  it('runs the screens as shards, side by side, each on a runner of its own', () => {
    assert.ok(shards, 'an e2e-browser-shard job');
    assert.equal(shards['runs-on'], 'ubuntu-latest');
    assert.deepEqual(shards.needs, ['frontend']);
    const numbers = (shards.strategy?.matrix?.shard ?? []) as number[];
    assert.ok(numbers.length > 1, 'more than one shard');
    assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
    // One failing shard doesn't stop the others, so a run shows every failure.
    assert.equal(shards.strategy?.['fail-fast'], false);
  });

  it("gives each shard its number of the matrix's total, and keeps each shard's report apart", () => {
    const test = shards!.steps.find((step) => step.run === 'scripts/e2e.sh browser');
    assert.equal(test?.env?.E2E_SHARD, '${{ matrix.shard }}/${{ strategy.job-total }}');
    const upload = shards!.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
    assert.match(String(upload?.with?.name), /\$\{\{ matrix\.shard \}\}/);
  });

  it('runs every screen test exactly once across the shards', () => {
    const total = ((shards?.strategy?.matrix?.shard ?? []) as number[]).length;
    assert.ok(total > 1);
    const all = listed();
    assert.ok(all.length > 0);
    assert.equal(new Set(all).size, all.length, 'each test is listed once');
    const seen: string[] = [];
    for (let shard = 1; shard <= total; shard++) {
      const these = listed(`--shard=${shard}/${total}`);
      assert.ok(these.length > 0, `shard ${shard} of ${total} runs no tests`);
      seen.push(...these);
    }
    assert.deepEqual([...seen].sort(), [...all].sort());
  });

  // Branch protection names one check, e2e-browser, rather than one per shard.
  describe('its one result, e2e-browser', () => {
    const result = ci.jobs['e2e-browser']!;

    it('waits for every shard on Linux, unless the run was cancelled', () => {
      assert.equal(result['runs-on'], 'ubuntu-latest');
      assert.deepEqual(result.needs, ['e2e-browser-shard']);
      assert.equal(result.if, '${{ !cancelled() }}');
    });

    it('passes only when every shard passed', () => {
      const [step] = result.steps;
      assert.equal(step?.env?.RESULT, '${{ needs.e2e-browser-shard.result }}');
      for (const r of ['success', 'failure', 'cancelled', 'skipped']) {
        const run = spawnSync('bash', ['-e', '-c', step!.run!], { encoding: 'utf8', env: { PATH: process.env.PATH, RESULT: r } });
        assert.equal(run.status === 0, r === 'success', `${r}: ${run.stdout}${run.stderr}`);
      }
    });
  });
});

describe('scripts/e2e.sh browser', () => {
  /** The arguments e2e.sh gives Playwright, with npx stubbed to print them. */
  function playwrightArgs(env: Record<string, string>) {
    const bin = mkdtempSync(join(tmpdir(), 'e2e-shard-'));
    writeFileSync(join(bin, 'npx'), '#!/usr/bin/env bash\necho "$*"\n');
    chmodSync(join(bin, 'npx'), 0o755);
    const r = spawnSync('bash', [join(repo, 'scripts/e2e.sh'), 'browser'], {
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env.PATH}`, E2E_PORT: '5999', ...env },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  }

  const motionOnABuild = 'playwright test -c e2e/built/playwright.config.ts';

  it('runs one shard when E2E_SHARD names it, with the motion spec on a build in the first only', () => {
    assert.equal(playwrightArgs({ E2E_SHARD: '1/3' }), `${motionOnABuild}\nplaywright test --shard=1/3`);
    assert.equal(playwrightArgs({ E2E_SHARD: '2/3' }), 'playwright test --shard=2/3');
  });

  it('runs every test without it', () => {
    assert.equal(playwrightArgs({}), `${motionOnABuild}\nplaywright test`);
  });
});
