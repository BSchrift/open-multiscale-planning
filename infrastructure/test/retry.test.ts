import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const script = join(import.meta.dirname, '../../scripts/retry.sh');

/**
 * Runs the script with a command that fails its first `failures` attempts, printing `output` on stderr when it does,
 * with sleep stubbed to log how long it would wait.
 */
function retry(args: string[], { failures = 0, output = 'failed', status = 3, env = {} as Record<string, string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'retry-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'sleep'), `#!/bin/sh\necho "$1" >> "${dir}/slept"\n`);
  chmodSync(join(bin, 'sleep'), 0o755);
  writeFileSync(join(dir, 'tries'), '0');
  writeFileSync(join(dir, 'slept'), '');
  // Counts its tries, prints stdout each time, and fails until it has failed enough.
  const command = ['sh', '-c', `n=$(cat "${dir}/tries"); echo $((n + 1)) > "${dir}/tries"; echo out; if [ "$n" -lt ${failures} ]; then echo "${output}" >&2; exit ${status}; fi`];
  const r = spawnSync('bash', [script, ...args, ...command], {
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, ...env },
  });
  const tries = Number(readFileSync(join(dir, 'tries'), 'utf8'));
  const slept = readFileSync(join(dir, 'slept'), 'utf8').split('\n').filter(Boolean);
  return { ...r, tries, slept, retries: r.stderr.split('\n').filter((line) => line.includes('Retrying:')) };
}

describe('scripts/retry.sh', () => {
  it('runs a command that works once, passing its output through', () => {
    const r = retry(['the download']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.tries, 1);
    assert.equal(r.stdout, 'out\n');
    assert.deepEqual(r.retries, []);
  });

  it('tries again with a growing wait, logging each retry on a line of its own', () => {
    const r = retry(['the download'], { failures: 2 });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.tries, 3);
    assert.deepEqual(r.slept, ['15', '30']);
    assert.deepEqual(r.retries, [
      'Retrying: the download failed (exit 3, attempt 1 of 3). Trying again in 15 seconds.',
      'Retrying: the download failed (exit 3, attempt 2 of 3). Trying again in 30 seconds.',
    ]);
  });

  it('gives up after its last attempt with the command\'s own exit status', () => {
    const r = retry(['the download'], { failures: 5, status: 7 });
    assert.equal(r.status, 7);
    assert.equal(r.tries, 3);
    assert.equal(r.retries.length, 2);
    assert.match(r.stderr, /the download failed 3 times\./);
  });

  it('takes its attempts and first wait from the environment', () => {
    const r = retry(['the download'], { failures: 5, env: { RETRY_ATTEMPTS: '2', RETRY_WAIT: '1' } });
    assert.equal(r.tries, 2);
    assert.deepEqual(r.slept, ['1']);
  });

  it('makes each retry a warning on GitHub Actions, so the run counts them', () => {
    const r = retry(['the download'], { failures: 1, env: { GITHUB_ACTIONS: 'true' } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.retries, ['::warning title=Retry::Retrying: the download failed (exit 3, attempt 1 of 3). Trying again in 15 seconds.']);
  });

  describe('with --apple', () => {
    for (const output of [
      'Error: The network connection was lost.',
      'Error Domain=NSURLErrorDomain Code=-1001 "The request timed out."',
      'Error: HTTP status code: 503. Service Unavailable',
      'Error: HTTP status code: 500. Internal Server Error',
      'request to https://appstoreconnect.apple.com failed, reason: read ECONNRESET',
      'Could not connect to the server.',
      'Error: Gateway Timeout',
    ]) {
      it(`tries again on a passing error: ${output}`, () => {
        const r = retry(['--apple', 'notarizing'], { failures: 1, output });
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.tries, 2);
        assert.equal(r.retries.length, 1);
      });
    }

    for (const output of ['Processing complete\n  status: Invalid', 'Error: HTTP status code: 401. Unauthorized', 'The signature of the binary is invalid.']) {
      it(`fails at once on a rejection: ${output.split('\n').at(-1)}`, () => {
        const r = retry(['--apple', 'notarizing'], { failures: 1, output });
        assert.equal(r.status, 3);
        assert.equal(r.tries, 1);
        assert.deepEqual(r.retries, []);
      });
    }

    it('keeps the command\'s stdout apart from its stderr, so what it prints can still be read', () => {
      const r = retry(['--apple', 'notarizing'], { failures: 1, output: 'The network connection was lost.' });
      assert.equal(r.stdout, 'out\nout\n');
      assert.match(r.stderr, /^The network connection was lost\.$/m);
    });
  });

  it('says how to use it when no command is given', () => {
    const r = spawnSync('bash', [script, 'the download'], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Use: scripts\/retry\.sh/);
  });
});
