import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const repo = join(import.meta.dirname, '../..');

/**
 * Runs scripts/test-ios.sh for the extensions-off build in a throwaway repo, with the Mac's tools stubbed to log what
 * they're asked. The stubbed Simulator finishes booting only once the build has started, as a new Simulator on CI takes
 * minutes to, and the run ends at `simctl bootstatus`, which every stub after it would need a real app for.
 */
function testIos({ bootStatus = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'test-ios-'));
  mkdirSync(join(root, 'scripts'));
  cpSync(join(repo, 'scripts/test-ios.sh'), join(root, 'scripts/test-ios.sh'));
  mkdirSync(join(root, 'frontend/ios/harness'), { recursive: true });
  writeFileSync(join(root, 'frontend/ios/harness/index.html'), '<!doctype html>');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const log = join(root, 'log');
  writeFileSync(log, '');
  const stub = (name: string, body = '') => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "$LOG"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub('docker', 'exit 1');
  stub('npm');
  stub('npx');
  // The page's retention, which the throwaway repo has neither the config nor the packages to read.
  stub('node');
  stub('defaults');
  stub('xcodebuild');
  stub(
    'xcrun',
    `case "$1 $2" in
  "simctl create") echo DEVICE-1 ;;
  "simctl boot")
    i=0
    until grep -q build-for-testing "$LOG"; do i=$((i + 1)); [ "$i" -lt 100 ] || exit 1; sleep 0.1; done
    echo booted >> "$LOG"
    exit ${bootStatus} ;;
  "simctl bootstatus") exit 3 ;;
esac`,
  );
  const r = spawnSync('bash', [join(root, 'scripts/test-ios.sh')], {
    encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, LOG: log, MULTISCALE_BUILD_LOCK: '1', MULTISCALE_RUNS: 'NO', HOME: root },
  });
  return { status: r.status, output: r.stdout + r.stderr, log: readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

describe('scripts/test-ios.sh', () => {
  it('builds the app while its new Simulator boots, and waits for the boot only before the tests', () => {
    const r = testIos();
    assert.equal(r.status, 3, r.output);
    const at = (pattern: RegExp) => r.log.findIndex((line) => pattern.test(line));
    const build = r.log[at(/^xcodebuild build-for-testing /)]!;
    assert.ok(at(/^xcrun simctl boot DEVICE-1$/) < at(/^xcodebuild build-for-testing /), r.log.join('\n'));
    assert.ok(at(/^xcodebuild build-for-testing /) < at(/^booted$/), r.log.join('\n'));
    assert.ok(at(/^booted$/) < at(/^xcrun simctl bootstatus DEVICE-1$/), r.log.join('\n'));
    // The build names only the kind of Simulator, so it doesn't depend on the booting one.
    assert.match(build, / -destination generic\/platform=iOS Simulator /);
    assert.doesNotMatch(build, /DEVICE-1/);
    assert.match(build, / MULTISCALE_EXTENSIONS=NO/);
  });

  it("stops when the Simulator doesn't boot", () => {
    const r = testIos({ bootStatus: 1 });
    assert.equal(r.status, 1, r.output);
    assert.ok(!r.log.some((line) => line.startsWith('xcrun simctl bootstatus')), r.log.join('\n'));
  });
});
