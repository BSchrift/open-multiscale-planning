import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { parse } from 'yaml';

const run = promisify(execFile);
const repo = join(import.meta.dirname, '../..');
const script = join(repo, 'scripts/fails-first.sh');

const before = {
  'config/greeting.yaml': 'hello',
  'frontend/package.json': 'old packages',
  'frontend/src/core/greet.ts': 'old code',
};
/** A test that runs for real, which holds the config it reads to a greeting. */
const greets = (greeting: string) =>
  `import { readFileSync } from 'node:fs';\nif (readFileSync('../config/greeting.yaml', 'utf8') !== '${greeting}') throw new Error('no');\n`;
const greetingTest = 'infrastructure/test/greet.test.ts';

/** What the stand-ins for npx and go do once they've written down what they saw: Vitest's count, and go's exit code. */
const passes = { npx: 'echo " Test Files  1 passed (1)"', go: 'exit 0' };
const fails = { npx: 'echo " Test Files  1 failed (1)"; exit 1', go: '[ "$1" = mod ] || exit 1' };

/**
 * A repo of its own, with those files on main and a branch that changes them. npx and go are stand-ins: each writes down
 * the folder and the arguments it was given, and npx the frontend files it saw.
 */
async function pullRequest(changes: Record<string, string>, does = passes) {
  const dir = await mkdtemp(join(tmpdir(), 'fails-first-'));
  const git = async (...args: string[]) =>
    (await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir })).stdout.trim();
  const write = async (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
  };
  const commit = async (files: Record<string, string>) => {
    await write(files);
    await git('add', '-A');
    await git('commit', '-q', '-m', 'Change it');
  };
  await git('init', '-q', '-b', 'main');
  await commit(before);
  await git('switch', '-q', '-c', 'work');
  await commit(changes);
  await mkdir(join(dir, 'infrastructure/node_modules'), { recursive: true });

  const ran = join(dir, '.git/ran');
  const summary = join(dir, '.git/summary');
  const bin = join(dir, '.git/bin');
  await write({ '.git/ran': '', '.git/summary': '' });
  const sees = { npx: 'cat package.json src/core/greet.ts >>"$RAN"; echo >>"$RAN"', go: '' };
  for (const name of ['npx', 'go'] as const) {
    await write({ [`.git/bin/${name}`]: `#!/bin/sh\necho "$(basename "$PWD"): ${name} $*" >>"$RAN"\n${sees[name]}\n${does[name]}\n` });
    await chmod(join(bin, name), 0o755);
  }
  const check = async () => {
    const env = { PATH: `${bin}:${process.env.PATH}`, RAN: ran, GITHUB_STEP_SUMMARY: summary };
    // In a process group of its own, as timeout runs it, so that a test can end the whole group.
    const { code, stdout } = await run('perl', ['-e', 'setpgrp; exec @ARGV', 'bash', script, 'main'], { cwd: dir, env }).then(
      (r) => ({ code: 0, stdout: r.stdout }),
      (e: { code: number; stdout: string }) => ({ code: e.code, stdout: e.stdout }),
    );
    return { code, stdout, summary: await readFile(summary, 'utf8'), ran: await readFile(ran, 'utf8') };
  };
  return { dir, git, write, check };
}

describe('scripts/fails-first.sh', { concurrency: true }, () => {
  it('passes when a new test fails against the code as it was, and puts the checkout back', async () => {
    const { git, check } = await pullRequest({ 'config/greeting.yaml': 'hi', [greetingTest]: greets('hi') });
    const { code, summary } = await check();
    assert.equal(code, 0, summary);
    assert.match(summary, /^At least one of the 1 /);
    assert.equal(await git('status', '--porcelain'), '');
    assert.equal(await git('branch', '--show-current'), 'work');
  });

  it('warns and fails when every new test passes against it', async () => {
    const { git, check } = await pullRequest({ 'config/greeting.yaml': 'hi', [greetingTest]: greets('hello') });
    const { code, stdout, summary } = await check();
    assert.equal(code, 1);
    assert.match(summary, /^All 1 /);
    assert.match(stdout, /^::warning::All 1 /m);
    assert.equal(await git('branch', '--show-current'), 'work');
  });

  it("runs only the frontend's changed unit tests, on the old code with the packages that are installed", async () => {
    const { check } = await pullRequest({
      'frontend/package.json': 'new packages',
      'frontend/src/core/greet.ts': 'new code',
      'frontend/src/core/greet.test.ts': '',
      'frontend/src/core/café.test.ts': '',
      'frontend/electron/main.test.ts': '',
      'frontend/e2e/today.spec.ts': '',
    });
    const { ran } = await check();
    assert.equal(ran, 'frontend: npx --no vitest run --bail=1 --passWithNoTests --reporter=default electron/main.test.ts src/core/café.test.ts src/core/greet.test.ts\nnew packagesold code\n');
  });

  it("runs the packages of the changed Go tests, and not the integration suite's", async () => {
    const { check } = await pullRequest({
      'backend/internal/sync/a.go': '',
      'backend/internal/sync/a_test.go': '',
      'backend/internal/sync/b_test.go': '',
      'backend/integration/sync_test.go': '',
      'config/config_test.go': '',
    });
    const { ran } = await check();
    assert.equal(ran, 'backend: go mod download\nbackend: go test ./internal/sync\nconfig: go mod download\nconfig: go test .\n');
  });

  const both = { 'backend/a.go': '', 'backend/a_test.go': '', 'frontend/src/core/greet.test.ts': '' };

  it('takes one failure in any part as enough, even when another part could not run', async () => {
    for (const does of [fails, { ...fails, npx: passes.npx }, { ...fails, go: 'exit 127' }]) {
      const { check } = await pullRequest(both, does);
      const { code, summary } = await check();
      assert.equal(code, 0, summary);
      assert.match(summary, /^At least one of the 2 /);
    }
  });

  it("says when tests couldn't run, rather than that one failed", async () => {
    for (const [does, folder] of [
      // Go that isn't there, or whose packages don't come.
      [{ ...passes, go: 'exit 127' }, 'backend'],
      [{ ...passes, go: '[ "$1" != mod ]' }, 'backend'],
      // Vitest that isn't there, or that stops before any test, as it does over packages that don't match.
      [{ ...passes, npx: 'exit 127' }, 'frontend'],
      [{ ...passes, npx: 'echo "Startup Error"; exit 1' }, 'frontend'],
    ] as const) {
      const { check } = await pullRequest(both, does);
      const { code, stdout, summary } = await check();
      assert.equal(code, 2, summary);
      assert.match(summary, new RegExp(`^The new unit tests in ${folder} couldn't run `));
      assert.match(stdout, /^::warning::/m);
    }
    const bare = await pullRequest({ 'config/greeting.yaml': 'hi', [greetingTest]: greets('hi') });
    await rmdir(join(bare.dir, 'infrastructure/node_modules'));
    const { code, summary } = await bare.check();
    assert.equal(code, 2);
    assert.match(summary, /^The new unit tests in infrastructure couldn't run /);
  });

  it('says when it ran out of time, and still puts the checkout back', async () => {
    const { git, check } = await pullRequest(both, { ...passes, npx: 'kill -TERM 0; sleep 5' });
    const { code, summary } = await check();
    assert.equal(code, 2);
    assert.match(summary, /ran out of time/);
    assert.equal(await git('branch', '--show-current'), 'work');
  });

  it('says so and passes when there are no new unit tests', async () => {
    const { check } = await pullRequest({ 'config/greeting.yaml': 'hi', 'frontend/e2e/today.spec.ts': '' });
    const { code, summary, ran } = await check();
    assert.equal(code, 0);
    assert.match(summary, /no new or changed unit tests/);
    assert.equal(ran, '');
  });

  it("says so and passes when the app's and the server's code is as it was, since its tests pass either way", async () => {
    const { check } = await pullRequest({
      'scripts/greet.sh': 'echo hi',
      'frontend/src/core/greet.test.ts': '',
      [greetingTest]: greets('hello'),
    });
    const { code, summary, ran } = await check();
    assert.equal(code, 0);
    assert.match(summary, /changes no code of the app or the server/);
    assert.equal(ran, '');
  });

  it("won't start over changes that aren't committed, since it would lose them", async () => {
    const { write, git, check } = await pullRequest({ 'config/greeting.yaml': 'hi', [greetingTest]: greets('hi') });
    await write({ 'config/greeting.yaml': 'not yet' });
    const { code, stdout } = await check();
    assert.equal(code, 2);
    assert.match(stdout, /^::warning::.*aren't committed/m);
    assert.equal(await git('status', '--porcelain'), 'M config/greeting.yaml');
  });

  it("says when the old code can't be checked out, and leaves the branch where it was", async () => {
    const { dir, write, git, check } = await pullRequest({ 'config/greeting.yaml': 'hi', [greetingTest]: greets('hi') });
    await rm(join(dir, 'frontend/package.json'));
    await git('commit', '-qam', 'Take a file away');
    // The same file, never committed here: git won't write main's over it.
    await write({ 'frontend/package.json': 'my own' });
    const { code, stdout, summary } = await check();
    assert.equal(code, 2);
    assert.match(stdout, /^::warning::/m);
    assert.match(summary, /couldn't be checked out/);
    assert.equal(await git('branch', '--show-current'), 'work');
    assert.equal(await readFile(join(dir, 'frontend/package.json'), 'utf8'), 'my own');
  });

  it("runs last in the infrastructure job on a pull request, and can't fail it yet", async () => {
    const ci = parse(await readFile(join(repo, '.github/workflows/ci.yml'), 'utf8')) as {
      jobs: { infrastructure: { steps: { if?: string; run?: string }[] } };
    };
    const last = ci.jobs.infrastructure.steps.at(-1)!;
    assert.equal(last.if, "github.event_name == 'pull_request'");
    assert.equal(last.run, 'timeout 5m scripts/fails-first.sh HEAD^1 || true');
  });
});
