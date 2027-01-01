import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const repo = join(import.meta.dirname, '../..');
const script = join(repo, 'scripts/review-sort.sh');

/** A repo of its own with these files on main, and a branch to change them on. null takes a file away. */
async function branch(before: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'review-sort-'));
  const git = (...args: string[]) => run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir });
  const commit = async (files: Record<string, string | null>) => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      if (text === null) await rm(join(dir, path));
      else await writeFile(join(dir, path), text);
    }
    await git('add', '-A');
    await git('commit', '-q', '-m', 'Change it');
  };
  await git('init', '-q', '-b', 'main');
  await commit({ 'README.md': 'Hello', ...before });
  await git('switch', '-q', '-c', 'work');
  const sort = async (base = 'main') => (await run('bash', [script, base, 'work'], { cwd: dir })).stdout;
  return { dir, git, commit, sort };
}
/** What the script says of a change that writes these files. */
async function sorted(files: Record<string, string | null>, before: Record<string, string> = {}) {
  const { commit, sort } = await branch(before);
  await commit(files);
  return sort();
}
const lines = (n: number, text = 'a') => Array.from({ length: n }, (_, i) => `${text}${i}\n`).join('');

describe('scripts/review-sort.sh', { concurrency: 8 }, () => {
  it('asks for no review of words, pictures and tests', async () => {
    const files = [
      'docs/testing.md', 'docs/look.html', 'frontend/src/whatsNew/202701011200.txt', 'frontend/ios/App/App/Assets.xcassets/icon.png',
      'frontend/electron/assets/icon.icns', 'site/logo.svg', 'LICENSE', 'backend/licenses.json', 'frontend/src/core/sync.test.ts',
      'frontend/e2e/today.spec.ts', 'backend/internal/sync/store_test.go', 'infrastructure/test/stack.test.ts',
    ];
    assert.match(await sorted(Object.fromEntries(files.map((f) => [f, 'new']))), /^none: rule 1, /);
  });

  // Each rule by a file or two of its own, and what it's told apart from.
  for (const [answer, rule, files] of [
    ['both', 3, ['frontend/src/core/db.ts', 'frontend/src/core/undo.ts', 'frontend/src/platform/web.ts', 'frontend/electron/sqlite-driver.ts', 'backend/internal/sync/store.go', 'backend/internal/files/sign.go', 'frontend/src/core/clock.ts', 'frontend/src/core/types.ts', 'frontend/src/ui/app/undoHistory.ts', 'frontend/electron/pageCalls.ts', 'backend/internal/ddb/ddb.go', 'backend/cmd/retention/main.go', 'config/retention.yaml', 'config/protocol.yaml', 'frontend/src/ui/components/attachments/photo.ts', 'frontend/src/core/fileTypes.ts', 'frontend/src/ui/components/useUndoable.ts', 'frontend/src/ui/screens/settings/Retention.tsx']],
    ['both', 4, ['frontend/src/core/auth.ts', 'frontend/src/core/telemetry.ts', 'frontend/electron/tokens.ts', 'frontend/src/ui/app/SwitchAccount.tsx', 'frontend/src/ui/app/diagnostics.ts', 'backend/internal/account/token.go', 'backend/cmd/account/main.go', 'frontend/src/ui/screens/settings/SignOut.tsx', 'frontend/src/ui/screens/settings/AccountData.tsx', '.gitleaks.toml']],
    ['both', 5, ['frontend/src/core/updates.ts', 'frontend/electron/appUpdates.ts', 'scripts/pipeline.sh', 'scripts/files-key.sh', 'frontend/scripts/sign-release.mjs', '.github/workflows/mac-release.yml', '.github/workflows/testflight.yml', 'scripts/ci-changes.sh', 'scripts/app-changes.sh', 'scripts/review-sort.sh', '.github/workflows/ci.yml', '.github/workflows/author.yml', 'infrastructure/lib/pipeline-stack.ts', 'infrastructure/promote-now/index.mjs', 'frontend/scripts/shell-hash.ts', 'AGENTS.md', 'CLAUDE.md', '.claude/agents/reviewer.md', '.claude/skills/ponytail/SKILL.md']],
    ['ask', 6, ['backend/internal/gcal/push.go', 'infrastructure/lib/stack.ts', 'infrastructure/bin/app.ts', 'infrastructure/edge-acl/index.mjs', 'infrastructure/test-user/index.mjs', 'config/env/prod.yaml']],
    ['ask', 7, ['frontend/electron/main.ts', 'frontend/ios/App/App/AppDelegate.swift', 'frontend/capacitor.config.json']],
    ['ask', 8, ['frontend/index.html', 'frontend/public/appearance.js', 'frontend/src/main.tsx', 'frontend/src/ui/app/Shell.tsx', 'frontend/src/ui/app/store.tsx', 'frontend/src/ui/app/registry.tsx', 'frontend/src/ui/app/nav.tsx']],
    ['ask', 9, ['frontend/src/core/schedule.ts', 'frontend/src/core/setTimes.ts', 'frontend/src/core/plan.ts', 'frontend/src/core/planning.ts', 'frontend/src/core/weekReset.ts', 'frontend/src/core/tasks.ts', 'frontend/src/core/dates.ts', 'frontend/src/core/later.ts', 'frontend/src/core/closedDays.ts', 'frontend/src/ui/app/setTimes.ts', 'frontend/src/ui/app/setTimesRun.ts', 'frontend/src/ui/app/reminders.ts', 'frontend/src/ui/app/widgets.ts']],
    ['ask', 10, ['frontend/package.json', 'infrastructure/package-lock.json', 'scripts/e2e.sh', 'frontend/scripts/perf-report.ts', 'Makefile', '.github/workflows/perf.yml', 'frontend/vite.config.ts']],
    ['quick', 11, ['frontend/src/ui/screens/inbox/index.tsx', 'frontend/src/ui/styles/tokens.css', 'frontend/src/core/tags.ts', 'frontend/src/platform/shortcut.ts', 'frontend/src/platform/capacitor-checks.ts', 'frontend/src/core/sync-testing.ts', 'site/index.html']],
  ] as const) {
    for (const file of files) {
      it(`answers ${answer} by rule ${rule} for ${file}`, async () => {
        const said = await sorted({ [file]: 'new\n' });
        assert.match(said, new RegExp(`^${answer}: rule ${rule}, .*: ${file.replaceAll('.', '\\.')}\n$`));
      });
    }
  }

  it('goes by the first rule that fits, whatever else changes', async () => {
    const said = await sorted({ 'frontend/src/ui/a.tsx': 'a\n', 'frontend/src/core/plan.ts': 'a\n', 'backend/main.go': 'a\n', 'frontend/src/core/undo.ts': 'a\n' });
    assert.match(said, /^both: rule 3, .*undo\.ts\n$/);
  });

  it('answers both over 200 changed lines of app and server code, added and removed together', async () => {
    const before = { 'frontend/src/ui/a.tsx': lines(150), 'backend/a.go': lines(60) };
    assert.match(await sorted({ 'frontend/src/ui/a.tsx': lines(150, 'b') }, before), /^both: rule 2, /);
    assert.match(await sorted({ 'frontend/src/ui/a.tsx': lines(100) , 'frontend/src/ui/b.tsx': lines(150) }, before), /^quick: rule 11, /);
    assert.match(await sorted({ 'frontend/src/ui/a.tsx': lines(100) , 'frontend/src/ui/b.tsx': lines(151) }, before), /^both: rule 2, /);
    assert.match(await sorted({ 'frontend/src/ui/b.tsx': lines(141), 'backend/a.go': null }, before), /^both: rule 2, /);
  });

  it("doesn't count tests, CSS, words or whole-line comments among them, nor a file that only moves", async () => {
    const files = {
      'frontend/src/ui/a.tsx': `const a = 1;\n${lines(300, '// ')}`,
      'frontend/src/ui/a.test.tsx': lines(300),
      'frontend/src/ui/a.css': lines(300),
      'frontend/src/whatsNew/202701011200.txt': lines(300),
    };
    assert.match(await sorted(files), /^quick: rule 11, /);
    const { dir, commit, sort } = await branch({ 'frontend/src/ui/long.tsx': lines(300) });
    await rename(join(dir, 'frontend/src/ui/long.tsx'), join(dir, 'frontend/src/ui/moved.tsx'));
    await commit({});
    assert.match(await sort(), /^quick: rule 11, /);
  });

  it('counts what an app file loses when it moves out of the app, and what one gains when it moves in', async () => {
    for (const to of ['docs/old.md', 'frontend/src/ui/long.test.tsx', 'frontend/src/ui/long.css']) {
      const { dir, commit, sort } = await branch({ 'frontend/src/ui/long.tsx': lines(300) });
      await mkdir(dirname(join(dir, to)), { recursive: true });
      await rename(join(dir, 'frontend/src/ui/long.tsx'), join(dir, to));
      await commit({});
      assert.match(await sort(), /^both: rule 2, /, to);
    }
    const { dir, commit, sort } = await branch({ 'docs/old.md': lines(300) });
    await mkdir(join(dir, 'frontend/src/ui'), { recursive: true });
    await rename(join(dir, 'docs/old.md'), join(dir, 'frontend/src/ui/long.tsx'));
    await commit({});
    assert.match(await sort(), /^both: rule 2, /);
  });

  it("counts a binary file of the app's as over the limit, since its lines can't be, but not a picture", async () => {
    const font = 'frontend/src/ui/styles/font.woff2';
    assert.match(await sorted({ [font]: 'new\0' }), /^both: rule 2, /);
    assert.match(await sorted({ [font]: 'new\0' }, { [font]: 'old\0' }), /^both: rule 2, /);
    assert.match(await sorted({ 'frontend/public/icon.png': 'new\0', 'frontend/src/ui/a.tsx': 'a\n' }), /^quick: rule 11, /);
  });

  it('takes no comments out of a file with a string that can hold lines like them', async () => {
    for (const [file, quote] of [['frontend/src/ui/a.tsx', '`'], ['frontend/ios/App/App/A.swift', '"""']] as const) {
      const text = (line: string) => `let a = ${quote}\n// ${line}\n${quote}\n`;
      assert.doesNotMatch(await sorted({ [file]: text('two') }, { [file]: text('one') }), /^none/, file);
    }
  });

  it('leaves out a file whose comments alone change', async () => {
    const before = { 'frontend/src/core/sync.ts': '// One.\nconst a = 1;\n' };
    assert.match(await sorted({ 'frontend/src/core/sync.ts': '// Two.\nconst a = 1;\n' }, before), /^none: rule 1, /);
    assert.match(await sorted({ 'frontend/src/core/sync.ts': '// Two.\nconst a = 1;\n', 'frontend/src/ui/a.tsx': 'a\n' }, before), /^quick: rule 11, /);
  });

  it("sorts a file taken away, or moved out of its place, by where it was", async () => {
    assert.match(await sorted({ 'frontend/src/core/undo.ts': null }, { 'frontend/src/core/undo.ts': 'a\n' }), /^both: rule 3, /);
    const moved = await sorted({ 'frontend/src/core/undo.ts': null, 'frontend/src/ui/undo.ts': lines(20) }, { 'frontend/src/core/undo.ts': lines(20) });
    assert.match(moved, /^both: rule 3, /);
  });

  it("sorts what the branch changes, not what main has changed since", async () => {
    const { git, commit, sort } = await branch();
    await commit({ 'docs/a.md': 'a' });
    await git('switch', '-q', 'main');
    await commit({ 'frontend/src/core/sync.ts': 'a\n' });
    assert.match(await sort(), /^none: rule 1, /);
  });

  it('answers nothing, and fails, when it cannot see the change', async () => {
    const nothing = (e: { code: number; stdout: string }) => e.code !== 0 && e.stdout === '';
    const { dir, commit, sort } = await branch();
    // Not committed yet.
    await writeFile(join(dir, 'README.md'), 'Changed');
    await assert.rejects(sort(), nothing);
    await commit({ 'docs/a.md': 'a' });
    assert.match(await sort(), /^none: /);
    await assert.rejects(sort('nowhere'), nothing);
  });

  // The lists go stale as files are added. A name that suggests a rule gets more than a quick look, or is looked at once
  // and put here: what Cmd+Z does is undoHistory.ts, DeleteQuestion only asks, and the rest is for tests.
  const fine = ['frontend/src/core/sync-testing.ts', 'frontend/src/ui/app/undoKeys.ts', 'frontend/src/ui/components/ds/DeleteQuestion.tsx', 'frontend/src/ui/styles/designRules.ts'];
  it('gives every file whose name suggests a rule more than a quick look', async () => {
    const files = (await run('git', ['ls-files'], { cwd: repo, maxBuffer: 1 << 24 })).stdout.trim().split('\n');
    const words = /\.(md|txt|png)$|^docs\/|^\.claude\//;
    const tests = /\.(test|spec)\.tsx?$|_test\.go$|\/testdata\/|^infrastructure\/test\/|\/(e2e|integration|UITests|Tests)\//;
    const named = files.filter((f) => /sync|store|undo|delete|retention|auth|sign|account|secret|upload|photo/i.test(f) && !words.test(f) && !tests.test(f));
    const { git, commit } = await branch();
    const quick: string[] = [];
    for (const file of named) await commit({ [file]: 'new\n' });
    const commits = (await git('rev-list', '--reverse', 'main..work')).stdout.trim().split('\n');
    const dir = (await git('rev-parse', '--show-toplevel')).stdout.trim();
    for (let i = 0; i < named.length; i += 8) {
      await Promise.all(named.slice(i, i + 8).map(async (file, n) => {
        const { stdout } = await run('bash', [script, `${commits[i + n]}^`, commits[i + n]!], { cwd: dir });
        if (/^(quick|none)/.test(stdout)) quick.push(file);
      }));
    }
    assert.deepEqual(quick.sort(), fine);
  });

  // A file renamed away from a rule would quietly get less review.
  it('names only files and folders this repo has', async () => {
    const files = (await run('git', ['ls-files'], { cwd: repo, maxBuffer: 1 << 24 })).stdout.trim().split('\n');
    const text = (await readFile(script, 'utf8')).replaceAll('\\\n', '');
    const patterns = [...text.matchAll(/^\s+([^#()\n]+)\) return 0 ;;$/gm)].flatMap((m) => m[1]!.split('|').map((p) => p.trim()));
    assert.ok(patterns.length > 80, String(patterns.length));
    const unused = patterns.filter((p) => {
      const like = new RegExp(`^${p.replace(/[.+]/g, '\\$&').replaceAll('*', '.*')}$`);
      return !files.some((f) => like.test(f));
    });
    assert.deepEqual(unused, []);
  });
});
