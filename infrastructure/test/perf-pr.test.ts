import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const repo = join(import.meta.dirname, '../..');
const { jobs } = parse(readFileSync(join(repo, '.github/workflows/perf.yml'), 'utf8'));

describe('the performance check on a PR, .github/workflows/perf.yml', () => {
  // The event's base.sha stayed where main was when the PR last changed on 27 of 218 recorded runs, while the merge took
  // in main as it was by then, so what other PRs had made slower or faster was put down to one that changed nothing.
  it("times the PR's merge beside the commit it merged into, not an older one the event names", () => {
    const root = mkdtempSync(join(tmpdir(), 'perf-pr-'));
    const origin = join(root, 'origin');
    const git = (...args: string[]) => execFileSync('git', ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
    const commit = (path: string, body: string) => {
      mkdirSync(dirname(join(origin, path)), { recursive: true });
      writeFileSync(join(origin, path), body);
      git('add', '-A');
      git('update-index', '--chmod=+x', 'scripts/test-perf.sh');
      git('commit', '--quiet', '-m', path);
      return git('rev-parse', 'HEAD');
    };
    execFileSync('git', ['init', '--quiet', '-b', 'main', origin]);
    for (const path of ['frontend/scripts/perf-report.ts', 'frontend/scripts/perf-stats.ts', 'config/perf.ts']) {
      mkdirSync(dirname(join(origin, path)), { recursive: true });
      cpSync(join(repo, path), join(origin, path));
    }
    writeFileSync(join(origin, 'package.json'), '{"type":"module"}');
    const named = commit('scripts/test-perf.sh', 'echo "beside $BASE"\n');
    git('checkout', '--quiet', '-b', 'pr');
    commit('docs.md', 'The PR changes nothing in the app.');
    git('checkout', '--quiet', 'main');
    const into = commit('app.ts', 'Slower, by another PR.');
    git('merge', '--quiet', '--no-edit', 'pr');

    /** Runs a step's script in a fresh checkout of the merge, as GitHub does, with the event naming the older base. */
    const run = (job: string, name: RegExp, shell: string, ...clone: string[]) => {
      const cwd = mkdtempSync(join(root, 'work-'));
      execFileSync('git', ['clone', '--quiet', ...clone, `file://${origin}`, cwd]);
      const step = jobs[job].steps.find((s: { name?: string }) => name.test(s.name ?? ''));
      const env = Object.fromEntries(Object.entries(step.env as Record<string, string>).map(([k, v]) => [k, String(v).replace('${{ github.event.pull_request.base.sha }}', named)]));
      const r = spawnSync(shell, ['-e', '-c', step.run], { cwd, encoding: 'utf8', env: { ...process.env, ...env, LABELLED: 'false', GITHUB_STEP_SUMMARY: join(cwd, 'summary.md'), GITHUB_OUTPUT: join(cwd, 'output') } });
      assert.equal(r.status, 0, r.stderr);
      return { cwd, said: r.stdout.trim() };
    };
    // The timing runs in a container, whose steps run in sh, and the comment's job checks out the merge alone.
    assert.equal(run('time', /beside its base/, 'sh').said, `beside ${into}`);
    const { cwd } = run('perf', /^Compare$/, 'bash', '--depth', '1');
    assert.match(readFileSync(join(cwd, 'comment.md'), 'utf8'), new RegExp(`against the base at ${into} on the same runner`));
  });
});
