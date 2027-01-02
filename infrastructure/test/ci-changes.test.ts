import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const repo = join(import.meta.dirname, '../..');
const script = join(repo, 'scripts/ci-changes.sh');

/** Runs the script for an event with these changed paths, and what it wrote to the step's output and summary. */
function changes(event: string, paths: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  writeFileSync(output, '');
  writeFileSync(summary, '');
  const r = spawnSync('bash', [script, event], {
    input: paths.map((p) => `${p}\n`).join(''),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
  });
  assert.equal(r.status, 0, r.stderr);
  const out = readFileSync(output, 'utf8');
  assert.match(out, /^ios=(true|false)\nwidgets=(true|false)\n$/);
  const [ios, widgets] = out.split('\n');
  return { ios: `${ios}\n`, widgets: `${widgets}\n`, summary: readFileSync(summary, 'utf8'), stdout: r.stdout };
}
const runsIos = (event: string, paths: string[]) => changes(event, paths).ios === 'ios=true\n';
const runsWidgets = (event: string, paths: string[]) => changes(event, paths).widgets === 'widgets=true\n';

describe('scripts/ci-changes.sh', () => {
  it('runs the iPhone job for a pull request that changes its native code, its app shell or what runs its tests', () => {
    for (const path of [
      'frontend/ios/App/App/AppDelegate.swift',
      'frontend/ios/App/UITests/MultiscaleUITests.swift',
      'frontend/ios/harness/index.html',
      'frontend/ios/App/App.xcodeproj/project.pbxproj',
      'frontend/capacitor.config.json',
      'frontend/package.json',
      'frontend/package-lock.json',
      'frontend/src/platform/capacitor.ts',
      'frontend/src/platform/capacitor-checks.ts',
      'frontend/scripts/ios-sync.mjs',
      'frontend/scripts/build-lock.sh',
      'frontend/scripts/test-target.mjs',
      'scripts/test-ios.sh',
      'scripts/test-widget-renders.sh',
      'scripts/local-stack.sh',
      'Makefile',
      '.github/workflows/ci.yml',
      '.github/actions/ios-simulator/action.yml',
    ]) {
      assert.ok(runsIos('pull_request', [path]), path);
    }
  });

  it("skips it for a pull request that changes only what the iPhone app neither builds nor runs", () => {
    for (const path of [
      'README.md',
      'AGENTS.md',
      'docs/releasing.md',
      'frontend/ios/README.md',
      'backend/internal/sync/handler.go',
      'infrastructure/lib/pipeline-stack.ts',
      'infrastructure/test/ci-changes.test.ts',
      'frontend/e2e/today.spec.ts',
      'frontend/src/ui/screens/inbox/index.tsx',
      'frontend/electron/main.ts',
      'frontend/electron/identity.ts',
      'frontend/src/core/sync.test.ts',
      'frontend/src/ui/screens/today/Today.test.tsx',
      'frontend/scripts/electron-build.mjs',
      'frontend/scripts/shell-hash.test.ts',
      'frontend/playwright.config.ts',
      'frontend/vitest.config.ts',
      'config/config.go',
      'config/retention_test.go',
      'config/go.mod',
      'config/go.sum',
      'config/cmd/gen/main.go',
      'config/prod.example.yaml',
      'scripts/pipeline.sh',
      'scripts/e2e.sh',
      'site/index.html',
      '.github/workflows/mac-release.yml',
      '.github/workflows/ios-by-hand.yml',
      '.github/workflows/ios-26.yml',
      '.github/workflows/browser-by-hand.yml',
      'compose.yaml',
    ]) {
      assert.ok(!runsIos('pull_request', [path]), path);
    }
  });

  it('runs it when any one changed path is an input, and says which', () => {
    const r = changes('pull_request', ['docs/releasing.md', 'backend/main.go', 'frontend/src/ui/screens/inbox/index.tsx', 'frontend/ios/App/App/Info.plist']);
    assert.equal(r.ios, 'ios=true\n');
    assert.match(r.summary, /iPhone tests run.*frontend\/ios\/App\/App\/Info\.plist/);
    assert.equal(r.stdout, r.summary);
  });

  // The web app's code, its build and its config run in the iPhone's WebKit as in the browser e2e's phone project, which
  // every pull request runs, so they don't run the iPhone tests, even where they branch on the iPhone or feed native
  // code. Main runs them after the merge, and the ios label asks for them on a pull request.
  describe('for the web app, its build and its config', () => {
    it('skips it, even where the code branches on the iPhone or feeds native code', () => {
      for (const path of [
        'frontend/src/ui/screens/inbox/index.tsx',
        'frontend/src/main.tsx',
        'frontend/src/platform/index.ts',
        'frontend/src/ui/app/Shell.tsx',
        'frontend/src/ui/app/keyboard.ts',
        'frontend/src/ui/app/reminders.ts',
        'frontend/src/core/db.ts',
        'frontend/src/core/types.ts',
        'frontend/src/core/reminders.ts',
        'frontend/src/core/widgetSnapshot.ts',
        'frontend/src/core/updates.ts',
        'frontend/src/core/appConfig.ts',
        'frontend/src/ui/styles/phone.css',
        'frontend/src/ui/styles/shell.css',
        'frontend/src/ui/styles/tokens.css',
        'frontend/index.html',
        'frontend/public/icon.svg',
        'frontend/vite.config.ts',
        'frontend/tsconfig.json',
        'frontend/scripts/shell-hash.ts',
        'frontend/scripts/sign-release.mjs',
        'config/app.gen.ts',
        'config/protocol.yaml',
        'config/env/local.yaml',
        'config/retention.yaml',
        'config/retention.ts',
      ]) {
        assert.ok(!runsIos('pull_request', [path]), path);
      }
    });

    it('says why in the summary, and that main runs them after the merge', () => {
      const r = changes('pull_request', ['frontend/src/ui/screens/goals/index.tsx', 'frontend/src/core/db.ts', 'frontend/src/ui/styles/shell.css']);
      assert.equal(r.ios, 'ios=false\n');
      assert.match(r.summary, /iPhone tests are skipped: none of the 3 changed files in this pull request is the iPhone's native code, its app shell or what runs its tests/);
      assert.match(r.summary, /Main runs them after it merges/);
      assert.match(r.summary, /ios label/);
    });

    it("runs it for Capacitor's adapter and the native checks, which only the iPhone runs", () => {
      const r = changes('pull_request', ['frontend/src/ui/screens/inbox/index.tsx', 'frontend/src/platform/capacitor.ts']);
      assert.equal(r.ios, 'ios=true\n');
      assert.match(r.summary, /changes `frontend\/src\/platform\/capacitor\.ts`/);
    });
  });

  it('runs it for a pull request with the ios label, whatever changed, and only it', () => {
    const r = changes('pull_request', ['docs/releasing.md']);
    assert.equal(r.ios, 'ios=false\n');
    const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const labelled = spawnSync('bash', [script, 'pull_request'], { input: 'docs/releasing.md\n', encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, IOS_LABEL: 'true' } });
    assert.equal(labelled.status, 0, labelled.stderr);
    assert.equal(readFileSync(output, 'utf8'), 'ios=true\nwidgets=false\n');
    assert.match(labelled.stdout, /iPhone tests run: this pull request has the ios label/);
  });

  // The widgets' Swift package builds from its own folder, so the web app and the rest of the iPhone project don't
  // reach it. Its fixtures and tokens are files in it, which the frontend job checks against the app.
  it('runs the widgets job only for what the widgets, the extensions and their shared code are built from', () => {
    for (const path of [
      'frontend/ios/App/MultiscaleWidgets/Package.swift',
      'frontend/ios/App/MultiscaleWidgets/Sources/WidgetUI/Tokens.swift',
      'frontend/ios/App/MultiscaleWidgets/Sources/WidgetTestSupport/Fixtures/states.json',
      'frontend/ios/App/MultiscaleWidgets/Tests/WidgetUITests/Render.swift',
      'frontend/ios/App/CaptureWidget/CaptureControl.swift',
      'frontend/ios/App/Shared/ShareQueue.swift',
      'scripts/test-widget-renders.sh',
      'Makefile',
      '.github/workflows/ci.yml',
    ]) {
      assert.ok(runsWidgets('pull_request', [path]), path);
    }
    for (const path of [
      'frontend/src/ui/screens/today/Today.tsx',
      'frontend/src/core/widgetSnapshot.ts',
      'frontend/src/core/widgetFixtures.test.ts',
      'frontend/src/ui/styles/tokens.css',
      'frontend/ios/App/App/AppDelegate.swift',
      'frontend/ios/App/UITests/MultiscaleUITests.swift',
      'frontend/ios/App/MultiscaleWidgets/README.md',
      'frontend/package.json',
      'scripts/test-ios.sh',
      'backend/main.go',
    ]) {
      assert.ok(!runsWidgets('pull_request', [path]), path);
    }
    const r = changes('pull_request', ['frontend/src/App.tsx']);
    assert.match(r.summary, /widgets' tests are skipped: none of the 1 changed files/);
    assert.ok(runsWidgets('merge_group', ['frontend/ios/App/Shared/x.swift']));
    for (const event of ['push', 'schedule', 'workflow_dispatch']) {
      assert.ok(runsWidgets(event, ['docs/releasing.md']), event);
    }
  });

  it('counts every tracked file in the widgets package, and what make test-widgets runs', () => {
    const tracked = execFileSync('git', ['ls-files', 'frontend/ios/App/MultiscaleWidgets'], { cwd: repo, encoding: 'utf8' })
      .split('\n')
      .filter((path) => path && !path.endsWith('.md'));
    assert.ok(tracked.length > 10);
    assert.deepEqual(tracked.filter((path) => !runsWidgets('pull_request', [path])), []);
    const makefile = readFileSync(join(repo, 'Makefile'), 'utf8');
    assert.match(makefile, /^test-widgets:\n\tcd frontend\/ios\/App\/MultiscaleWidgets && swift test$/m);
  });

  it('says in the summary why it skipped, with what changed', () => {
    const r = changes('pull_request', ['docs/releasing.md', 'backend/main.go']);
    assert.equal(r.ios, 'ios=false\n');
    assert.match(r.summary, /iPhone tests are skipped/);
    assert.match(r.summary, /2 changed files/);
  });

  it('skips it for a pull request that changes nothing', () => {
    assert.ok(!runsIos('pull_request', []));
  });

  it('decides a merge group by its diff too', () => {
    assert.ok(runsIos('merge_group', ['frontend/src/platform/capacitor.ts']));
    assert.ok(!runsIos('merge_group', ['frontend/src/ui/screens/inbox/index.tsx']));
    assert.ok(!runsIos('merge_group', ['backend/main.go']));
  });

  it('always runs it on a push to main, a scheduled run and a run started by hand, whatever changed', () => {
    for (const event of ['push', 'schedule', 'workflow_dispatch']) {
      const r = changes(event, ['docs/releasing.md']);
      assert.equal(r.ios, 'ios=true\n', event);
      assert.match(r.summary, /iPhone tests run/, event);
    }
  });

  // The lists above are samples. These hold the script to the iPhone's app shell as its shell hash counts it, and to
  // what make test-ios runs, so a new input can't slip past it.
  it("counts every tracked file the iPhone's shell hash is made of, and the packages that hold its plugins", async () => {
    const { SHELL_SOURCES } = (await import(join(repo, 'frontend/scripts/shell-hash.ts'))) as { SHELL_SOURCES: { ios: { paths: string[] } } };
    const tracked = execFileSync('git', ['ls-files', ...SHELL_SOURCES.ios.paths.map((path) => `frontend/${path}`)], { cwd: repo, encoding: 'utf8' })
      .split('\n')
      .filter((path) => path && !path.endsWith('.md'));
    assert.ok(tracked.length > 10);
    assert.deepEqual(tracked.filter((path) => !runsIos('pull_request', [path])), []);
    for (const path of ['frontend/package.json', 'frontend/package-lock.json']) assert.ok(runsIos('pull_request', [path]), path);
  });

  it('counts every script and file make test-ios runs from the repo', () => {
    const testIos = readFileSync(join(repo, 'scripts/test-ios.sh'), 'utf8');
    const named = [...testIos.matchAll(/\$root\/((?:scripts|frontend)\/[\w./-]+)/g)].map((m) => m[1]!);
    const inFrontend = [...testIos.matchAll(/(?:node|npx esbuild) ((?:scripts|src)\/[\w./-]+)/g)].map((m) => `frontend/${m[1]!}`);
    assert.ok(named.length > 1 && inFrontend.length > 1, [...named, ...inFrontend].join(' '));
    assert.deepEqual([...named, ...inFrontend].filter((path) => !runsIos('pull_request', [path])), []);
  });
});

describe('docs/testing/iphone-native.md', () => {
  // A pull request that skips the iPhone tests leans on the browser's phone tests, so the map of which covers which
  // names every iPhone test.
  it('has every iPhone test in the coverage map', () => {
    const map = readFileSync(join(repo, 'docs/testing/iphone-native.md'), 'utf8');
    const tests = execFileSync('git', ['ls-files', 'frontend/ios/App/UITests/*.swift'], { cwd: repo, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .flatMap((path) => [...readFileSync(join(repo, path), 'utf8').matchAll(/func (test\w+)\(/g)].map((m) => m[1]!));
    assert.ok(tests.length > 50, `${tests.length} tests`);
    assert.deepEqual(tests.filter((name) => !map.includes(`\`${name}\``)), []);
  });
});

type Step = { run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Workflow = {
  on: Record<string, unknown>;
  concurrency?: { group: string; 'cancel-in-progress': unknown };
  jobs: Record<
    string,
    {
      name?: string;
      'runs-on': string;
      env?: Record<string, string>;
      needs?: string[];
      if?: string;
      outputs?: Record<string, string>;
      strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, unknown> };
      steps: Step[];
    }
  >;
};
const workflow = (file: string) => parse(readFileSync(join(repo, '.github/workflows', file), 'utf8')) as Workflow;

describe('the iPhone job in .github/workflows/ci.yml', () => {
  const ci = workflow('ci.yml');
  // The job's steps after its checkout, which the iPhone tests started by hand run too.
  const actionFile = join(repo, '.github/actions/ios-simulator/action.yml');
  const action = parse(readFileSync(actionFile, 'utf8')) as { runs: { using: string; steps: Step[] } };

  it('waits for the changes job on Linux and runs only when it says so', () => {
    const { 'ios-simulator': simulator, changes: job } = ci.jobs;
    assert.ok(job, 'a changes job');
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.ok(job.steps.some((step) => step.run?.includes('scripts/ci-changes.sh "$GITHUB_EVENT_NAME"')));
    assert.match(job.outputs?.ios ?? '', /steps\.\w+\.outputs\.ios/);
    assert.match(job.outputs?.widgets ?? '', /steps\.\w+\.outputs\.widgets/);
    assert.ok(simulator?.needs?.includes('changes'));
    assert.equal(simulator?.if, "needs.changes.outputs.ios == 'true'");
  });

  // Its decision reads only the changed paths, so it's ready as soon as the checkout is.
  it('decides from git alone, with no packages to install', () => {
    const steps = ci.jobs.changes!.steps;
    assert.deepEqual(steps.filter((step) => step.uses?.startsWith('actions/setup-node@') || step.run?.startsWith('npm ')), []);
  });

  // Adding the label starts a run, which reads the pull request's labels as they are then.
  it('runs on a pull request labelled ios, and when the label is added', () => {
    const step = ci.jobs.changes!.steps.find((s) => s.run?.includes('scripts/ci-changes.sh'))!;
    assert.equal(step.env?.IOS_LABEL, "${{ contains(github.event.pull_request.labels.*.name, 'ios') }}");
    assert.deepEqual((ci.on.pull_request as { types: string[] }).types, ['opened', 'synchronize', 'reopened', 'labeled']);
  });

  // The two builds' tests, one after the other, outlast a job's hour on GitHub's Macs, so each has a Mac of its own.
  it('runs each build, extensions off and on, on a Mac of its own, and keeps both results', () => {
    const simulator = ci.jobs['ios-simulator']!;
    assert.deepEqual(simulator.strategy?.matrix, { extensions: ['NO', 'YES'] });
    // One failing build doesn't stop the other, so a run shows every failure.
    assert.equal(simulator.strategy?.['fail-fast'], false);
    const tests = simulator.steps.find((step) => step.uses === './.github/actions/ios-simulator');
    assert.equal(tests?.with?.extensions, '${{ matrix.extensions }}');
    const test = action.runs.steps.find((step) => step.run === 'make test-ios');
    assert.equal(test?.env?.MULTISCALE_RUNS, '${{ inputs.extensions }}');
    const upload = action.runs.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
    assert.match(String(upload?.with?.name), /\$\{\{ inputs\.extensions \}\}/);
  });

  // The SDK an app is built with decides how the system draws around it, so the tests see the app as TestFlight gets it.
  it('builds the app and its widgets on the Mac and Xcode that TestFlight uploads it from', () => {
    const testflight = workflow('testflight.yml').jobs.testflight!;
    assert.match(testflight.env?.DEVELOPER_DIR ?? '', /^\/Applications\/Xcode_[\d.]+\.app\/Contents\/Developer$/);
    for (const name of ['ios-simulator', 'widgets']) {
      const job = ci.jobs[name]!;
      assert.equal(job['runs-on'], testflight['runs-on'], name);
      assert.equal(job.env?.DEVELOPER_DIR, testflight.env?.DEVELOPER_DIR, name);
    }
  });

  // Owner, Dec 13: every push to main runs the whole iPhone suite, every test class in its build, rather than a smoke
  // set on main and the rest each night.
  it('runs every iPhone test on each push to main, with nothing narrowing the run to some of them', () => {
    assert.deepEqual(ci.on.push, { branches: ['main'] });
    const test = action.runs.steps.find((step) => step.run === 'make test-ios')!;
    // MULTISCALE_ONLY runs one class, and a deployment's ENV only the signed-in test (scripts/test-ios.sh).
    assert.deepEqual(Object.keys(test.env ?? {}).sort(), ['IOS_RESULTS', 'MULTISCALE_RUNS']);
    assert.match(readFileSync(join(repo, 'Makefile'), 'utf8'), /^test-ios:\n\t@scripts\/test-ios\.sh\n/m);
    for (const file of [join(repo, '.github/workflows/ci.yml'), actionFile]) {
      assert.doesNotMatch(readFileSync(file, 'utf8'), /only-testing|skip-testing|testPlan|MULTISCALE_ONLY/, file);
    }
  });

  // Branch protection names one check, ios, rather than one per build.
  describe('its one result, ios', () => {
    const ios = ci.jobs.ios!;

    it('waits for both builds on Linux, unless the run was cancelled or the changes job skipped them', () => {
      assert.equal(ios['runs-on'], 'ubuntu-latest');
      assert.deepEqual(ios.needs, ['changes', 'ios-simulator']);
      assert.equal(ios.if, "${{ !cancelled() && needs.changes.outputs.ios == 'true' }}");
    });

    it('passes only when both builds passed', () => {
      const [step] = ios.steps;
      assert.equal(step?.env?.RESULT, '${{ needs.ios-simulator.result }}');
      for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
        const r = spawnSync('bash', ['-e', '-c', step!.run!], { encoding: 'utf8', env: { PATH: process.env.PATH, RESULT: result } });
        assert.equal(r.status === 0, result === 'success', `${result}: ${r.stdout}${r.stderr}`);
      }
    });
  });

  // The changes step as written, in a shallow checkout like actions/checkout's, of a throwaway repo: main, then a branch
  // changing the iPhone app and one changing only docs, each merged on top as a pull request's checkout or a merge
  // group's commits are.
  describe('its changes step', () => {
    const step = ci.jobs.changes!.steps.find((s) => s.run?.includes('scripts/ci-changes.sh'))!.run!;
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.net', ...args], { cwd, encoding: 'utf8' }).trim();
    function origin() {
      const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
      const bare = join(dir, 'origin.git');
      const work = join(dir, 'work');
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
      // As GitHub serves a commit by its id.
      git(bare, 'config', 'uploadpack.allowReachableSHA1InWant', 'true');
      execFileSync('git', ['clone', '-q', bare, work]);
      const commit = (path: string, message: string) => {
        mkdirSync(join(work, dirname(path)), { recursive: true });
        writeFileSync(join(work, path), message);
        git(work, 'add', '.');
        git(work, 'commit', '-q', '-m', message);
        return git(work, 'rev-parse', 'HEAD');
      };
      mkdirSync(join(work, 'scripts'));
      cpSync(script, join(work, 'scripts/ci-changes.sh'));
      const main = commit('README.md', 'main');
      git(work, 'push', '-q', 'origin', 'main');
      git(work, 'checkout', '-q', '-b', 'app');
      commit('frontend/ios/App/App/AppDelegate.swift', 'app');
      git(work, 'checkout', '-q', '-b', 'docs', main);
      commit('docs/releasing.md', 'docs');
      return { bare, work, main, git: (...args: string[]) => git(work, ...args) };
    }
    function runStep(o: ReturnType<typeof origin>, event: string, ref: string, env: Record<string, string> = {}) {
      o.git('push', '-q', 'origin', `HEAD:refs/heads/${ref}`);
      const checkout = join(dirname(o.work), 'checkout');
      execFileSync('git', ['clone', '-q', '--depth=2', '--branch', ref, `file://${o.bare}`, checkout]);
      const output = join(dirname(o.work), 'output');
      writeFileSync(output, '');
      const r = spawnSync('bash', ['-e', '-c', step], { cwd: checkout, encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output, ...env } });
      assert.equal(r.status, 0, r.stderr);
      return readFileSync(output, 'utf8');
    }

    it("reads a pull request's changes from its merge into the base", () => {
      const o = origin();
      o.git('checkout', '-q', '-b', 'merge', o.main);
      o.git('merge', '-q', '--no-ff', '-m', 'merge app', 'app');
      assert.equal(runStep(o, 'pull_request', 'pull/1/merge'), 'ios=true\nwidgets=false\n');
    });

    it("reads a merge group's changes against the main it was made from, PRs ahead of it included", () => {
      const o = origin();
      // The group's commit for the docs PR sits on the one for the app PR ahead of it.
      o.git('checkout', '-q', '-b', 'group', o.main);
      o.git('merge', '-q', '--no-ff', '-m', 'merge app', 'app');
      o.git('merge', '-q', '--no-ff', '-m', 'merge docs', 'docs');
      assert.equal(runStep(o, 'merge_group', 'gh-readonly-queue/main/pr-2', { MERGE_GROUP_BASE: o.main }), 'ios=true\nwidgets=false\n');
    });

    it('runs on a push to main without reading a diff', () => {
      const o = origin();
      o.git('checkout', '-q', 'docs');
      assert.equal(runStep(o, 'push', 'main-copy'), 'ios=true\nwidgets=true\n');
    });
  });

  it('can be started by hand, which runs every job', () => {
    assert.ok('workflow_dispatch' in ci.on);
  });

  // The iPhone widgets' job holds a macOS runner too, so it runs only when the changes job finds something of its own.
  // e2e-browser, the screens' shards' one result, is skipped only when the run is cancelled.
  it('leaves every other job to run whatever changed', () => {
    const conditional = Object.entries(ci.jobs).filter(([, job]) => job.if).map(([name]) => name);
    assert.deepEqual(conditional, ['e2e-browser', 'ios-simulator', 'ios', 'widgets']);
    assert.equal(ci.jobs['e2e-browser']!.if, '${{ !cancelled() }}');
    assert.deepEqual(ci.jobs.widgets!.needs, ['changes']);
    assert.equal(ci.jobs.widgets!.if, "needs.changes.outputs.widgets == 'true'");
  });
});

describe('the iPhone tests started by hand, .github/workflows/ios-by-hand.yml', () => {
  const byHand = workflow('ios-by-hand.yml');

  it('start only by hand', () => {
    assert.deepEqual(Object.keys(byHand.on), ['workflow_dispatch']);
  });

  it("are CI's iPhone job alone, on the same Mac, without the jobs it waits for", () => {
    const { needs, if: when, ...job } = workflow('ci.yml').jobs['ios-simulator']!;
    assert.ok(needs && when);
    assert.deepEqual(byHand.jobs, { 'ios-by-hand': job });
  });

  // GitHub takes a required check from any workflow's job of that name on the commit, so a result of this run's must
  // never pass for one of another workflow's.
  it("report under a name that is no other workflow's", () => {
    const others = readdirSync(join(repo, '.github/workflows')).filter((file) => file !== 'ios-by-hand.yml');
    const names = others.flatMap((file) => Object.entries(workflow(file).jobs).flatMap(([id, job]) => [id, job.name ?? id]));
    assert.ok(names.includes('ios') && names.includes('cla'));
    assert.deepEqual(names.filter((name) => name.startsWith('ios-by-hand')), []);
  });

  it("run once per branch, a newer start taking the older one's Macs", () => {
    assert.deepEqual(byHand.concurrency, { group: 'ios-by-hand-${{ github.ref }}', 'cancel-in-progress': true });
  });
});

describe('the iPhone tests on iOS 26, .github/workflows/ios-26.yml', () => {
  const older = workflow('ios-26.yml');

  it('start every night and by hand', () => {
    assert.deepEqual(Object.keys(older.on).sort(), ['schedule', 'workflow_dispatch']);
  });

  it("are CI's iPhone job but for the Mac, its Xcode and the iPhone", () => {
    const { needs, if: when, 'runs-on': newest, env, ...job } = workflow('ci.yml').jobs['ios-simulator']!;
    const { if: unlessForked, 'runs-on': mac, env: set, ...same } = older.jobs['ios-26']!;
    assert.ok(needs && when && env && unlessForked);
    assert.deepEqual(same, job);
    assert.notEqual(mac, newest);
    assert.deepEqual(Object.keys(set!).sort(), ['DEVELOPER_DIR', 'IOS_DEVICE', 'MULTISCALE_ONLY']);
  });

  it("report under a name that is no other workflow's", () => {
    const others = readdirSync(join(repo, '.github/workflows')).filter((file) => file !== 'ios-26.yml');
    const names = others.flatMap((file) => Object.entries(workflow(file).jobs).flatMap(([id, job]) => [id, job.name ?? id]));
    assert.deepEqual(names.filter((name) => name.startsWith('ios-26')), []);
  });
});

describe('the browser tests started by hand, .github/workflows/browser-by-hand.yml', () => {
  const byHand = workflow('browser-by-hand.yml');

  it('start only by hand', () => {
    assert.deepEqual(Object.keys(byHand.on), ['workflow_dispatch']);
  });

  it("run on CI's runner, in its image, with its packages", () => {
    const pick = (job: Workflow['jobs'][string]) => {
      const { 'runs-on': runner, container } = job as unknown as Record<string, unknown>;
      return { runner, container, setup: job.steps.slice(1, 4) };
    };
    const shard = pick(workflow('ci.yml').jobs['e2e-browser-shard']!);
    assert.ok(shard.container && shard.setup.length === 3);
    assert.deepEqual(pick(byHand.jobs['browser-by-hand']!), shard);
  });

  it("report under a name that is no other workflow's", () => {
    const others = readdirSync(join(repo, '.github/workflows')).filter((file) => file !== 'browser-by-hand.yml');
    const names = others.flatMap((file) => Object.entries(workflow(file).jobs).flatMap(([id, job]) => [id, job.name ?? id]));
    assert.deepEqual(names.filter((name) => name.startsWith('browser-by-hand')), []);
  });

  it('never put what was typed into a command', () => {
    for (const step of byHand.jobs['browser-by-hand']!.steps) assert.doesNotMatch((step as { run?: string }).run ?? '', /\$\{\{/);
  });
});

describe('.github/workflows/ci.yml concurrency', () => {
  const ci = parse(readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8'));
  // GitHub keeps one run going and one waiting per group: a group without cancelling in progress means a newer push
  // replaces the run still waiting, and the run under way finishes.
  it("groups a pull request's runs, and main's pushes, so a newer push replaces a run still waiting", () => {
    assert.equal(ci.concurrency.group, 'ci-${{ github.event.pull_request.number || github.ref }}');
  });
  it('cancels a pull request run in progress, but lets a run on main finish', () => {
    assert.equal(ci.concurrency['cancel-in-progress'], "${{ github.event_name == 'pull_request' }}");
  });
});
