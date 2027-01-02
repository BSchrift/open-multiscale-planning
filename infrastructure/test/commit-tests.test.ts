import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { parse } from 'yaml';

const run = promisify(execFile);
const repo = join(import.meta.dirname, '../..');
const script = join(repo, 'scripts/commit-tests.sh');

/**
 * A repo of its own with one commit on main, and a branch to commit to, each dated after the rule began unless a date is
 * given. Each path holds its commit's message.
 */
async function branch(date = '2027-01-02T08:00:01Z') {
  const dir = await mkdtemp(join(tmpdir(), 'commit-tests-'));
  const git = async (...args: string[]) =>
    (await run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      env: { ...process.env, GIT_COMMITTER_DATE: date },
    })).stdout.trim();
  const write = async (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
  };
  const commit = async (message: string, ...paths: string[]) => {
    await write(Object.fromEntries(paths.map((path) => [path, message])));
    await git('add', '-A');
    await git('commit', '-q', '-m', message);
  };
  await git('init', '-q', '-b', 'main');
  await commit('Begin', 'README.md');
  await git('switch', '-q', '-c', 'work');
  /** The script's exit code and what it printed, for the branch's commits. */
  const check = async (base = 'main', head = 'work', cwd = dir) => {
    const summary = join(dir, '.git/summary');
    await writeFile(summary, '');
    const env = { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary };
    const { code, stdout } = await run('bash', [script, base, head], { cwd, env }).then(
      (r) => ({ code: 0, stdout: r.stdout }),
      (e: { code: number; stdout: string }) => ({ code: e.code, stdout: e.stdout }),
    );
    return { code, stdout, summary: await readFile(summary, 'utf8') };
  };
  return { dir, git, write, commit, check };
}

describe('scripts/commit-tests.sh', { concurrency: true }, () => {
  for (const path of [
    'frontend/src/core/sync.ts',
    'frontend/src/ui/styles/tokens.css',
    'frontend/electron/main.ts',
    'frontend/ios/App/App/AppDelegate.swift',
    'backend/internal/sync/handler.go',
    'config/protocol.yaml',
    'frontend/index.html',
    'frontend/public/appearance.js',
    'frontend/capacitor.config.json',
    'frontend/vite.config.ts',
  ]) {
    it(`stops a commit that changes ${path} with no test and no reason`, async () => {
      const { commit, check } = await branch();
      await commit('Sync sooner', path);
      const { code, stdout, summary } = await check();
      assert.equal(code, 1);
      assert.match(stdout, new RegExp(`Sync sooner.*${path}`));
      assert.match(stdout, /No new test: <why>/);
      assert.equal(summary, stdout);
    });
  }

  for (const path of [
    'frontend/src/core/sync.test.ts',
    'frontend/src/ui/screens/today/Today.test.tsx',
    'frontend/e2e/today.spec.ts',
    'frontend/electron/e2e/window.spec.ts',
    'frontend/ios/App/UITests/TodayTests.swift',
    'frontend/ios/App/MultiscaleWidgets/Tests/WidgetCoreTests/TimelineTests.swift',
    'backend/internal/sync/handler_test.go',
    'backend/integration/sync_test.go',
    'backend/testdata/merge/tie.json',
    'infrastructure/test/stack.test.ts',
  ]) {
    it(`passes one that changes ${path} too`, async () => {
      const { commit, check } = await branch();
      await commit('Sync sooner', 'frontend/src/core/sync.ts', path);
      assert.equal((await check()).code, 0);
    });
  }

  it('passes one that changes neither the app nor the server', async () => {
    const { commit, check } = await branch();
    await commit('Tidy up', 'docs/testing.md', 'scripts/e2e.sh', 'backend/README.md', 'frontend/src/whatsNew/202701011200.txt');
    const { code, stdout } = await check();
    assert.equal(code, 0);
    assert.match(stdout, /Looked at 1\./);
  });

  it('passes one that changes comments alone, and stops one that changes the code beside them', async () => {
    const files = { 'frontend/src/a.css': '/* One\n   two. */\n* { margin: 0 }\n', 'backend/a.go': 'package a\n\n// One.\nvar a = 1\n' };
    const reworded = { 'frontend/src/a.css': '/* One two,\n   three. */\n* { margin: 0 }\n', 'backend/a.go': 'package a\n\n// One,\n// two.\nvar a = 1\n' };
    const comments = await branch();
    await comments.write(files);
    await comments.commit('Begin\n\nNo new test: nothing runs yet.');
    await comments.write(reworded);
    await comments.commit('Say it better');
    assert.equal((await comments.check()).code, 0);
    await comments.write({ 'frontend/src/a.css': '/* One. */\n* { margin: 1px }\n' });
    await comments.commit('Move it');
    const { code, stdout } = await comments.check();
    assert.equal(code, 1);
    assert.match(stdout, /Move it/);
    assert.doesNotMatch(stdout, /Say it better/);
  });

  it('stops a change to the code under an empty comment line', async () => {
    const { write, commit, check } = await branch();
    await write({ 'backend/a.go': 'package a\n\n// One.\n//\nvar a = 1\n' });
    await commit('Begin\n\nNo new test: nothing runs yet.');
    await write({ 'backend/a.go': 'package a\n\n// One.\n//\nvar a = 2\n' });
    await commit('Count from two');
    assert.equal((await check()).code, 1);
  });

  it('stops a change to a line of a template string that only looks like a comment', async () => {
    const { write, commit, check } = await branch();
    await write({ 'frontend/src/core/a.ts': 'export const a = `\n// one\n`;\n' });
    await commit('Begin\n\nNo new test: nothing runs yet.');
    await write({ 'frontend/src/core/a.ts': 'export const a = `\n// two\n`;\n' });
    await commit('Say two');
    assert.equal((await check()).code, 1);
  });

  it("passes git's own reverts, and stops a commit that only has the title of one", async () => {
    const { git, commit, check } = await branch();
    await commit('Sync sooner\n\nNo new test: to try it.', 'frontend/src/core/sync.ts');
    await git('revert', '--no-edit', 'HEAD');
    assert.equal((await check()).code, 0);
    // What a newer git calls the revert of a revert.
    const sha = await git('rev-parse', 'HEAD');
    await commit(`Reapply "Sync sooner"\n\nThis reverts commit ${sha}.`, 'frontend/src/core/sync.ts');
    assert.equal((await check()).code, 0);
    for (const title of ['Revert', 'Reapply']) {
      await commit(`${title} "Sync sooner"`, 'frontend/src/core/sync.ts');
      assert.match((await check()).stdout, new RegExp(`${title} "Sync sooner", which changes`));
    }
  });

  it('stops one that only takes a test away', async () => {
    const { git, commit, check } = await branch();
    await commit('Sync sooner', 'frontend/src/core/sync.ts', 'frontend/src/core/sync.test.ts');
    await git('rm', '-q', 'frontend/src/core/sync.test.ts');
    await commit('Sync later', 'frontend/src/core/sync.ts');
    const { code, stdout } = await check();
    assert.equal(code, 1);
    assert.match(stdout, /Sync later/);
  });

  it("fails when it can't see the commits: a base that isn't there, or a clone without the whole history", async () => {
    const { dir, commit, check } = await branch();
    await commit('Sync sooner', 'frontend/src/core/sync.ts');
    await commit('Write it down', 'docs/sync.md');
    const missing = await check('nowhere');
    assert.notEqual(missing.code, 0);
    assert.equal(missing.summary, '');
    const shallow = join(dir, '.git/shallow-clone');
    await run('git', ['clone', '-q', '--depth', '1', '--no-single-branch', `file://${dir}`, shallow]);
    const cut = await check('origin/main', 'origin/work', shallow);
    assert.equal(cut.code, 2);
    assert.match(cut.summary, /whole history/);
  });

  it('passes one that says why it needs no new test, and stops one whose reason is empty', async () => {
    const said = await branch();
    await said.commit('Say it plainly\n\nNo new test: words alone.', 'frontend/src/ui/copy.ts');
    assert.equal((await said.check()).code, 0);
    const empty = await branch();
    await empty.commit('Say it plainly\n\nNo new test: \n\nCo-Authored-By: t', 'frontend/src/ui/copy.ts');
    assert.equal((await empty.check()).code, 1);
  });

  it('looks at each commit by itself, so a test in the next one is no help', async () => {
    const { commit, check } = await branch();
    await commit('Sync sooner', 'frontend/src/core/sync.ts');
    await commit('Test it', 'frontend/src/core/sync.test.ts');
    const { code, stdout } = await check();
    assert.equal(code, 1);
    assert.match(stdout, /Sync sooner/);
    assert.doesNotMatch(stdout, /Test it/);
  });

  it("leaves out merge commits, and main's own commits that they bring in", async () => {
    const { git, commit, check } = await branch();
    await commit('Write it down', 'docs/sync.md');
    await git('switch', '-q', 'main');
    await commit('On main already', 'backend/main.go');
    await git('switch', '-q', 'work');
    await git('merge', '-q', '--no-edit', 'main');
    assert.equal((await check()).code, 0);
  });

  it('leaves out commits from before the rule began, which a pushed branch could only mend by rewriting them', async () => {
    const { commit, check } = await branch('2027-01-02T07:59:59Z');
    await commit('Sync sooner', 'frontend/src/core/sync.ts');
    const { code, stdout } = await check();
    assert.equal(code, 0);
    assert.match(stdout, /^This pull request has no commit to look at/);
  });

  it("runs in the infrastructure job, which has to pass, on a pull request's own commits", async () => {
    const ci = parse(await readFile(join(repo, '.github/workflows/ci.yml'), 'utf8')) as {
      jobs: { infrastructure: { if?: string; steps: { if?: string; run?: string; with?: Record<string, unknown> }[] } };
    };
    const { if: condition, steps } = ci.jobs.infrastructure;
    assert.equal(condition, undefined);
    assert.equal(steps[0]!.with?.['fetch-depth'], 0);
    // The checkout is the merge of the branch into its base: its first parent is the base, its second the branch.
    const step = steps.find((s) => s.run?.includes('commit-tests.sh'));
    assert.equal(step?.run, 'scripts/commit-tests.sh HEAD^1 HEAD^2');
    assert.equal(step.if, "github.event_name == 'pull_request'");
  });
});
