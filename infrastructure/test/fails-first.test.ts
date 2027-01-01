import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { parse } from 'yaml';

const run = promisify(execFile);
const repo = join(import.meta.dirname, '../..');
const script = join(repo, 'scripts/fails-first.sh');

const before = {
  'scripts/greet.sh': 'echo hello',
  'frontend/package.json': 'old packages',
  'frontend/src/core/greet.ts': 'old code',
};
/** A test that runs for real, which holds the script it reads to a greeting. */
const greets = (greeting: string) =>
  `import { readFileSync } from 'node:fs';\nif (readFileSync('../scripts/greet.sh', 'utf8') !== 'echo ${greeting}') throw new Error('no');\n`;

/**
 * A repo of its own, with those files on main and a branch that changes them. npx and go are stand-ins: each writes down
 * the folder, the arguments and the frontend files it saw, and exits with the code given.
 */
async function pullRequest(changes: Record<string, string>, exits = 0) {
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

  const ran = join(dir, '.git/ran');
  const summary = join(dir, '.git/summary');
  const bin = join(dir, '.git/bin');
  await write({ '.git/ran': '', '.git/summary': '' });
  for (const name of ['npx', 'go']) {
    const seen = name === 'npx' ? 'cat package.json src/core/greet.ts >>"$RAN"; echo >>"$RAN"; ' : '';
    await write({ [`.git/bin/${name}`]: `#!/bin/sh\necho "$(basename "$PWD"): ${name} $*" >>"$RAN"\n${seen}exit ${exits}\n` });
    await chmod(join(bin, name), 0o755);
  }
  const check = async () => {
    const env = { PATH: `${bin}:${process.env.PATH}`, RAN: ran, GITHUB_STEP_SUMMARY: summary };
    const { code, stdout } = await run('bash', [script, 'main'], { cwd: dir, env }).then(
      (r) => ({ code: 0, stdout: r.stdout }),
      (e: { code: number; stdout: string }) => ({ code: e.code, stdout: e.stdout }),
    );
    return { code, stdout, summary: await readFile(summary, 'utf8'), ran: await readFile(ran, 'utf8') };
  };
  return { git, write, check };
}

describe('scripts/fails-first.sh', { concurrency: true }, () => {
  it('passes when a new test fails against the code as it was, and puts the checkout back', async () => {
    const { git, check } = await pullRequest({ 'scripts/greet.sh': 'echo hi', 'infrastructure/test/greet.test.ts': greets('hi') });
    const { code, summary } = await check();
    assert.equal(code, 0, summary);
    assert.match(summary, /^At least one of the 1 /);
    assert.equal(await git('status', '--porcelain'), '');
    assert.equal(await git('branch', '--show-current'), 'work');
  });

  it('warns and fails when every new test passes against it', async () => {
    const { git, check } = await pullRequest({ 'scripts/greet.sh': 'echo hi', 'infrastructure/test/greet.test.ts': greets('hello') });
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
      'frontend/electron/main.test.ts': '',
      'frontend/e2e/today.spec.ts': '',
    });
    const { ran } = await check();
    assert.equal(ran, 'frontend: npx vitest run --bail=1 --passWithNoTests electron/main.test.ts src/core/greet.test.ts\nnew packagesold code\n');
  });

  it("runs the packages of the changed Go tests, and not the integration suite's", async () => {
    const { check } = await pullRequest({
      'backend/internal/sync/a_test.go': '',
      'backend/internal/sync/b_test.go': '',
      'backend/integration/sync_test.go': '',
      'config/config_test.go': '',
    });
    const { ran } = await check();
    assert.equal(ran, 'backend: go test ./internal/sync\nconfig: go test .\n');
  });

  it('takes one failure in any part as enough', async () => {
    const { check } = await pullRequest({ 'backend/a_test.go': '', 'frontend/src/core/greet.test.ts': '' }, 1);
    const { code, summary } = await check();
    assert.equal(code, 0);
    assert.match(summary, /^At least one of the 2 /);
  });

  it('says so and passes when there are no new unit tests', async () => {
    const { check } = await pullRequest({ 'scripts/greet.sh': 'echo hi', 'frontend/e2e/today.spec.ts': '' });
    const { code, summary, ran } = await check();
    assert.equal(code, 0);
    assert.match(summary, /no new or changed unit tests/);
    assert.equal(ran, '');
  });

  it("won't start over changes that aren't committed, since it would lose them", async () => {
    const { write, git, check } = await pullRequest({ 'infrastructure/test/greet.test.ts': greets('hi') });
    await write({ 'scripts/greet.sh': 'echo not yet' });
    assert.equal((await check()).code, 2);
    assert.equal(await git('status', '--porcelain'), 'M scripts/greet.sh');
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
