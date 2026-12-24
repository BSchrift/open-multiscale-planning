import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const repo = join(import.meta.dirname, '../..');
const script = join(repo, 'scripts/playwright-image.sh');
// Spelled in two halves, so this file isn't itself a use of the image for the check to find.
const IMAGE = ['mcr.microsoft.com', 'playwright'].join('/');
const DIGEST = `sha256:${'a'.repeat(64)}`;
const OTHER_DIGEST = `sha256:${'b'.repeat(64)}`;

const run = (args: string[], cwd = repo, env: Record<string, string> = {}) =>
  spawnSync('bash', [join(cwd, 'scripts/playwright-image.sh'), ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });

/** A throwaway repo holding the script, a lockfile installing @playwright/test at version, and these files, tracked. */
function sandbox(version: string, image: string, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'playwright-image-'));
  mkdirSync(join(root, 'scripts'));
  const text = readFileSync(script, 'utf8').replace(/^image=.*$/m, `image=${image}`);
  writeFileSync(join(root, 'scripts/playwright-image.sh'), text);
  mkdirSync(join(root, 'frontend'));
  writeFileSync(join(root, 'frontend/package-lock.json'), JSON.stringify({ packages: { 'node_modules/@playwright/test': { version } } }));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

describe('scripts/playwright-image.sh', () => {
  it("names the version of @playwright/test the frontend installs, pinned by digest", () => {
    const lock = JSON.parse(readFileSync(join(repo, 'frontend/package-lock.json'), 'utf8'));
    const version = lock.packages['node_modules/@playwright/test'].version;
    const r = run([]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout.trim(), new RegExp(`^${IMAGE.replace(/\./g, '\\.')}:v${version.replace(/\./g, '\\.')}-noble@sha256:[0-9a-f]{64}$`));
  });

  it('passes its check on this repo', () => {
    const r = run(['check']);
    assert.equal(r.status, 0, r.stderr);
  });

  it('fails its check when @playwright/test moves on without the image', () => {
    const image = `${IMAGE}:v1.2.3-noble@${DIGEST}`;
    const root = sandbox('1.2.4', image, { '.github/workflows/ci.yml': `container: ${image}\n` });
    const r = run(['check'], root);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /v1\.2\.3-noble.*@playwright\/test 1\.2\.4.*scripts\/playwright-image\.sh bump/);
  });

  it('fails its check on a use of the image that differs from it, naming where', () => {
    const image = `${IMAGE}:v1.2.3-noble@${DIGEST}`;
    const root = sandbox('1.2.3', image, {
      '.github/workflows/ci.yml': `jobs:\n  a:\n    container: ${image}\n  b:\n    container: ${IMAGE}:v1.2.3-noble@${OTHER_DIGEST}\n`,
      'scripts/shots.sh': `docker run ${IMAGE}:v1.2.3-noble sh\n`,
    });
    const r = run(['check'], root);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /\.github\/workflows\/ci\.yml:5:/);
    assert.match(r.stderr, /scripts\/shots\.sh:1:/);
    assert.doesNotMatch(r.stderr, /ci\.yml:3:/);
  });

  it('bumps every use of the image to the digest of the version installed', () => {
    const old = `${IMAGE}:v1.2.3-noble@${DIGEST}`;
    const root = sandbox('1.3.0', old, {
      '.github/workflows/ci.yml': `container: ${old}\n`,
      'infrastructure/lib/stack.ts': `const image = '${old}';\n`,
    });
    // The registry, answering for the new version's tag only.
    const bin = join(root, 'stub-bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\ncase "$*" in *manifests/v1.3.0-noble*) printf 'HTTP/2 200\\r\\nDocker-Content-Digest: ${OTHER_DIGEST}\\r\\n\\r\\n' ;; *) exit 22 ;; esac\n`);
    chmodSync(join(bin, 'curl'), 0o755);
    const r = run(['bump'], root, { PATH: `${bin}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.stderr);
    const want = `${IMAGE}:v1.3.0-noble@${OTHER_DIGEST}`;
    assert.equal(r.stdout.trim(), want);
    assert.equal(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'), `container: ${want}\n`);
    assert.equal(readFileSync(join(root, 'infrastructure/lib/stack.ts'), 'utf8'), `const image = '${want}';\n`);
    assert.equal(run([], root).stdout.trim(), want);
    assert.equal(run(['check'], root).status, 0);
  });
});

describe("CI's browser jobs", () => {
  const image = run([]).stdout.trim();
  const workflows = readdirSync(join(repo, '.github/workflows')).filter((name) => name.endsWith('.yml'));
  const read = (name: string) => readFileSync(join(repo, '.github/workflows', name), 'utf8');

  it('never install browsers or their system libraries on the runner', () => {
    for (const name of workflows) assert.doesNotMatch(read(name), /playwright install/, name);
  });

  it("run in Playwright's image, or drive its browsers from beside Docker", () => {
    const ci = parse(read('ci.yml'));
    assert.deepEqual(ci.jobs['e2e-browser-shard'].container, { image, options: '--ipc=host --privileged' });
    for (const job of ['e2e-stack', 'e2e-compat', 'e2e-staging-retention']) {
      assert.ok(ci.jobs[job].steps.some((step: { run?: string }) => step.run?.includes('scripts/playwright-image.sh serve')), job);
    }
    assert.deepEqual(parse(read('perf.yml')).jobs.time.container, { image, options: '--ipc=host' });
    // The nightly empties the file cache before a cold start, which only a privileged container may do.
    for (const [name, options] of [['perf-main.yml', '--ipc=host'], ['perf-nightly.yml', '--ipc=host --privileged']]) {
      // The Mac app's rows drive Electron, which brings its own Chromium, on the runner.
      assert.deepEqual(parse(read(name!)).jobs.time.container, { image: `\${{ matrix.platform != 'mac' && '${image}' || '' }}`, options }, name);
    }
    for (const job of ['sync', 'battery']) {
      assert.ok(parse(read('perf-nightly.yml')).jobs[job].steps.some((step: { run?: string }) => step.run?.includes('scripts/playwright-image.sh serve')), job);
    }
  });

  it('check that the image matches @playwright/test', () => {
    const ci = parse(read('ci.yml'));
    assert.ok(ci.jobs.frontend.steps.some((step: { run?: string }) => step.run === 'scripts/playwright-image.sh check'));
  });
});
