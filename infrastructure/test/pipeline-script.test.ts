import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { ran, sandboxRepo } from './sandbox.ts';

const stackOutputs = JSON.stringify([
  { OutputKey: 'ApiUrl', OutputValue: 'https://api.example.net' },
  { OutputKey: 'CognitoDomain', OutputValue: 'https://auth.example.net' },
  { OutputKey: 'AppClientId', OutputValue: 'client' },
  { OutputKey: 'ReleaseBucket', OutputValue: 'bucket' },
  { OutputKey: 'WebUrl', OutputValue: 'https://web.example.net' },
  { OutputKey: 'ReleaseUrl', OutputValue: 'https://release.example.net' },
]);
const shell = { electron: 'e1', ios: 'i1' };
// The MacApp step's record of an app it checked (mac-inbox.ts appRecord).
const APP_RECORD = { version: '0.1.5', build: 5, shell: 'e2', folder: 'mac/0.1.5/', file: 'Multiscale.zip', sha512: `${'A'.repeat(86)}==`, size: 9 };
const feedWith = (s: object) => JSON.stringify({ manifest: JSON.stringify({ version: 'old', build: 0, shell: s, files: [] }), signature: 'x' });

// aws answers get-parameter from $PARAMS, a folder of files named like the parameter with / as _, and s3 from a folder
// per bucket under $PARAMS/s3 (fake-s3.ts), the record of a checked Mac app on a downloads host included.
const fakeS3 = join(import.meta.dirname, 'fake-s3.ts');
function sandbox() {
  const s = sandboxRepo('pipeline.sh');
  s.stub('aws', `echo "aws AWS_PROFILE=$AWS_PROFILE $*" >> "$LOG"
case "$*" in
  *get-parameter*) name="$(echo "$*" | sed -E 's/.*--name ([^ ]+).*/\\1/' | tr / _)"; [ -f "$PARAMS/$name" ] && cat "$PARAMS/$name" || exit 254;;
  *start-pipeline-execution*) echo exec-1;;
  *get-pipeline-state*) [ -f "$PARAMS/promote" ] && cat "$PARAMS/promote" || printf 'None\tNone\n';;
  *get-pipeline-execution*) echo abc1234;;
  *"sts get-caller-identity"*) echo "\${ACCOUNT:-210987654321}";;
  *list-state-machines*) echo arn:aws:states:us-west-2:111111111111:stateMachine:Promotion03C22B74-abc;;
  *list-executions*) echo arn:aws:states:us-west-2:111111111111:execution:Promotion03C22B74-abc:run-1;;
  *describe-stacks*) echo '${stackOutputs}';;
  *"s3api head-object"*) [ -f "$PARAMS/s3/$(echo "$*" | sed -E 's|.*--bucket ([^ ]+) --key ([^ ]+).*|\\1/\\2|')" ] || exit 254;;
  *"s3api list-objects-v2"*) (cd "$PARAMS/s3/$(echo "$*" | sed -E 's|.*--bucket ([^ ]+).*|\\1|')" 2>/dev/null && find "$(echo "$*" | sed -E 's|.*--prefix ([^ ]+).*|\\1|')" -type f 2>/dev/null) || true;;
  "s3 "*) exec node ${fakeS3} "$@";;
esac`);
  for (const name of ['go', 'npm', 'sleep', 'apt-get']) s.stub(name, `echo "${name} $*" >> "$LOG"`);
  // A web build of a checkout that holds a version.json, as a commit the MacApp step builds again does, carries it.
  // It logs the git config a build is given, which the version's stamp reads.
  s.stub('npx', `echo "npx $*\${GIT_CONFIG_COUNT:+ (git -c $GIT_CONFIG_KEY_0=$GIT_CONFIG_VALUE_0)}" >> "$LOG"
case "$*" in
  "vite build"*) out="$(echo "$*" | sed -E 's/.*--outDir ([^ ]+).*/\\1/')" && mkdir -p "$out" && { [ ! -f version.json ] || cp version.json "$out/"; };;
  "cdk synth"*) out="$(echo "$*" | sed -E 's/.* -o ([^ ]+).*/\\1/')" && mkdir -p "$out" && echo "$*" >"$out/template.json";;
esac
exit 0`);
  s.stub('xvfb-run', 'shift; exec "$@"');
  // The hosts serve what the bucket holds: web/ on the web host and release/ on the release host, or $STALE_HOST's old copy.
  s.stub('curl', `echo "curl $*" >> "$LOG"
url="$(printf '%s\\n' "$@" | grep '^https://')"
case "$url" in
  https://web.example.net/*) key="web/\${url#https://web.example.net/}";;
  https://release.example.net/*) key="release/\${url#https://release.example.net/}";;
esac
[ -n "$STALE_HOST" ] && case "$url" in "$STALE_HOST"*) echo '{"version":"stale"}'; exit 0;; esac
cat "$PARAMS/s3/bucket/$key" 2>/dev/null || exit 22`);
  // A worktree of a commit is its checkout under $PARAMS/checkouts.
  s.stub('git', `echo "git $*" >> "$LOG"; case "$*" in *rev-parse*) echo abc123;; *"worktree add"*) for a in "$@"; do dir="$commit"; commit="$a"; done; cp -R "$PARAMS/checkouts/$commit" "$dir";; esac`);
  for (const env of ['staging', 'prod']) {
    writeFileSync(join(s.config, `${env}.release-key.pem`), generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }));
  }
  // What the steps call beyond this script.
  mkdirSync(join(s.root, 'frontend/scripts'), { recursive: true });
  writeFileSync(join(s.root, 'frontend/scripts/sign-release.mjs'), '// the signer\n');
  // The real one, which needs nothing installed: latest-mac.yml must come out as electron-updater reads it.
  writeFileSync(join(s.root, 'frontend/scripts/latest-mac.mjs'), readFileSync(join(import.meta.dirname, '../../frontend/scripts/latest-mac.mjs')));
  const logArgs = (name: string) => `import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.LOG, '${name} ' + process.argv.slice(2).join(' ') + ' ENV=' + process.env.ENV + ' SEVENZIP=' + process.env.SEVENZIP + ' MAC_TEAM_ID=' + process.env.MAC_TEAM_ID + '\\n');\n`;
  writeFileSync(join(s.root, 'frontend/scripts/electron-compile.mjs'), `${logArgs('electron-compile')}import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('dist-electron', { recursive: true });\nwriteFileSync('dist-electron/main.cjs', process.env.ENV);\n`);
  // record and live-record write the app record as mac-inbox.ts does: from the inbox, or from the live mac/manifest.json.
  writeFileSync(join(s.root, 'frontend/scripts/mac-inbox.ts'), `${logArgs('mac-inbox')}import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const [command, env, from, out] = process.argv.slice(2);
const write = (record) => { mkdirSync(out + '/app-record', { recursive: true }); writeFileSync(out + '/app-record/' + env + '.json', JSON.stringify(record)); };
if (command === 'record') {
  write(${JSON.stringify(APP_RECORD)});
  writeFileSync(out + '/' + env + '/manifest.json', JSON.stringify({ record: ${JSON.stringify(APP_RECORD)} }));
} else if (command === 'live-record') {
  const live = existsSync(from) ? readFileSync(from, 'utf8') : '';
  if (live.includes('"record"')) write(JSON.parse(live).record);
} else if (command === 'pick') {
  // The commit itself once its build is in the inbox, or else the first of SAME_NATIVE, the commits before it inboxBuildFor
  // finds with its Mac native code, newest first, whose build is.
  const [, , commit, keys, , ...skip] = process.argv.slice(2);
  const listed = readFileSync(keys, 'utf8');
  const pick = [commit, ...(process.env.SAME_NATIVE ?? '').split(' ')].find((c) => c && listed.includes('inbox/' + c + '/' + env + '/manifest.json') && !skip.includes(c));
  if (pick) console.log(pick);
} else if (command === 'stamp-length') {
  // As stampLength: the length of the hash the manifest's version ends in.
  const version = JSON.parse(readFileSync(env, 'utf8')).version;
  if (version) console.log(version.split('-').pop().length);
} else process.exit(process.env.VERIFY_FAILS === '1' || process.env.VERIFY_FAILS === from ? 1 : 0);
\n`);
  // DEPLOYED_FAILS makes the suites fail, as they do when a deployment is wrong. PUBLISHED_FAILS fails only the run
  // against what a release just published, which names the version it must serve.
  writeFileSync(join(s.root, 'scripts/test-deployed.sh'), '#!/bin/sh\necho "test-deployed ENV=$ENV EXPECT_VERSION=$EXPECT_VERSION EXPECT_FEEDS=$EXPECT_FEEDS SKIP_IOS=$SKIP_IOS SKIP_HISTORY=$SKIP_HISTORY SKIP_RETENTION=$SKIP_RETENTION DEPLOYED_BEFORE_PUBLISH=$DEPLOYED_BEFORE_PUBLISH WEB_ONLY=$WEB_ONLY" >> "$LOG"\n[ -z "$DEPLOYED_FAILS" ] && { [ -z "$PUBLISHED_FAILS" ] || [ -z "$EXPECT_VERSION" ]; }\n');
  chmodSync(join(s.root, 'scripts/test-deployed.sh'), 0o755);
  writeFileSync(join(s.root, 'scripts/perf-publish.sh'), '#!/bin/sh\necho "perf-publish AWS_PROFILE=$AWS_PROFILE $*" >> "$LOG"\n[ -z "$PUBLISH_FAILS" ]\n');
  writeFileSync(join(s.root, 'scripts/integration.sh'), '#!/bin/sh\necho "integration ENV=$ENV MULTISCALE_REQUEST_MIX=$MULTISCALE_REQUEST_MIX INTEGRATION_RUN=$INTEGRATION_RUN" >> "$LOG"\n[ -z "$MIX_FAILS" ]\n');
  writeFileSync(join(s.root, 'scripts/test-perf.sh'), '#!/bin/sh\necho "test-perf PERF_SYNC=$PERF_SYNC PERF_PLATFORMS=$PERF_PLATFORMS" >> "$LOG"\n[ -z "$PERF_FAILS" ]\n');
  writeFileSync(join(s.root, 'scripts/test-retention.sh'), '#!/bin/sh\necho "test-retention ENV=$ENV" >> "$LOG"\n[ -z "$RETENTION_FAILS" ]\n');
  // The lease on staging's test users logs who took it, then runs the step holding it (staging-lease.stack.test.ts tests
  // the real one).
  writeFileSync(join(s.root, 'scripts/staging-lease.sh'), '#!/bin/sh\necho "staging-lease $1" >> "$LOG"\nshift\nSTAGING_LEASE_HELD=1 exec "$@"\n');
  for (const script of ['perf-publish', 'integration', 'test-perf', 'test-retention', 'staging-lease']) chmodSync(join(s.root, `scripts/${script}.sh`), 0o755);
  const params = join(s.root, 'params');
  mkdirSync(params);
  const param = (name: string, value: string) => writeFileSync(join(params, name.replaceAll('/', '_')), `${value}\n`);
  const run = (args: string[], env: Record<string, string> = {}) =>
    ran('bash', [join(s.root, 'scripts/pipeline.sh'), ...args], { env: { ...s.env, PARAMS: params, HOME: s.root, ...env } as NodeJS.ProcessEnv });
  // What a bucket holds, as s3://<bucket>/<key>.
  const object = (url: string) => join(params, 's3', url.slice('s3://'.length));
  const put = (url: string, value: string) => {
    mkdirSync(dirname(object(url)), { recursive: true });
    writeFileSync(object(url), value);
  };
  const get = (url: string) => (existsSync(object(url)) ? readFileSync(object(url), 'utf8') : null);
  // A release as the pipeline runs one (pipeline-stack.ts): on staging, this commit's web app suite against what it still
  // serves first; then publishing, as the stack sets it up, given the hashes the steps that made its artifacts recorded;
  // the suites against what it published; and publishing again to keep it or switch it back. It stops at the first step
  // that fails, as CodePipeline does, and answers as one run of them all.
  const publishing = { RELEASE_ROLE: 'multiscale-publish', TARGETS: 'staging:210987654321:us-east-2:ms-staging prod:210987654321:us-east-2:ms-prod' };
  const hash = async (dir?: string) => (dir ? (await run(['tree-hash', dir])).stdout.trim() : '');
  const release = async (envName: 'staging' | 'prod', env: Record<string, string> = {}, recorded: Record<string, string> = {}) => {
    const runs: Awaited<ReturnType<typeof run>>[] = [];
    const step = async (name: string, more: Record<string, string> = {}) => {
      const r = await run([name], { ...env, ...more });
      runs.push(r);
      return r.status === 0;
    };
    const hashes = {
      WEB_SHA256: await hash(env.CODEBUILD_SRC_DIR_Built && join(env.CODEBUILD_SRC_DIR_Built, 'web', envName)),
      SIGNED_SHA256: await hash(env[`CODEBUILD_SRC_DIR_Signed${envName === 'staging' ? 'Staging' : 'Prod'}`]),
      MAC_SHA256: await hash(env.CODEBUILD_SRC_DIR_MacApps),
      ...recorded,
    };
    if ((envName === 'prod' || await step('test-staging')) && await step(`publish-${envName}`, { ...publishing, ...hashes })) {
      const [VERSION, SURFACES] = (await ran('bash', ['-c', '. "$1" && printf "%s\\n%s" "$VERSION" "$SURFACES"', '_', join(s.root, 'exported.env')], {})).stdout.split('\n') as [string, string];
      const passed = await step(`check-${envName}`, { VERSION, SURFACES }) ? 'yes' : 'no';
      await step(`confirm-${envName}`, { ...publishing, VERSION, SURFACES, PASSED: passed });
    }
    return { status: runs.at(-1)!.status, stdout: runs.map((r) => r.stdout).join(''), stderr: runs.map((r) => r.stderr).join('') };
  };
  return { ...s, run, param, params, put, get, release, hash, publishing };
}

// A release bucket with versions kept, each surface serving 0.1.0-ccc, and the history that got them there. 0.1.0-ios
// needs a newer iPhone app. As a bucket from before the shared feed was deleted, it still holds that feed and its lines.
const feedOf = (version: string, build: number, s: object = shell) => JSON.stringify({ manifest: JSON.stringify({ version, build, shell: s, files: [] }), signature: 'x' });
function kept(s: ReturnType<typeof sandbox>) {
  const versions: [string, number, object][] = [['0.1.0-aaa', 1, shell], ['0.1.0-bbb', 2, shell], ['0.1.0-ccc', 3, shell], ['0.1.0-ios', 4, { electron: 'e1', ios: 'i2' }]];
  for (const [version, build, sh] of versions) {
    s.put(`s3://bucket/versions/${version}/web/version.json`, JSON.stringify({ version, build, shell: sh }));
    s.put(`s3://bucket/versions/${version}/web/index.html`, `<html>${version}</html>`);
    s.put(`s3://bucket/versions/${version}/release.json`, feedOf(version, build, sh));
  }
  s.put('s3://bucket/web/version.json', JSON.stringify({ version: '0.1.0-ccc', build: 3, shell }));
  s.put('s3://bucket/web/index.html', '<html>0.1.0-ccc</html>');
  for (const feed of ['desktop/release.json', 'iphone/release.json', 'release.json']) s.put(`s3://bucket/release/${feed}`, feedOf('0.1.0-ccc', 3));
  const line = (version: string, day: number) => ({ version, build: Number(version.at(-1) === 'a' ? 1 : version.at(-1) === 'b' ? 2 : 3), at: `2026-11-0${day}T10:00:00Z` });
  s.put('s3://bucket/state/history.json', JSON.stringify({
    web: [line('0.1.0-aaa', 1), line('0.1.0-bbb', 2), line('0.1.0-ccc', 3)],
    desktop: [line('0.1.0-bbb', 2), line('0.1.0-ccc', 3)],
    iphone: [line('0.1.0-ccc', 3)],
    shared: [line('0.1.0-bbb', 2), line('0.1.0-ccc', 3)],
  }));
}
const served = (s: ReturnType<typeof sandbox>, key: string) => {
  const r = JSON.parse(s.get(`s3://bucket/${key}`)!) as { version?: string; manifest?: string };
  return r.manifest ? (JSON.parse(r.manifest) as { version: string }).version : r.version;
};

// Each test has a repo of its own. Four at once, as many as GitHub's runner has cores: the scripts start hundreds of small
// programs, and all of them together left the other files' tests waiting for a turn.
const sideBySide = { concurrency: 4 };

describe('scripts/pipeline.sh, from a Mac', sideBySide, () => {
  it("pauses and resumes main's releases with a parameter, signed in to the control account", async () => {
    const s = sandbox();
    assert.equal((await s.run(['pause'])).status, 0);
    assert.match(s.log(), /aws AWS_PROFILE=ms-control ssm put-parameter --name \/multiscale\/pipeline\/paused --type String --overwrite --value true/);
    assert.equal((await s.run(['resume'])).status, 0);
    assert.match(s.log(), /--name \/multiscale\/pipeline\/paused --type String --overwrite --value false/);
  });

  it('starts a run by hand, which the pause lets through, at a commit and skipping the canary when asked', async () => {
    const s = sandbox();
    const r = await s.run(['run']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /codepipeline start-pipeline-execution --name Multiscale --variables name=RUN,value=hand name=CANARY,value=on name=ALARMS,value=on --query/);
    const skip = sandbox();
    assert.equal((await skip.run(['run'], { COMMIT: 'abc123', CANARY: 'skip', ENV: 'prod' })).status, 0);
    assert.match(skip.log(), /name=CANARY,value=skip name=ALARMS,value=on --source-revisions actionName=GitHub,revisionType=COMMIT_ID,revisionValue=abc123/);
  });

  it('stops the run waiting in its window before prod, and says which commit', async () => {
    const s = sandbox();
    writeFileSync(join(s.params, 'promote'), 'exec-7\tInProgress\n');
    const r = await s.run(['stop']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /aws AWS_PROFILE=ms-control codepipeline stop-pipeline-execution --pipeline-name Multiscale --pipeline-execution-id exec-7 --abandon/);
    assert.match(r.stdout, /Stopped run exec-7, at abc1234, before prod/);
    // And its window, so the email's Promote now link no longer promotes anything.
    assert.match(s.log(), /stepfunctions list-executions --state-machine-arn arn:aws:states:us-west-2:111111111111:stateMachine:Promotion03C22B74-abc --status-filter RUNNING/);
    assert.match(s.log(), /stepfunctions stop-execution --execution-arn arn:aws:states:us-west-2:111111111111:execution:Promotion03C22B74-abc:run-1/);
  });

  it('stops nothing when no run is waiting before prod', async () => {
    for (const promote of [null, 'exec-7\tSucceeded\n']) {
      const s = sandbox();
      if (promote) writeFileSync(join(s.params, 'promote'), promote);
      const r = await s.run(['stop']);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /No run is waiting to go to prod/);
      assert.doesNotMatch(s.log(), /stop-pipeline-execution|stop-execution/);
    }
  });

  it('starts a run with the release alarms off when asked', async () => {
    const s = sandbox();
    const r = await s.run(['run'], { ALARMS: 'off' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /--variables name=RUN,value=hand name=CANARY,value=on name=ALARMS,value=off/);
    assert.match(r.stdout, /with the release alarms off/);
  });

  it('refuses any other CANARY, ALARMS or ENV before calling AWS', async () => {
    for (const env of [{ CANARY: 'off' }, { ALARMS: 'no' }, { ENV: 'staging' }] as Record<string, string>[]) {
      const s = sandbox();
      assert.notEqual((await s.run(['run'], env)).status, 0);
      assert.doesNotMatch(s.log(), /^aws /m);
    }
  });

  // release-surface reads the environment's outputs, which make deploy writes on the Mac.
  const surfaces = () => {
    const s = sandbox();
    writeFileSync(join(s.config, 'staging.outputs.json'), JSON.stringify(Object.fromEntries((JSON.parse(stackOutputs) as { OutputKey: string; OutputValue: string }[]).map((o) => [o.OutputKey, o.OutputValue]))));
    kept(s);
    return s;
  };

  it('lists what each surface serves, its last versions and the versions kept, signed in to the environment', async () => {
    const s = surfaces();
    const r = await s.run(['release-surface'], { ENV: 'staging' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /aws AWS_PROFILE=ms-staging sts get-caller-identity/);
    for (const surface of ['web', 'desktop', 'iphone']) assert.match(r.stdout, new RegExp(`^  ${surface} +0\\.1\\.0-ccc$`, 'm'));
    // The shared feed is gone, though the history still has its lines.
    assert.doesNotMatch(r.stdout, /shared/);
    assert.match(r.stdout, /^  web +0\.1\.0-ccc 2026-11-03T10:00:00Z, 0\.1\.0-bbb 2026-11-02T10:00:00Z, 0\.1\.0-aaa 2026-11-01T10:00:00Z$/m);
    assert.match(r.stdout, /Versions kept, newest first:\n(  0\.1\.0-(aaa|bbb|ccc|ios) +uploaded \S+ \S+\n){4}/);
    assert.doesNotMatch(s.log(), /s3 cp s3:\/\/\S+ s3:\/\//);
  });

  it('switches web back to a version kept, and records it', async () => {
    const s = surfaces();
    const r = await s.run(['release-surface'], { ENV: 'staging', SURFACE: 'web', VERSION: '0.1.0-bbb' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(s.get('s3://bucket/web/index.html'), '<html>0.1.0-bbb</html>');
    assert.equal(served(s, 'web/version.json'), '0.1.0-bbb');
    assert.match(r.stdout, /Switched staging's web from 0\.1\.0-ccc to 0\.1\.0-bbb/);
    assert.doesNotMatch(r.stdout, /further back/);
    assert.deepEqual((JSON.parse(s.get('s3://bucket/state/history.json')!) as Record<string, { version: string }[]>).web!.map((l) => l.version), ['0.1.0-aaa', '0.1.0-bbb', '0.1.0-ccc', '0.1.0-bbb']);
  });

  it('says so when web goes back further than the version before, which the compatibility test does not cover', async () => {
    const s = surfaces();
    const r = await s.run(['release-surface'], { ENV: 'staging', SURFACE: 'web', VERSION: '0.1.0-aaa' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /further back than the version before/);
    assert.equal(served(s, 'web/version.json'), '0.1.0-aaa');
  });

  it('switches only the feed named', async () => {
    const s = surfaces();
    assert.equal((await s.run(['release-surface'], { ENV: 'staging', SURFACE: 'desktop', VERSION: '0.1.0-bbb' })).status, 0);
    assert.equal(served(s, 'release/desktop/release.json'), '0.1.0-bbb');
    assert.equal(served(s, 'release/iphone/release.json'), '0.1.0-ccc');
  });

  it('refuses the shared feed, which is gone, before calling AWS', async () => {
    const s = surfaces();
    const r = await s.run(['release-surface'], { ENV: 'staging', SURFACE: 'shared', VERSION: '0.1.0-bbb' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /There's no shared feed any more: each app reads its own\. SURFACE must be web, desktop or iphone\./);
    assert.doesNotMatch(s.log(), /^aws /m);
  });

  it("switches the desktop feed across native code to a version that names an app the downloads host has, with that app's disk image and record", async () => {
    const s = surfaces();
    const app = { ...APP_RECORD, version: '0.1.2', folder: 'mac/0.1.2/', shell: 'e0' };
    s.put('s3://bucket/versions/0.1.0-bbb/web/version.json', JSON.stringify({ version: '0.1.0-bbb', build: 2, shell: { electron: 'e0', ios: 'i1' } }));
    s.put('s3://bucket/versions/0.1.0-bbb/release.json', JSON.stringify({ manifest: JSON.stringify({ version: '0.1.0-bbb', build: 2, shell: { electron: 'e0', ios: 'i1' }, files: [], app }), signature: 'x' }));
    s.put('s3://bucket/downloads/mac/0.1.2/latest-mac.yml', 'version: 0.1.2');
    s.put('s3://bucket/downloads/mac/0.1.2/Multiscale.dmg', 'old disk image');
    const r = await s.run(['release-surface'], { ENV: 'staging', SURFACE: 'desktop', VERSION: '0.1.0-bbb' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(served(s, 'release/desktop/release.json'), '0.1.0-bbb');
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), 'old disk image');
    assert.deepEqual(JSON.parse(s.get('s3://bucket/mac/manifest.json')!), { record: app });
    // The disk image and the record go first, so the feed never names an app the downloads host doesn't offer.
    assert.match(s.log(), /s3:\/\/bucket\/downloads\/Multiscale\.dmg(.*\n)*.*s3:\/\/bucket\/mac\/manifest\.json(.*\n)*.*s3:\/\/bucket\/release\/desktop\/release\.json/);
    // Without an app, or with one whose folder isn't there, it's refused as before, and the iPhone feed never crosses.
    for (const [surface, change] of [['desktop', () => s.put('s3://bucket/versions/0.1.0-bbb/release.json', JSON.stringify({ manifest: JSON.stringify({ version: '0.1.0-bbb', build: 2, shell: { electron: 'e9', ios: 'i1' }, files: [] }), signature: 'x' }))], ['iphone', () => {}]] as const) {
      change();
      s.put('s3://bucket/versions/0.1.0-bbb/web/version.json', JSON.stringify({ version: '0.1.0-bbb', build: 2, shell: { electron: 'e9', ios: 'i9' } }));
      const refused = await s.run(['release-surface'], { ENV: 'staging', SURFACE: surface, VERSION: '0.1.0-bbb' });
      assert.notEqual(refused.status, 0);
      assert.match(refused.stderr, new RegExp(`other native code than the apps staging's ${surface} feed serves`));
    }
  });

  it("refuses a version not kept, or one the feed's apps couldn't take, and switches nothing", async () => {
    for (const [surface, version, why] of [['web', '0.1.0-zzz', /keeps no version 0\.1\.0-zzz/], ['iphone', '0.1.0-ios', /other native code than the apps staging's iphone feed serves/]] as const) {
      const s = surfaces();
      const r = await s.run(['release-surface'], { ENV: 'staging', SURFACE: surface, VERSION: version });
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, why);
      assert.doesNotMatch(s.log(), /s3 cp s3:\/\/\S+ s3:\/\//);
    }
    // The Mac's native code is the same, and web runs none.
    for (const surface of ['desktop', 'web']) assert.equal((await surfaces().run(['release-surface'], { ENV: 'staging', SURFACE: surface, VERSION: '0.1.0-ios' })).status, 0);
  });

  it('refuses another ENV or SURFACE, or a VERSION with no SURFACE, before calling AWS, and a profile signed in elsewhere', async () => {
    for (const env of [{ ENV: 'dev' }, { ENV: 'staging', SURFACE: 'watch', VERSION: '0.1.0-bbb' }, { ENV: 'staging', VERSION: '0.1.0-bbb' }] as Record<string, string>[]) {
      const s = surfaces();
      assert.notEqual((await s.run(['release-surface'], env)).status, 0);
      assert.doesNotMatch(s.log(), /^aws /m);
    }
    const elsewhere = surfaces();
    const r = await elsewhere.run(['release-surface'], { ENV: 'staging', SURFACE: 'web', VERSION: '0.1.0-bbb', ACCOUNT: '123456789012' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /signed in to account 123456789012/);
    assert.doesNotMatch(elsewhere.log(), /s3 /);
  });

  it("uploads the config files where the steps read them, and each release key only where the signing step does", async () => {
    const s = sandbox();
    const r = await s.run(['config']);
    assert.equal(r.status, 0, r.stderr);
    for (const file of ['control.yaml', 'staging.yaml', 'prod.yaml']) {
      assert.match(s.log(), new RegExp(`put-parameter --name /multiscale/pipeline/config/${file.replaceAll('.', '\\.')} --type SecureString --overwrite`));
    }
    for (const env of ['staging', 'prod']) {
      // The public half, for the web build, and the key, encrypted with the key only the signing step may decrypt with.
      assert.match(s.log(), new RegExp(`put-parameter --name /multiscale/pipeline/config/${env}\\.release-key\\.pub --type String --overwrite --value [A-Za-z0-9+/]{43}=`));
      assert.match(s.log(), new RegExp(`delete-parameter --name /multiscale/pipeline/signing/${env}\\.release-key\\.pem\\n.*put-parameter --name /multiscale/pipeline/signing/${env}\\.release-key\\.pem --type SecureString --key-id alias/multiscale-release-signing --value file://`));
    }
    assert.doesNotMatch(s.log(), /config\/\w+\.release-key\.pem/);
  });

  it('uploads nothing when a file is missing', async () => {
    const s = sandbox();
    rmSync(join(s.config, 'prod.release-key.pem'));
    const r = await s.run(['config']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /prod\.release-key\.pem/);
    assert.doesNotMatch(s.log(), /put-parameter/);
  });

  // make release-tag. git as a clone sees it: $TAGS are tags in this clone and $REMOTE_TAGS tags only on GitHub. The
  // day is fixed, since the tag is named after it.
  const tagging = () => {
    const s = sandbox();
    s.stub('git', `echo "git $*" >> "$LOG"
for last; do :; done
case "$*" in
  *"rev-parse -q --verify refs/tags/"*) case " $TAGS " in *" \${last#refs/tags/} "*) exit 0;; *) exit 1;; esac;;
  *"ls-remote --exit-code --tags origin"*) case " $REMOTE_TAGS " in *" $last "*) exit 0;; *) exit 2;; esac;;
esac`);
    s.stub('date', 'echo 2026-11-13');
    s.param('/multiscale/pipeline/released', 'abc1234def');
    return s;
  };

  it("tags the commit prod last released with the day's date and that release's notes, and pushes the tag", async () => {
    const s = tagging();
    s.param('/multiscale/pipeline/released', 'abc1234def Canary skipped. Release alarms off.');
    const r = await s.run(['tag']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /aws AWS_PROFILE=ms-control ssm get-parameter --name \/multiscale\/pipeline\/released /);
    assert.match(s.log(), /git -C \S+ fetch --quiet origin abc1234def\n/);
    assert.match(s.log(), /git -C \S+ tag -a release-2026-11-13 -m Released to prod by the pipeline\. Canary skipped\. Release alarms off\. abc1234def\n/);
    assert.match(s.log(), /git -C \S+ push --quiet origin release-2026-11-13\n/);
    assert.match(r.stdout, /Tagged abc1234def as release-2026-11-13\.\n/);
    assert.doesNotMatch(r.stdout, /make release/);
  });

  it("numbers a second release on the same day, whether the day's tag is in this clone or only on GitHub", async () => {
    for (const [here, remote, want] of [
      ['release-2026-11-13', '', 'release-2026-11-13-2'],
      ['', 'release-2026-11-13', 'release-2026-11-13-2'],
      ['release-2026-11-13', 'release-2026-11-13-2', 'release-2026-11-13-3'],
    ]) {
      const s = tagging();
      const r = await s.run(['tag'], { TAGS: here!, REMOTE_TAGS: remote! });
      assert.equal(r.status, 0, r.stderr);
      // A release with no notes says only that, with nothing after the full stop.
      assert.match(s.log(), new RegExp(`tag -a ${want} -m Released to prod by the pipeline\\. abc1234def\\n`));
      assert.match(s.log(), new RegExp(`push --quiet origin ${want}\\n`));
      assert.equal(s.log().match(/ tag -a /g)?.length, 1);
    }
  });
});

describe('scripts/pipeline.sh, in CodeBuild', sideBySide, () => {
  // A folder's hash as the steps record it.
  const hash = async (s: ReturnType<typeof sandbox>, dir: string) => (await s.run(['tree-hash', dir])).stdout.trim();
  const configured = () => {
    const s = sandbox();
    for (const file of ['control.yaml', 'staging.yaml', 'prod.yaml']) s.param(`/multiscale/pipeline/config/${file}`, readFileSync(join(s.config, file), 'utf8'));
    for (const env of ['staging', 'prod']) s.param(`/multiscale/pipeline/config/${env}.release-key.pub`, 'cHVibGlj');
    return s;
  };

  it('stops a run a main commit started while paused, before building anything', async () => {
    const s = configured();
    s.param('/multiscale/pipeline/paused', 'true');
    const r = await s.run(['build'], { RUN: 'auto', EXECUTION_ID: 'exec-9' });
    assert.notEqual(r.status, 0);
    assert.match(s.log(), /codepipeline stop-pipeline-execution --pipeline-name Multiscale --pipeline-execution-id exec-9 --abandon/);
    assert.doesNotMatch(s.log(), /go |cdk synth/);
  });

  it('synthesizes both stacks from Lambdas built once, with none of the web app\'s packages, and records their hash', async () => {
    const s = configured();
    const r = await s.run(['synth'], { RUN: 'hand' });
    assert.equal(r.status, 0, r.stderr);
    for (const name of ['api', 'calendar', 'retention', 'canary', 'account']) assert.match(s.log(), new RegExp(`go build .* \\./cmd/${name}`));
    assert.match(s.log(), /npx cdk synth --quiet -c deploy=staging -o cdk.out\/staging Multiscale-staging/);
    assert.match(s.log(), /npx cdk synth --quiet -c deploy=prod -o cdk.out\/prod Multiscale-prod/);
    // Nothing of the web app: no frontend packages, no web build, no stack outputs.
    assert.doesNotMatch(s.log(), /npm ci|vite build|describe-stacks/);
    assert.equal(readFileSync(join(s.root, 'exported.env'), 'utf8'), `export CDK_OUT_SHA256=${await hash(s, join(s.root, 'infrastructure/cdk.out'))}\n`);
  });

  it('builds a run started by hand while paused, once, for both environments, with no release key', async () => {
    const s = configured();
    s.param('/multiscale/pipeline/paused', 'true');
    const r = await s.run(['build'], { RUN: 'hand', EXECUTION_ID: 'exec-9' });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(s.log(), /stop-pipeline-execution/);
    // The stacks are the Synth step's.
    assert.doesNotMatch(s.log(), /go build|cdk synth/);
    // Each environment's web build, from its stack's outputs and its key's public half.
    for (const env of ['staging', 'prod']) assert.match(s.log(), new RegExp(`npx vite build --outDir ${s.root}/web/${env} --emptyOutDir`));
    // And each one's Mac main process, which a Mac app from GitHub Actions must hold.
    for (const env of ['staging', 'prod']) assert.equal(readFileSync(join(s.root, `mac/${env}/dist-electron/main.cjs`), 'utf8'), env);
    // Not the script that signs them: the signing step takes it from the checkout, which the build can't rewrite.
    assert.ok(!existsSync(join(s.root, 'web/sign-release.mjs')));
    assert.doesNotMatch(s.log(), /signing\//);
    assert.equal(readFileSync(join(s.root, 'multiscale-config/prod.release-key.pub'), 'utf8'), 'cHVibGlj\n');
  });

  // The Synth step's output, as CodeBuild hands it to the deploy steps, and the hash it recorded.
  const assemblies = async (s: ReturnType<typeof sandbox>) => {
    const dir = join(s.root, 'assemblies');
    for (const env of ['staging', 'prod']) {
      mkdirSync(join(dir, `infrastructure/cdk.out/${env}`), { recursive: true });
      writeFileSync(join(dir, `infrastructure/cdk.out/${env}/Multiscale-${env}.template.json`), `{"env":"${env}"}`);
    }
    return { CODEBUILD_SRC_DIR_Assemblies: dir, CDK_OUT_SHA256: await hash(s, join(dir, 'infrastructure/cdk.out')) };
  };

  // Built once: what staging tests is what prod gets.
  it("deploys staging, and publishes prod's Lambda code, from the Synth step's cloud assembly, never a new synth", async () => {
    const s = configured();
    const env = await assemblies(s);
    const out = join(env.CODEBUILD_SRC_DIR_Assemblies, 'infrastructure/cdk.out');
    for (const [command, line] of [
      ['deploy-staging', `npx cdk deploy --app ${out}/staging Multiscale-staging --require-approval never`],
      ['prod-assets', `npx cdk publish-assets --unstable=publish-assets --app ${out}/prod Multiscale-prod`],
    ]) {
      const r = await s.run([command!], env);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(s.log().includes(`${line}\n`), s.log());
    }
    assert.doesNotMatch(s.log(), /cdk synth/);
  });

  it('deploys and publishes nothing without the Synth artifact', async () => {
    const s = configured();
    for (const command of ['deploy-staging', 'prod-assets']) {
      const r = await s.run([command]);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /the Assemblies artifact is missing/);
    }
    assert.doesNotMatch(s.log(), /npx cdk/);
  });

  it("deploys and publishes nothing when the assemblies aren't what the Synth step recorded", async () => {
    for (const change of ['template', 'record'] as const) {
      const s = configured();
      const env = await assemblies(s);
      if (change === 'template') writeFileSync(join(env.CODEBUILD_SRC_DIR_Assemblies, 'infrastructure/cdk.out/prod/Multiscale-prod.template.json'), '{"env":"other"}');
      for (const command of ['deploy-staging', 'prod-assets']) {
        const r = await s.run([command], change === 'record' ? { ...env, CDK_OUT_SHA256: '' } : env);
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, /The Synth step's assemblies has hash [0-9a-f]{64}, not .* the step that made it recorded, so nothing is deployed/);
      }
      assert.doesNotMatch(s.log(), /npx cdk/);
    }
  });

  // install's downloads: each URL comes back as $DOWNLOAD's text, and tar only logs, so nothing is unpacked on the
  // machine running the tests. sha256sum logs the line it's given and passes it, unless it compares, as GNU's -c does
  // (macOS's takes no --quiet): then a file whose hash isn't the line's fails.
  const downloads = (s: ReturnType<typeof sandbox>, compare = false) => {
    s.stub('curl', `echo "curl $*" >> "$LOG"; while [ $# -gt 0 ]; do [ "$1" = -o ] && printf '%s' "\${DOWNLOAD:-download}" > "$2"; shift; done`);
    s.stub('tar', `echo "tar $*" >> "$LOG"`);
    const check = `exec node -e 'const [sum, file] = process.argv[1].split("  "); if (require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(file)).digest("hex") !== sum) { console.log(file + ": FAILED"); process.exit(1); }' "$line"`;
    s.stub('sha256sum', `line="$(cat)"; echo "sha256sum $* $line" >> "$LOG"${compare ? `\n${check}` : ''}`);
  };
  // The toolchain line of a go.mod in this repo.
  const toolchain = (module: string) => readFileSync(join(import.meta.dirname, `../../${module}/go.mod`), 'utf8').match(/^toolchain go(\S+)$/m)?.[1];

  it('tries the package downloads again when they fail, logging each retry so they can be counted', async () => {
    const s = configured();
    downloads(s);
    // The registry fails the infrastructure's install once.
    s.stub('npm', `echo "npm $*" >> "$LOG"; case "$*" in ci*) [ "$(grep -c '^npm ci' "$LOG")" -gt 1 ] || exit 1;; esac`);
    const r = await s.run(['install']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(s.log().match(/^npm ci /gm)?.length, 2);
    assert.match(r.stderr, /^Retrying: the infrastructure's packages failed \(exit 1, attempt 1 of 3\)/m);
  });

  it('fetches the Go modules, trying again when that fails, before building with them or running the suites', async () => {
    for (const [step, then] of [['synth', 'go run'], ['test-prod', 'test-deployed']] as const) {
      const s = configured();
      s.stub('go', `echo "go $*" >> "$LOG"; case "$*" in "mod download") [ "$(grep -c '^go mod download' "$LOG")" -gt 1 ] || exit 1;; esac`);
      const r = await s.run([step], { RUN: 'hand' });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stderr, /^Retrying: the Go modules in config failed/m, step);
      const log = s.log();
      assert.ok(log.indexOf('go mod download') < log.indexOf(then), log);
    }
  });

  it("installs the infrastructure's packages without running their install scripts, as the deploy steps do", async () => {
    const s = configured();
    downloads(s);
    const r = await s.run(['install']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /^npm ci --ignore-scripts /m);
    // Node as CI has it.
    assert.match(s.log(), /^curl .* https:\/\/nodejs\.org\/dist\/v26\./m);
  });

  it("installs a pinned Node release over the image's own, unpacked only after its hash checks out", async () => {
    const s = configured();
    downloads(s);
    const r = await s.run(['install']);
    assert.equal(r.status, 0, r.stderr);
    const log = s.log();
    assert.match(log, /^curl -fsSL -o \S+ https:\/\/nodejs\.org\/dist\/v26\.\d+\.\d+\/node-v26\.\d+\.\d+-linux-(x64|arm64)\.tar\.gz$/m);
    const file = log.match(/^curl -fsSL -o (\S+\/node\.tar\.gz) /m)?.[1];
    assert.ok(file, log);
    const check = log.indexOf(`sha256sum -c --quiet `);
    assert.match(log, new RegExp(`^sha256sum -c --quiet [0-9a-f]{64}  ${file}$`, 'm'));
    assert.ok(check >= 0 && check < log.indexOf(`tar -xzf ${file} -C /usr/local --strip-components=1 `), log);
    // No version manager: n fetched Node unchecked.
    assert.doesNotMatch(log, /^n |npm install --global/m);
  });

  it('refuses a download whose hash differs from the one recorded, before unpacking or running it', async () => {
    const go = toolchain('backend');
    assert.ok(go);
    assert.equal(toolchain('config'), go);
    // Go and the AWS CLI where the image lacks them, and Node always. A stand-in that fails is a tool the image lacks.
    const cases = [
      { missing: ['go'], url: `https://go.dev/dl/go${go}.linux-` },
      { missing: ['aws'], url: 'https://awscli.amazonaws.com/awscli-exe-linux-' },
      { missing: [], url: 'https://nodejs.org/dist/v26.' },
    ];
    for (const { missing, url } of cases) {
      const s = configured();
      downloads(s, true);
      for (const name of missing) s.stub(name, 'exit 127');
      const r = await s.run(['install'], { DOWNLOAD: 'not the release' });
      assert.notEqual(r.status, 0, url);
      const log = s.log();
      assert.ok(log.includes(`curl -fsSL -o `) && log.includes(url), log);
      // The AWS CLI's zip is the version recorded, not whichever is latest.
      if (missing[0] === 'aws') assert.match(log, /awscli-exe-linux-(x86_64|aarch64)-2\.\d+\.\d+\.zip$/m);
      assert.match(r.stderr, /FAILED/, url);
      assert.doesNotMatch(log, /^tar |^npm ci/m, url);
    }
  });

  it("synthesizes prod with all traffic at once when the run skips the canary, and staging keeps its own", async () => {
    const s = configured();
    assert.equal((await s.run(['synth'], { RUN: 'hand', CANARY: 'skip' })).status, 0);
    assert.match(s.log(), /cdk synth --quiet -c deploy=prod -c canary=skip -o cdk.out\/prod/);
    assert.match(s.log(), /cdk synth --quiet -c deploy=staging -o cdk.out\/staging/);
  });

  // The Build output with an environment's web build, and the signing step's output, as CodeBuild hands them to a step.
  const VERSION = '0.1.0-abc';
  const release = JSON.stringify({ manifest: JSON.stringify({ version: VERSION, build: 1, shell, files: [{ path: 'index.html', sha256: 'a1' }] }), signature: 'x' });
  const artifacts = (s: ReturnType<typeof sandbox>, built: object = shell, env = 'staging') => {
    const builtDir = join(s.root, 'built');
    mkdirSync(join(builtDir, `web/${env}/assets`), { recursive: true });
    writeFileSync(join(builtDir, `web/${env}/version.json`), JSON.stringify({ version: VERSION, build: 1, shell: built }));
    writeFileSync(join(builtDir, `web/${env}/index.html`), '<html>new</html>');
    writeFileSync(join(builtDir, `web/${env}/assets/app-1234.js`), 'app');
    const signed = join(s.root, 'signed');
    mkdirSync(join(signed, 'files'), { recursive: true });
    writeFileSync(join(signed, 'release.json'), release);
    writeFileSync(join(signed, 'files/a1'), '<html>new</html>');
    return { CODEBUILD_SRC_DIR_Built: builtDir, [`CODEBUILD_SRC_DIR_Signed${env === 'staging' ? 'Staging' : 'Prod'}`]: signed };
  };
  const FEEDS = { desktop: 's3://bucket/release/desktop/release.json', iphone: 's3://bucket/release/iphone/release.json' };
  // The feed bundles from before the apps' own feeds read, which the releases point at no native code.
  const ROOT_FEED = 's3://bucket/release/release.json';
  // Each app's feed serving a build for this native code.
  const live = (s: ReturnType<typeof sandbox>, sh: object = shell) => {
    for (const feed of Object.values(FEEDS)) s.put(feed, feedWith(sh));
  };
  const history = (s: ReturnType<typeof sandbox>) => JSON.parse(s.get('s3://bucket/state/history.json') ?? '{}') as Record<string, { version: string; build: number; at: string }[]>;

  it("uploads staging's version where no host serves it, switches the web app and every feed to it, tells old bundles they need a new app, then tests it", async () => {
    const s = configured();
    live(s);
    s.put(ROOT_FEED, feedWith(shell));
    const r = await s.release('staging', { ...artifacts(s), COMMIT: 'abc123' });
    assert.equal(r.status, 0, r.stderr);
    // Each step whose suites sign in as staging's test users holds their lease before anything else: the Test step's and
    // the Check step's, and not publishing's.
    assert.match(s.log(), /^staging-lease test-staging of abc123\n/);
    assert.match(s.log(), /staging-lease check-staging of abc123\n(.*\n)*test-deployed ENV=staging EXPECT_VERSION=0\.1\.0-abc /);
    assert.equal(s.log().match(/^staging-lease /gm)?.length, 2);
    // The version, kept: its page, and its feed as signed.
    assert.equal(s.get(`s3://bucket/versions/${VERSION}/web/index.html`), '<html>new</html>');
    assert.equal(s.get(`s3://bucket/versions/${VERSION}/web/assets/app-1234.js`), null);
    assert.equal(s.get(`s3://bucket/versions/${VERSION}/release.json`), release);
    // The files both name by their contents, in the stores the hosts serve, cached for good.
    assert.equal(s.get('s3://bucket/web/assets/app-1234.js'), 'app');
    assert.equal(s.get('s3://bucket/release/files/a1'), '<html>new</html>');
    assert.match(s.log(), /aws AWS_PROFILE=ms-staging s3 sync \S+\/built\/web\/staging\/assets s3:\/\/bucket\/web\/assets --size-only --cache-control public, max-age=31536000, immutable\n/);
    assert.match(s.log(), /aws AWS_PROFILE=ms-staging s3 sync \S+\/signed\/files s3:\/\/bucket\/release\/files --size-only --cache-control public, max-age=31536000, immutable --content-type application\/octet-stream/);
    // With the headers each switch copies: the page checked on every load, and each feed for a minute.
    assert.match(s.log(), /s3 sync \S+\/built\/web\/staging s3:\/\/bucket\/versions\/0\.1\.0-abc\/web --exclude assets\/\* --cache-control no-cache/);
    assert.match(s.log(), /s3 cp \S+\/signed\/release\.json s3:\/\/bucket\/versions\/0\.1\.0-abc\/release\.json --cache-control public, max-age=60 --content-type application\/json/);
    // Then every surface switched to it, web's version.json last.
    assert.equal(s.get('s3://bucket/web/index.html'), '<html>new</html>');
    assert.match(s.log(), /s3 cp s3:\/\/bucket\/versions\/0\.1\.0-abc\/web\/ s3:\/\/bucket\/web\/ --recursive --exclude version\.json\n.*s3 cp s3:\/\/bucket\/versions\/0\.1\.0-abc\/web\/version\.json s3:\/\/bucket\/web\/version\.json\n/);
    for (const feed of Object.values(FEEDS)) assert.equal(s.get(feed), release);
    assert.deepEqual(Object.fromEntries(Object.entries(history(s)).map(([surface, lines]) => [surface, lines.map((l) => [l.version, l.build])])), {
      web: [[VERSION, 1]], desktop: [[VERSION, 1]], iphone: [[VERSION, 1]],
    });
    assert.match(history(s).web![0]!.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    // Then the feed bundles from before the apps' own feeds read, at the root, after the feeds. It names no native code,
    // so each of those bundles says it needs a new app, rather than that it couldn't check, and installs nothing.
    assert.deepEqual(JSON.parse((JSON.parse(s.get(ROOT_FEED)!) as { manifest: string }).manifest), { version: VERSION, build: 1, shell: {}, files: [] });
    assert.match(s.log(), /s3:\/\/bucket\/release\/iphone\/release\.json\n(.*\n)*aws AWS_PROFILE=ms-staging s3 cp - s3:\/\/bucket\/release\/release\.json --cache-control public, max-age=60 --content-type application\/json\n/);
    assert.match(s.log(), /test-deployed ENV=staging EXPECT_VERSION=0\.1\.0-abc EXPECT_FEEDS=desktop iphone SKIP_IOS=1 SKIP_HISTORY=1 SKIP_RETENTION=1/);
    // Each profile signs in as its account's release role.
    assert.match(readFileSync(join(s.root, '.aws/config'), 'utf8'), /\[profile ms-staging\]\nrole_arn = arn:aws:iam::210987654321:role\/multiscale-release\ncredential_source = EcsContainer/);
  });

  // Prod's Test step runs this commit's suites against the web app prod still serves, and publishes only once they pass.
  // Staging runs this commit's web app suite the same way first, so a step only the new suite takes, such as clearing the
  // checks earlier runs left, meets the web app before it on staging before prod.
  it("runs this commit's web app suite against the web app staging still serves, as prod's Test step does, before it uploads or switches anything", async () => {
    const s = configured();
    kept(s);
    const r = await s.release('staging', artifacts(s));
    assert.equal(r.status, 0, r.stderr);
    const log = s.log();
    const first = log.indexOf('test-deployed ENV=staging EXPECT_VERSION= EXPECT_FEEDS= SKIP_IOS= SKIP_HISTORY= SKIP_RETENTION= DEPLOYED_BEFORE_PUBLISH=1 WEB_ONLY=1\n');
    assert.notEqual(first, -1, log);
    assert.ok(first < log.indexOf(`versions/${VERSION}`), 'before the upload');
    // Then the suites as now, against what it published.
    assert.ok(log.indexOf(`s3 cp s3://bucket/versions/${VERSION}/web/version.json s3://bucket/web/version.json`) < log.indexOf(`test-deployed ENV=staging EXPECT_VERSION=${VERSION} `));
    assert.match(log, /test-deployed ENV=staging EXPECT_VERSION=0\.1\.0-abc .*DEPLOYED_BEFORE_PUBLISH= WEB_ONLY=\n/);
  });

  it('publishes nothing on staging when that suite fails, which keeps serving the release before', async () => {
    const s = configured();
    kept(s);
    const r = await s.release('staging', { ...artifacts(s), DEPLOYED_FAILS: '1' });
    assert.notEqual(r.status, 0);
    assert.equal(s.get(`s3://bucket/versions/${VERSION}/web/index.html`), null);
    for (const key of ['web/version.json', 'release/desktop/release.json', 'release/iphone/release.json']) assert.equal(served(s, key), '0.1.0-ccc', key);
    assert.doesNotMatch(s.log(), /EXPECT_VERSION=0\.1\.0-abc/);
  });

  // Else a release left live after failing its suites would fail the next run's first suite, the fix's too.
  it('switches every surface a staging release switched back to what it served before when its suites then fail, and fails the run', async () => {
    const s = configured();
    kept(s);
    const r = await s.release('staging', { ...artifacts(s), PUBLISHED_FAILS: '1' });
    assert.notEqual(r.status, 0);
    for (const key of ['web/version.json', 'release/desktop/release.json', 'release/iphone/release.json']) assert.equal(served(s, key), '0.1.0-ccc', key);
    assert.equal(s.get('s3://bucket/web/index.html'), '<html>0.1.0-ccc</html>');
    for (const surface of ['web', 'desktop', 'iphone']) assert.match(r.stdout, new RegExp(`Switched staging's ${surface} back from 0\\.1\\.0-abc to 0\\.1\\.0-ccc`));
    assert.match(r.stderr, /staging's suites failed after this release published, so each surface it switched went back to what it served before/);
  });

  it("tells the prod Test step's suites the web app is still the one before this release", async () => {
    const s = configured();
    const r = await s.run(['test-prod'], {});
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /test-deployed ENV=prod .*DEPLOYED_BEFORE_PUBLISH=1/);
    // Prod's suites sign in as prod's own test user, so they take no lease on staging's.
    assert.doesNotMatch(s.log(), /staging-lease/);
  });

  // pipeline-stack.ts runs the steps that drive browsers in Playwright's image, which sets PLAYWRIGHT_BROWSERS_PATH to
  // where it holds them, with their system libraries and a virtual display.
  it("installs no browsers and nothing from apt in Playwright's image", async () => {
    const image = { PLAYWRIGHT_BROWSERS_PATH: '/ms-playwright' };
    for (const step of ['test-staging', 'check-staging', 'test-prod', 'check-prod', 'nightly']) {
      const s = configured();
      live(s);
      const r = await s.run([step], { ...artifacts(s, shell, step.endsWith('prod') ? 'prod' : 'staging'), COMMIT: 'abc123', VERSION, SURFACES: 'web', ...image });
      assert.equal(r.status, 0, `${step}: ${r.stderr}`);
      assert.match(s.log(), /test-deployed ENV=/, step);
      assert.doesNotMatch(s.log(), /playwright install|apt-get/, step);
    }
  });

  it('tries the browser install again while a package mirror syncs, up to three times', async () => {
    for (const [fails, passes] of [[2, true], [3, false]] as const) {
      const s = configured();
      // Each browser install fails, as apt does mid-sync, until it has failed this many times.
      s.stub('npx', `echo "npx $*" >> "$LOG"; case "$*" in *"playwright install"*) [ "$(grep -c 'npx playwright install' "$LOG")" -gt ${fails} ] || exit 100;; esac`);
      const r = await s.run(['test-prod'], {});
      assert.equal(r.status === 0, passes, r.stderr);
      assert.equal(s.log().match(/npx playwright install/g)?.length, 3);
    }
  });

  it('adds to a history longer than a command can be given', async () => {
    // Linux gives one argument 128KB, which staging's history outgrew in December 2026, and macOS gives all of them 1MB.
    const s = configured();
    live(s);
    const old = Array.from({ length: 20_000 }, (_, i) => ({ version: `0.1.0-${i}`, build: i, at: '2026-11-01T00:00:00Z' }));
    s.put('s3://bucket/state/history.json', JSON.stringify({ web: old }));
    const r = await s.release('staging', artifacts(s));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(history(s).web!.length, old.length + 1);
    assert.equal(history(s).web!.at(-1)!.version, VERSION);
  });

  it('adds each switch to the history after the ones before', async () => {
    const s = configured();
    live(s);
    s.put('s3://bucket/state/history.json', JSON.stringify({ web: [{ version: '0.1.0-old', build: 0, at: '2026-11-01T00:00:00Z' }] }));
    assert.equal((await s.release('staging', artifacts(s))).status, 0);
    assert.deepEqual(history(s).web!.map((l) => l.version), ['0.1.0-old', VERSION]);
  });

  // Read as empty, it was written back with this release alone, so a switch back after the suites failed found no version
  // before and left the release live.
  it("stops before switching anything when the history can't be read, and keeps the history as it was", async () => {
    const s = configured();
    kept(s);
    const before = s.get('s3://bucket/state/history.json');
    const r = await s.release('staging', { ...artifacts(s), S3_UNREADABLE: 's3://bucket/state/history.json' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Couldn't read state\/history\.json from bucket, so nothing switches: .*Service Unavailable/);
    assert.equal(s.get('s3://bucket/state/history.json'), before);
    for (const key of ['web/version.json', 'release/desktop/release.json', 'release/iphone/release.json']) assert.equal(served(s, key), '0.1.0-ccc', key);
  });

  for (const [why, feed] of [['needs newer native code than the feeds serve', feedWith({ electron: 'e2', ios: 'i2' })], ['finds no feed yet', '']] as const) {
    it(`leaves the feeds for the Mac's release when the build ${why}, and still switches the web app`, async () => {
      const s = configured();
      if (feed) for (const key of Object.values(FEEDS)) s.put(key, feed);
      const r = await s.release('staging', artifacts(s));
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /needs a newer Mac and iPhone app than staging's feeds serve(.*\n)*.*set up the Mac release/);
      assert.equal(s.get(FEEDS.desktop), feed || null);
      assert.equal(s.get(FEEDS.iphone), feed || null);
      assert.equal(s.get('s3://bucket/web/index.html'), '<html>new</html>');
      assert.deepEqual(Object.keys(history(s)), ['web']);
      assert.match(s.log(), /EXPECT_FEEDS= SKIP_IOS/);
    });
  }

  it('compares each feed with its own app only, so the desktop feed goes on while the iPhone feed waits for an iPhone app', async () => {
    const s = configured();
    live(s);
    const r = await s.release('staging', artifacts(s, { electron: 'e1', ios: 'i2' }));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /needs a newer iPhone app than staging's feeds serve, so those feeds stay as they are/);
    assert.equal(s.get(FEEDS.desktop), release);
    assert.equal(s.get(FEEDS.iphone), feedWith(shell));
    assert.match(s.log(), /EXPECT_FEEDS=desktop SKIP_IOS/);
  });

  it("reads only each app's own feed, never the root one older bundles read", async () => {
    const s = configured();
    live(s);
    // The root feed serves a Mac app for e2, but the desktop feed doesn't, so the build waits for one.
    s.put(ROOT_FEED, feedWith({ electron: 'e2', ios: 'i1' }));
    const r = await s.release('staging', artifacts(s, { electron: 'e2', ios: 'i1' }));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /needs a newer Mac app than staging's feeds serve/);
    assert.equal(s.get(FEEDS.desktop), feedWith(shell));
    assert.equal(s.get(FEEDS.iphone), release);
  });

  it('turns the release alarms off for both environments when the run asks, and only then', async () => {
    const s = configured();
    assert.equal((await s.run(['synth'], { RUN: 'hand', ALARMS: 'off' })).status, 0);
    assert.match(s.log(), /cdk synth --quiet -c deploy=staging -c alarms=off -o cdk.out\/staging/);
    assert.match(s.log(), /cdk synth --quiet -c deploy=prod -c alarms=off -o cdk.out\/prod/);
    const next = configured();
    assert.equal((await next.run(['synth'], { RUN: 'hand' })).status, 0);
    assert.doesNotMatch(next.log(), /alarms=off/);
  });

  it("records what a prod release skipped beside its commit, for the release tag's note", async () => {
    const s = configured();
    assert.equal((await s.release('prod', { ...artifacts(s, shell, 'prod'), COMMIT: 'abc123', CANARY: 'skip', ALARMS: 'off' })).status, 0);
    assert.match(s.log(), /put-parameter --name \/multiscale\/pipeline\/released --type String --overwrite --value abc123 Canary skipped\. Release alarms off\./);
    const plain = configured();
    assert.equal((await plain.release('prod', { ...artifacts(plain, shell, 'prod'), COMMIT: 'abc123' })).status, 0);
    assert.match(plain.log(), /--name \/multiscale\/pipeline\/released --type String --overwrite --value abc123\n/);
  });

  // Publishing runs no npm package and none of the infrastructure's code: the stack hands it each environment.
  it('publishes as the publish role with nothing installed, knowing each environment from the stack', async () => {
    const s = configured();
    live(s);
    const env = artifacts(s, shell, 'prod');
    const recorded = { WEB_SHA256: await s.hash(join(env.CODEBUILD_SRC_DIR_Built!, 'web/prod')), SIGNED_SHA256: await s.hash(env.CODEBUILD_SRC_DIR_SignedProd) };
    // No infrastructure code or packages to run, as in the publishing project.
    rmSync(join(s.root, 'infrastructure'), { recursive: true });
    const r = await s.run(['publish-prod'], { ...env, ...s.publishing, ...recorded });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(s.get('s3://bucket/web/index.html'), '<html>new</html>');
    // The version and every surface it switched, for the suites and the step that keeps or switches them back.
    assert.equal(readFileSync(join(s.root, 'exported.env'), 'utf8'), `export VERSION=${VERSION} SURFACES=web\\ desktop\\ iphone\n`);
    assert.match(readFileSync(join(s.root, '.aws/config'), 'utf8'), /\[profile ms-prod\]\nrole_arn = arn:aws:iam::210987654321:role\/multiscale-publish\n/);
    assert.match(s.log(), /aws AWS_PROFILE=ms-prod cloudformation describe-stacks --stack-name Multiscale-prod /);
    assert.match(s.log(), /aws AWS_PROFILE=ms-prod s3 sync \S+\/built\/web\/prod\/assets s3:\/\/bucket\/web\/assets /);
    // Then keeps it, recording the commit for make release-tag.
    const kept = await s.run(['confirm-prod'], { ...s.publishing, VERSION, SURFACES: 'web desktop iphone', PASSED: 'yes', COMMIT: 'abc123' });
    assert.equal(kept.status, 0, kept.stderr);
    assert.match(s.log(), /put-parameter --name \/multiscale\/pipeline\/released --type String --overwrite --value abc123\n/);
    assert.doesNotMatch(s.log(), /^(npm|npx|go) /m);
  });

  for (const [what, recorded] of [['web build', 'WEB_SHA256'], ['signed feed', 'SIGNED_SHA256'], ['checked Mac app', 'MAC_SHA256']] as const) {
    it(`publishes nothing when the ${what} isn't what the step that made it recorded`, async () => {
      const s = configured();
      live(s);
      kept(s);
      const env: Record<string, string> = { ...artifacts(s) };
      const mac = join(s.root, 'mac-apps');
      mkdirSync(mac);
      writeFileSync(join(mac, 'checked.txt'), 'staging: no new Mac app needed\n');
      env.CODEBUILD_SRC_DIR_MacApps = mac;
      const r = await s.release('staging', env, { [recorded]: 'f'.repeat(64) });
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, new RegExp(`has hash [0-9a-f]{64}, not ${'f'.repeat(64)} the step that made it recorded, so nothing is published`));
      assert.equal(s.get(`s3://bucket/versions/${VERSION}/web/index.html`), null);
      assert.equal(served(s, 'web/version.json'), '0.1.0-ccc');
      assert.doesNotMatch(s.log(), /check-staging|EXPECT_VERSION=0\.1\.0-abc/);
    });
  }

  it("records each web build's hash for publishing, and the MacApp step what it hands on", async () => {
    const s = configured();
    assert.equal((await s.run(['build'], { RUN: 'hand' })).status, 0);
    const exported = readFileSync(join(s.root, 'exported.env'), 'utf8');
    assert.equal(exported, `export STAGING_WEB_SHA256=${await s.hash(join(s.root, 'web/staging'))} PROD_WEB_SHA256=${await s.hash(join(s.root, 'web/prod'))}\n`);
    // The hash changes with any file's path or contents.
    writeFileSync(join(s.root, 'web/staging/index.html'), 'other');
    assert.notEqual(await s.hash(join(s.root, 'web/staging')), exported.match(/STAGING_WEB_SHA256=(\w+)/)![1]);
  });

  // The Build output for both environments, as the MacApp step reads it, and GitHub Actions' upload in the inbox, of this
  // commit or of the one given.
  const COMMIT = 'c0ffee'.padEnd(40, '0');
  const macStep = (s: ReturnType<typeof sandbox>, { built = { electron: 'e2', ios: 'i1' }, inbox = true, from = COMMIT } = {}) => {
    const builtDir = join(s.root, 'built');
    for (const env of ['staging', 'prod']) {
      mkdirSync(join(builtDir, `web/${env}`), { recursive: true });
      writeFileSync(join(builtDir, `web/${env}/version.json`), JSON.stringify({ version: '0.1.0-abc', build: 1, shell: built }));
    }
    if (inbox) {
      for (const env of ['staging', 'prod']) {
        s.put(`s3://inbox-bucket/inbox/${from}/${env}/manifest.json`, JSON.stringify({ version: `0.1.0-${from.slice(0, 7)}`, files: { 'Multiscale.dmg': { sha256: 'f'.repeat(64) } } }));
        s.put(`s3://inbox-bucket/inbox/${from}/${env}/Multiscale.dmg`, 'disk image');
        s.put(`s3://inbox-bucket/inbox/${from}/${env}/Multiscale.zip`, 'zip of app');
        s.put(`s3://inbox-bucket/inbox/${from}/${env}/Multiscale.zip.blockmap`, 'blockmap');
      }
    }
    return { CODEBUILD_SRC_DIR_Built: builtDir, COMMIT, MAC_INBOX_BUCKET: 'inbox-bucket', MAC_TEAM_ID: 'ABCDE12345', MAC_WAIT_SECONDS: '600', SEVENZIP: '/bin/true' };
  };

  it("checks no Mac app when every feed can take this build's and the downloads host serves one the pipeline checked", async () => {
    const s = configured();
    live(s);
    s.put('s3://bucket/mac/manifest.json', '{}');
    const r = await s.run(['mac'], macStep(s, { built: shell, inbox: false }));
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /aws AWS_PROFILE=ms-staging s3api head-object --bucket bucket --key mac\/manifest\.json/);
    assert.doesNotMatch(s.log(), /--bucket inbox-bucket|mac-inbox (pick|verify|record)/);
    assert.equal(readFileSync(join(s.root, 'mac-checked/checked.txt'), 'utf8'), 'staging: no new Mac app needed\nprod: no new Mac app needed\n');
  });

  it('compares with the desktop feed, which a Mac app already out serves', async () => {
    const s = configured();
    s.put(FEEDS.desktop, feedWith({ electron: 'e2', ios: 'i1' }));
    s.put('s3://bucket/mac/manifest.json', '{}');
    const r = await s.run(['mac'], macStep(s, { inbox: false }));
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(s.log(), /--bucket inbox-bucket|mac-inbox (pick|verify|record)/);
  });

  it("waits for GitHub Actions' Mac app of this commit, checks it against the Build output, and hands on what passed", async () => {
    const s = configured();
    live(s);
    const r = await s.run(['mac'], macStep(s));
    assert.equal(r.status, 0, r.stderr);
    for (const env of ['staging', 'prod']) {
      // As the pipeline's own role, which may only read the inbox.
      assert.match(s.log(), /aws AWS_PROFILE= s3api list-objects-v2 --bucket inbox-bucket --prefix inbox\/ /);
      assert.match(s.log(), new RegExp(`mac-inbox pick ${env} ${COMMIT} \\S+ `));
      assert.match(s.log(), new RegExp(`mac-inbox verify ${env} ${COMMIT} \\S+ ${s.root}/built/web/${env} ${s.root}/built/mac/${env}/dist-electron ${s.root}/frontend ENV=undefined SEVENZIP=/bin/true MAC_TEAM_ID=ABCDE12345`));
      // The disk image, the zip and its blockmap, then the record of the app, which signing names in the manifest.
      assert.equal(readFileSync(join(s.root, `mac-checked/${env}/Multiscale.dmg`), 'utf8'), 'disk image');
      assert.equal(readFileSync(join(s.root, `mac-checked/${env}/Multiscale.zip`), 'utf8'), 'zip of app');
      assert.equal(readFileSync(join(s.root, `mac-checked/${env}/Multiscale.zip.blockmap`), 'utf8'), 'blockmap');
      assert.match(s.log(), new RegExp(`mac-inbox record ${env} \\S+ ${s.root}/mac-checked `));
      assert.deepEqual(JSON.parse(readFileSync(join(s.root, `mac-checked/app-record/${env}.json`), 'utf8')), APP_RECORD);
    }
    assert.doesNotMatch(s.log(), /worktree add/);
  });

  // A commit before this one, which the MacApp step checks out and builds again to check its Mac app against: its
  // checkout, whose web build names the native code given.
  const OLDER = 'beef'.padEnd(40, '0');
  const olderCheckout = (s: ReturnType<typeof sandbox>, builtShell: object, older = OLDER) => {
    const frontend = join(s.params, 'checkouts', older, 'frontend');
    mkdirSync(join(frontend, 'scripts'), { recursive: true });
    writeFileSync(join(frontend, 'version.json'), JSON.stringify({ version: '0.1.0-beef', build: 0, shell: builtShell }));
    writeFileSync(join(frontend, 'scripts/electron-compile.mjs'), readFileSync(join(s.root, 'frontend/scripts/electron-compile.mjs')));
  };

  it('takes the build of a commit before this one with the same Mac native code, checked against its own build again', async () => {
    const s = configured();
    live(s);
    olderCheckout(s, { electron: 'e2', ios: 'i0' });
    const r = await s.run(['mac'], { ...macStep(s, { from: OLDER }), SAME_NATIVE: OLDER });
    assert.equal(r.status, 0, r.stderr);
    // Checked out and its packages installed once, for both environments, then each one's web app and main process.
    assert.equal(s.log().match(/worktree add/g)?.length, 1);
    const made = new RegExp(`git -C ${s.root} worktree add --quiet --detach (\\S+)/checkout ${OLDER}`).exec(s.log())![1]!;
    assert.match(s.log(), new RegExp(`npm ci --ignore-scripts`));
    for (const env of ['staging', 'prod']) {
      // Stamped with as much of the commit as GitHub Actions' build of it was, which git chose by the clone's size then.
      assert.match(s.log(), new RegExp(`npx vite build --outDir ${made}/web/${env} --emptyOutDir \\(git -c core\\.abbrev=7\\)`));
      assert.match(s.log(), new RegExp(`electron-compile  ENV=${env}`));
      assert.match(s.log(), new RegExp(`mac-inbox verify ${env} ${OLDER} \\S+ ${made}/web/${env} ${made}/mac/${env}/dist-electron ${made}/checkout/frontend `));
      assert.equal(readFileSync(join(s.root, `mac-checked/${env}/Multiscale.dmg`), 'utf8'), 'disk image');
      assert.deepEqual(JSON.parse(readFileSync(join(s.root, `mac-checked/app-record/${env}.json`), 'utf8')), APP_RECORD);
    }
    // Prod first takes the build of the commit staging's app came from, the build in staging's record.
    assert.match(s.log(), new RegExp(`mac-inbox pick staging ${COMMIT} \\S+  ENV`));
    assert.match(s.log(), new RegExp(`mac-inbox pick prod ${COMMIT} \\S+ ${APP_RECORD.build} ENV`));
    assert.match(r.stdout, new RegExp(`${OLDER}, a commit before this one, has this build's Mac native code, so staging takes its Mac app`));
    assert.match(readFileSync(join(s.root, 'mac-checked/checked.txt'), 'utf8'), new RegExp(`^staging: checked f+, of ${OLDER}\nprod: checked f+, of ${OLDER}\n$`));
  });

  it("waits for this commit's own build when the builds before it have other Mac native code", async () => {
    const s = configured();
    live(s);
    olderCheckout(s, { electron: 'e2', ios: 'i1' });
    const r = await s.run(['mac'], { ...macStep(s, { from: OLDER }), MAC_WAIT_SECONDS: '0' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`No Mac app for staging at ${COMMIT}, or at a commit before it with the same Mac native code, reached the inbox in time`));
    assert.doesNotMatch(s.log(), /worktree add|mac-inbox (verify|record)/);
  });

  it("takes no build whose commit the pipeline's own build finds with other Mac native code, and waits on", async () => {
    const s = configured();
    live(s);
    olderCheckout(s, { electron: 'e9', ios: 'i1' });
    const r = await s.run(['mac'], { ...macStep(s, { from: OLDER }), SAME_NATIVE: OLDER, MAC_WAIT_SECONDS: '0' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, new RegExp(`The pipeline's build of ${OLDER} has other Mac native code than this build's, so staging doesn't take its Mac app`));
    assert.match(r.stdout, /reached the inbox in time/);
    assert.doesNotMatch(s.log(), /mac-inbox (verify|record)/);
    assert.throws(() => readFileSync(join(s.root, 'mac-checked/staging/Multiscale.dmg')));
  });

  it('leaves a build before this one that fails its checks, and takes the next one that passes', async () => {
    const s = configured();
    live(s);
    const NEXT = 'babe'.padEnd(40, '0');
    olderCheckout(s, { electron: 'e2', ios: 'i0' });
    olderCheckout(s, { electron: 'e2', ios: 'i0' }, NEXT);
    macStep(s, { from: NEXT });
    const r = await s.run(['mac'], { ...macStep(s, { from: OLDER }), SAME_NATIVE: `${OLDER} ${NEXT}`, VERIFY_FAILS: OLDER });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, new RegExp(`${OLDER}'s Mac app failed its checks, so staging doesn't take it and waits on`));
    assert.match(s.log(), new RegExp(`mac-inbox pick staging ${COMMIT} \\S+  ${OLDER} ENV`));
    assert.match(r.stdout, new RegExp(`${NEXT}, a commit before this one, has this build's Mac native code, so staging takes its Mac app`));
    assert.match(readFileSync(join(s.root, 'mac-checked/checked.txt'), 'utf8'), new RegExp(`^staging: checked f+, of ${NEXT}\nprod: checked f+, of ${NEXT}\n$`));
  });

  it('hands on nothing when the only build before this one fails its checks, once the wait is over', async () => {
    const s = configured();
    live(s);
    olderCheckout(s, { electron: 'e2', ios: 'i0' });
    const r = await s.run(['mac'], { ...macStep(s, { from: OLDER }), SAME_NATIVE: OLDER, VERIFY_FAILS: OLDER, MAC_WAIT_SECONDS: '0' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, new RegExp(`${OLDER}'s Mac app failed its checks, so staging doesn't take it and waits on`));
    assert.match(r.stdout, /reached the inbox in time/);
    assert.throws(() => readFileSync(join(s.root, 'mac-checked/staging/Multiscale.dmg')));
    assert.throws(() => readFileSync(join(s.root, 'mac-checked/app-record/staging.json')));
  });

  it("hands on the live app's record when no new app is needed, so a release still names the app that runs it", async () => {
    const s = configured();
    live(s);
    s.put('s3://bucket/mac/manifest.json', JSON.stringify({ record: { ...APP_RECORD, shell: 'e1' } }));
    const r = await s.run(['mac'], macStep(s, { built: shell, inbox: false }));
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /aws AWS_PROFILE=ms-staging s3 cp s3:\/\/bucket\/mac\/manifest\.json /);
    for (const env of ['staging', 'prod']) assert.deepEqual(JSON.parse(readFileSync(join(s.root, `mac-checked/app-record/${env}.json`), 'utf8')), { ...APP_RECORD, shell: 'e1' });
  });

  it("checks this commit's Mac app when the downloads host serves none the pipeline checked, though the feed can take the build", async () => {
    const s = configured();
    live(s);
    const r = await s.run(['mac'], macStep(s, { built: shell }));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /staging's downloads host serves no Mac app the pipeline checked/);
    for (const env of ['staging', 'prod']) {
      assert.match(s.log(), new RegExp(`mac-inbox verify ${env} ${COMMIT} `));
      assert.equal(readFileSync(join(s.root, `mac-checked/${env}/Multiscale.dmg`), 'utf8'), 'disk image');
    }
  });

  // GitHub's Macs can queue a Mac build for hours, longer than a CodeBuild build may run, so the run goes on without one,
  // as it does without a TestFlight build, and the releases keep the desktop feed as it is.
  it('hands on no Mac app when none arrives in time, and goes on, saying how to get one sooner', async () => {
    const s = configured();
    live(s);
    const r = await s.run(['mac'], { ...macStep(s, { inbox: false }), MAC_WAIT_SECONDS: '0' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`No Mac app for staging at ${COMMIT}, or at a commit before it with the same Mac native code, reached the inbox in time, so staging's desktop feed stays as it is`));
    assert.match(r.stdout, new RegExp(`gh workflow run mac-release\\.yml -f commit=${COMMIT}(.*\n)*.*make promote COMMIT=${COMMIT}`));
    assert.doesNotMatch(s.log(), /mac-inbox (verify|record)/);
    // Something for the step's artifact, which CodeBuild refuses to upload empty, and no app record for signing.
    assert.equal(readFileSync(join(s.root, 'mac-checked/checked.txt'), 'utf8'), 'staging: no Mac app in time\nprod: no Mac app in time\n');
    assert.throws(() => readFileSync(join(s.root, 'mac-checked/app-record/staging.json')));
  });

  it("stops waiting before CodeBuild's own limit, however long the wait", async () => {
    const s = configured();
    live(s);
    const r = await s.run(['mac'], { ...macStep(s, { inbox: false }), MAC_WAIT_SECONDS: '7200', CODEBUILD_LIMIT_SECONDS: '0' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Waiting up to 0 minutes/);
  });

  // GitHub Actions uploads both environments' apps from one run, and a wait for each in turn would outlast CodeBuild's limit.
  it("waits once for both environments' Mac apps, so prod doesn't wait again after staging's wait ran out", async () => {
    const s = configured();
    live(s);
    // A clock of the test's own that only a sleep moves on, so the wait doesn't hang on how long a poll takes on a busy machine.
    const clock = join(s.root, 'clock');
    writeFileSync(clock, '0\n');
    s.stub('date', `[ "$1" = +%s ] && exec cat '${clock}'; exec /bin/date "$@"`);
    s.stub('sleep', `echo "sleep $*" >> "$LOG"; echo $(($(cat '${clock}') + $1)) > '${clock}'`);
    const r = await s.run(['mac'], { ...macStep(s, { inbox: false }), MAC_WAIT_SECONDS: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(s.log().match(/^sleep /gm)?.length, 1);
    assert.match(r.stdout, /No Mac app for prod at /);
  });

  it('stops the run, handing on nothing, when a Mac app fails its checks', async () => {
    const s = configured();
    live(s);
    const r = await s.run(['mac'], { ...macStep(s), VERIFY_FAILS: '1' });
    assert.notEqual(r.status, 0);
    assert.throws(() => readFileSync(join(s.root, 'mac-checked/staging/Multiscale.dmg')));
  });

  // A release step's artifacts, with the MacApp step's output beside them.
  const withMac = (s: ReturnType<typeof sandbox>, built: object, dmg: boolean) => {
    const mac = join(s.root, 'mac-apps');
    mkdirSync(join(mac, 'staging'), { recursive: true });
    if (dmg) {
      writeFileSync(join(mac, 'staging/Multiscale.dmg'), 'disk image');
      writeFileSync(join(mac, 'staging/manifest.json'), '{}');
    }
    return { ...artifacts(s, built), CODEBUILD_SRC_DIR_MacApps: mac };
  };

  it('publishes the checked Mac app to the downloads host, then the feeds that need it', async () => {
    const s = configured();
    live(s);
    const r = await s.release('staging', withMac(s, { electron: 'e2', ios: 'i1' }, true));
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /aws AWS_PROFILE=ms-staging s3 cp \S+\/mac-apps\/staging\/Multiscale\.dmg s3:\/\/bucket\/downloads\/Multiscale\.dmg --cache-control public, max-age=300 --content-type application\/x-apple-diskimage\n(.*\n)*.*s3:\/\/bucket\/release\/desktop\/release\.json/);
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), 'disk image');
    for (const feed of Object.values(FEEDS)) assert.equal(s.get(feed), release);
    // And then the record that the downloads host serves a checked app, so later runs need none until a feed does.
    assert.equal(s.get('s3://bucket/mac/manifest.json'), '{}');
  });

  // The MacApp step's output with the app's zip and record beside the disk image.
  const withApp = (s: ReturnType<typeof sandbox>, built: object) => {
    const env = withMac(s, built, true);
    const mac = env.CODEBUILD_SRC_DIR_MacApps;
    writeFileSync(join(mac, 'staging/Multiscale.zip'), 'zip of app');
    writeFileSync(join(mac, 'staging/Multiscale.zip.blockmap'), 'blockmap');
    mkdirSync(join(mac, 'app-record'), { recursive: true });
    writeFileSync(join(mac, 'app-record/staging.json'), JSON.stringify(APP_RECORD));
    writeFileSync(join(mac, 'staging/manifest.json'), JSON.stringify({ record: APP_RECORD }));
    return env;
  };
  // A signed feed whose manifest names an app.
  const naming = (version: string, build: number, sh: object, app?: object) => JSON.stringify({ manifest: JSON.stringify({ version, build, shell: sh, files: [], ...(app ? { app } : {}) }), signature: 'x' });
  const FOLDER = 's3://bucket/downloads/mac/0.1.5/';

  it("publishes the app's own folder, then the disk image, then the record, then the feeds, each file once", async () => {
    const s = configured();
    live(s);
    const a = withApp(s, { electron: 'e2', ios: 'i1' });
    writeFileSync(join((a as Record<string, string>).CODEBUILD_SRC_DIR_SignedStaging!, 'release.json'), naming(VERSION, 1, { electron: 'e2', ios: 'i1' }, APP_RECORD));
    const r = await s.release('staging', a);
    assert.equal(r.status, 0, r.stderr);
    for (const [name, data] of [['Multiscale.zip', 'zip of app'], ['Multiscale.zip.blockmap', 'blockmap'], ['Multiscale.dmg', 'disk image']]) assert.equal(s.get(FOLDER + name), data);
    // electron-updater's yml, from the checked zip's record, not from GitHub.
    assert.equal(s.get(`${FOLDER}latest-mac.yml`)!.replace(/releaseDate: '[^']+'/, "releaseDate: 'x'"), `version: 0.1.5\nfiles:\n  - url: Multiscale.zip\n    sha512: ${APP_RECORD.sha512}\n    size: 9\npath: Multiscale.zip\nsha512: ${APP_RECORD.sha512}\nreleaseDate: 'x'\n`);
    const log = s.log();
    const at = (pattern: RegExp) => {
      const i = log.search(pattern);
      assert.ok(i >= 0, String(pattern));
      return i;
    };
    const order = [
      /s3 cp \S+\/mac-apps\/staging\/Multiscale\.zip s3:\/\/bucket\/downloads\/mac\/0\.1\.5\/Multiscale\.zip --cache-control public, max-age=31536000, immutable/,
      /s3 cp \S+\/mac-apps\/staging\/Multiscale\.zip\.blockmap s3:\/\/bucket\/downloads\/mac\/0\.1\.5\/Multiscale\.zip\.blockmap --cache-control public, max-age=31536000, immutable/,
      /s3 cp \S+\/mac-apps\/staging\/Multiscale\.dmg s3:\/\/bucket\/downloads\/mac\/0\.1\.5\/Multiscale\.dmg --cache-control public, max-age=31536000, immutable/,
      /s3 cp - s3:\/\/bucket\/downloads\/mac\/0\.1\.5\/latest-mac\.yml --cache-control public, max-age=31536000, immutable --content-type text\/yaml/,
      /s3 cp \S+ s3:\/\/bucket\/downloads\/Multiscale\.dmg --cache-control public, max-age=300/,
      /s3 cp \S+ s3:\/\/bucket\/mac\/manifest\.json/,
      /s3 cp s3:\/\/bucket\/versions\/0\.1\.0-abc\/release\.json s3:\/\/bucket\/release\/desktop\/release\.json/,
    ].map(at);
    assert.deepEqual(order, [...order].sort((x, y) => x - y));
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), 'disk image');
    assert.deepEqual(JSON.parse(s.get('s3://bucket/mac/manifest.json')!), { record: APP_RECORD });
  });

  // Prod's app, for the update check: the MacApp step's output for prod, with its record.
  const withProdApp = (s: ReturnType<typeof sandbox>, built: object) => {
    const mac = join(s.root, 'mac-apps');
    mkdirSync(join(mac, 'prod'), { recursive: true });
    mkdirSync(join(mac, 'app-record'), { recursive: true });
    for (const [name, data] of [['Multiscale.dmg', 'disk image'], ['Multiscale.zip', 'zip of app'], ['Multiscale.zip.blockmap', 'blockmap'], ['manifest.json', JSON.stringify({ record: APP_RECORD })]]) writeFileSync(join(mac, `prod/${name}`), data!);
    writeFileSync(join(mac, 'app-record/prod.json'), JSON.stringify(APP_RECORD));
    return { ...artifacts(s, built, 'prod'), CODEBUILD_SRC_DIR_MacApps: mac, MAC_INBOX_BUCKET: 'inbox-bucket', COMMIT };
  };

  it("holds prod's new Mac app until the staging update check passed it, still switching the web app and the iPhone feed", async () => {
    const s = configured();
    live(s);
    const r = await s.release('prod', withProdApp(s, { electron: 'e2', ios: 'i1' }));
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /aws AWS_PROFILE= s3api head-object --bucket inbox-bucket --key inbox\/update-check\/0\.1\.5\.json/);
    assert.match(r.stdout, /The staging update check hasn't passed Mac app 0\.1\.5 yet, so prod's desktop feed stays as it is/);
    assert.equal(s.get(`${FOLDER}latest-mac.yml`), null);
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), null);
    assert.equal(s.get(FEEDS.desktop), feedWith(shell));
    assert.equal(s.get(FEEDS.iphone), release);
    assert.equal(s.get('s3://bucket/web/index.html'), '<html>new</html>');
    assert.match(s.log(), /EXPECT_FEEDS= iphone SKIP_IOS/);
  });

  // As when prod's downloads host served no app the pipeline checked when the MacApp step looked. The build's signed
  // manifest names the new app, so switching the feed to it would name an app the downloads host doesn't have.
  it("holds prod's desktop feed while the staging update check hasn't passed its new Mac app, though its native code is unchanged", async () => {
    const s = configured();
    live(s);
    const r = await s.release('prod', withProdApp(s, shell));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /The staging update check hasn't passed Mac app 0\.1\.5 yet, so prod's desktop feed stays as it is/);
    assert.equal(s.get(`${FOLDER}latest-mac.yml`), null);
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), null);
    assert.equal(s.get(FEEDS.desktop), feedWith(shell));
    assert.equal(s.get(FEEDS.iphone), release);
    assert.match(s.log(), /EXPECT_FEEDS= iphone SKIP_IOS/);
  });

  it("publishes prod's new Mac app once the staging update check passed it, and staging's never waits", async () => {
    const s = configured();
    live(s);
    s.put('s3://inbox-bucket/inbox/update-check/0.1.5.json', JSON.stringify({ version: '0.1.5' }));
    const r = await s.release('prod', withProdApp(s, { electron: 'e2', ios: 'i1' }));
    assert.equal(r.status, 0, r.stderr);
    assert.notEqual(s.get(`${FOLDER}latest-mac.yml`), null);
    assert.equal(s.get(FEEDS.desktop), release);
    const staging = configured();
    live(staging);
    assert.equal((await staging.release('staging', withApp(staging, { electron: 'e2', ios: 'i1' }))).status, 0);
    assert.doesNotMatch(staging.log(), /update-check/);
    assert.notEqual(staging.get(`${FOLDER}latest-mac.yml`), null);
  });

  it("leaves an app's folder that's already published, and stops before publishing anything for another build of that version", async () => {
    const same = configured();
    live(same);
    same.put(`${FOLDER}latest-mac.yml`, `version: 0.1.5\nsha512: ${APP_RECORD.sha512}\n`);
    same.put(`${FOLDER}Multiscale.zip`, 'zip of app');
    assert.equal((await same.release('staging', withApp(same, { electron: 'e2', ios: 'i1' }))).status, 0);
    assert.doesNotMatch(same.log(), /s3 cp \S+ s3:\/\/bucket\/downloads\/mac\//);
    const other = configured();
    live(other);
    other.put(`${FOLDER}latest-mac.yml`, `version: 0.1.5\nsha512: ${'B'.repeat(86)}==\n`);
    const r = await other.release('staging', withApp(other, { electron: 'e2', ios: 'i1' }));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /downloads\/mac\/0\.1\.5\/ already holds another build of app 0\.1\.5/);
    assert.equal(other.get(`s3://bucket/versions/${VERSION}/release.json`), null);
    assert.equal(other.get(FEEDS.desktop), feedWith(shell));
  });

  it('publishes a checked Mac app when the feeds can take the build too, as when the downloads host had none the pipeline checked', async () => {
    const s = configured();
    live(s);
    const r = await s.release('staging', withMac(s, shell, true));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), 'disk image');
    assert.equal(s.get('s3://bucket/mac/manifest.json'), '{}');
    for (const feed of Object.values(FEEDS)) assert.equal(s.get(feed), release);
  });

  it("keeps the desktop feed as it is when the build needs a new Mac app and none arrived in time, and switches the rest", async () => {
    const s = configured();
    live(s);
    const r = await s.release('staging', withMac(s, { electron: 'e2', ios: 'i1' }, false));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /needs a newer Mac app than staging's feeds serve, so those feeds stay as they are(.*\n)*.*The first run whose MacApp step finds/);
    assert.doesNotMatch(r.stdout, /set up the Mac release/);
    assert.doesNotMatch(s.log(), /downloads/);
    assert.equal(s.get(FEEDS.desktop), feedWith(shell));
    assert.equal(s.get(FEEDS.iphone), release);
    assert.equal(s.get('s3://bucket/web/index.html'), '<html>new</html>');
    assert.match(s.log(), /EXPECT_FEEDS= iphone SKIP_IOS/);
  });

  it('publishes the Mac app and switches the desktop feed when the build needs a new iPhone app too, which the iPhone feed waits for', async () => {
    const s = configured();
    live(s);
    const r = await s.release('staging', withMac(s, { electron: 'e2', ios: 'i2' }, true));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), 'disk image');
    assert.match(r.stdout, /needs a newer iPhone app than staging's feeds serve, so those feeds stay as they are/);
    assert.equal(s.get(FEEDS.desktop), release);
    assert.equal(s.get(FEEDS.iphone), feedWith(shell));
  });

  it('publishes no Mac app when the feed can take the build as it is', async () => {
    const s = configured();
    live(s);
    const r = await s.release('staging', withMac(s, shell, false));
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(s.log(), /downloads/);
    assert.equal(s.get(FEEDS.desktop), release);
  });

  // The TestFlight review workflow's record, in the inbox, of the newest TestFlight build testers can install, which
  // Beta App Review approved for the Testers group, and its iPhone shell.
  const testflight = (s: ReturnType<typeof sandbox>, record: object) => s.put('s3://inbox-bucket/inbox/testflight/latest.json', JSON.stringify(record));
  const needsIphone = { electron: 'e1', ios: 'i2' };
  const out = { build: 1794000000, commit: COMMIT, shell: 'i2' };

  for (const env of ['staging', 'prod'] as const) {
    it(`switches ${env}'s iPhone feed to a build that needs a newer iPhone app once the newest TestFlight build testers can install has its native code`, async () => {
      const s = configured();
      live(s);
      testflight(s, out);
      const r = await s.release(env, { ...artifacts(s, needsIphone, env), MAC_INBOX_BUCKET: 'inbox-bucket', COMMIT });
      assert.equal(r.status, 0, r.stderr);
      // As the pipeline's own role, which may only read the inbox.
      assert.match(s.log(), /aws AWS_PROFILE= s3 cp s3:\/\/inbox-bucket\/inbox\/testflight\/latest\.json -\n/);
      assert.match(r.stdout, new RegExp(`Testers can install TestFlight build 1794000000, which has this build's iPhone native code, so ${env}'s iPhone feed takes it`));
      for (const feed of Object.values(FEEDS)) assert.equal(s.get(feed), release);
      assert.match(s.log(), new RegExp(`test-deployed ENV=${env} EXPECT_VERSION=${VERSION} EXPECT_FEEDS=desktop iphone SKIP_IOS=1 `));
    });
  }

  for (const [why, record, inbox] of [
    ['no TestFlight build has been recorded', () => {}, 'inbox-bucket'],
    // As when an older build with it is still out but a newer one isn't: TestFlight updates testers to the newest.
    ['the newest TestFlight build testers can install has other native code', (s: ReturnType<typeof sandbox>) => testflight(s, { ...out, shell: 'i3' }), 'inbox-bucket'],
    ["the newest build's native code couldn't be told", (s: ReturnType<typeof sandbox>) => testflight(s, { ...out, commit: null, shell: null }), 'inbox-bucket'],
    ['testers can install no build', (s: ReturnType<typeof sandbox>) => testflight(s, { build: null, commit: null, shell: null }), 'inbox-bucket'],
    ['the record names no build', (s: ReturnType<typeof sandbox>) => testflight(s, { shell: 'i2' }), 'inbox-bucket'],
    ['the run has no inbox to read', (s: ReturnType<typeof sandbox>) => testflight(s, out), ''],
  ] as const) {
    it(`keeps the iPhone feed as it is for a build that needs a newer iPhone app when ${why}`, async () => {
      const s = configured();
      live(s);
      record(s);
      const r = await s.release('staging', { ...artifacts(s, needsIphone), MAC_INBOX_BUCKET: inbox });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /needs a newer iPhone app than staging's feeds serve, so those feeds stay as they are/);
      assert.match(r.stdout, /The first run once the newest TestFlight build testers can install has this native code switches the iPhone feed/);
      assert.doesNotMatch(r.stdout, /set up the Mac release/);
      assert.equal(s.get(FEEDS.desktop), release);
      assert.equal(s.get(FEEDS.iphone), feedWith(shell));
      assert.match(s.log(), /EXPECT_FEEDS=desktop SKIP_IOS/);
    });
  }

  it('switches the iPhone feed when the build also needs a Mac app the run has no way to check', async () => {
    const s = configured();
    live(s);
    testflight(s, out);
    const r = await s.release('staging', { ...artifacts(s, { electron: 'e2', ios: 'i2' }), MAC_INBOX_BUCKET: 'inbox-bucket' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /needs a newer Mac app than staging's feeds serve(.*\n)*.*set up the Mac release/);
    assert.equal(s.get(FEEDS.desktop), feedWith(shell));
    assert.equal(s.get(FEEDS.iphone), release);
    assert.match(s.log(), /EXPECT_FEEDS= iphone SKIP_IOS/);
  });

  // Prod's Test step runs the suites against prod before each release publishes. A release that published and then
  // failed them, as 2ea48ea's did when its desktop feed named a Mac app the downloads host didn't have, left prod
  // failing every later run's Test step, so no run could publish the fix.
  it('switches every surface a prod release switched back to what it served before when its tests then fail, and fails the run', async () => {
    const s = configured();
    kept(s);
    const r = await s.release('prod', { ...artifacts(s, shell, 'prod'), COMMIT: 'abc123', DEPLOYED_FAILS: '1' });
    assert.notEqual(r.status, 0);
    assert.match(s.log(), /test-deployed ENV=prod EXPECT_VERSION=0\.1\.0-abc EXPECT_FEEDS=desktop iphone/);
    // Back to what the Test step passed against this backend, so the next run's Test step can pass and publish.
    for (const key of ['web/version.json', 'release/desktop/release.json', 'release/iphone/release.json']) assert.equal(served(s, key), '0.1.0-ccc', key);
    assert.equal(s.get('s3://bucket/web/index.html'), '<html>0.1.0-ccc</html>');
    for (const surface of ['web', 'desktop', 'iphone']) assert.match(r.stdout, new RegExp(`Switched prod's ${surface} back from 0\\.1\\.0-abc to 0\\.1\\.0-ccc`));
    assert.match(r.stderr, /prod's suites failed after this release published, so each surface it switched went back to what it served before/);
    // Never recorded as released, so make release-tag doesn't tag it.
    assert.doesNotMatch(s.log(), /\/released/);
  });

  it("leaves a surface the release didn't switch when its tests fail", async () => {
    const s = configured();
    kept(s);
    // The iPhone feed waits for an iPhone app with the new native code, so the release switches the rest.
    const r = await s.release('prod', { ...artifacts(s, { electron: 'e1', ios: 'i2' }, 'prod'), COMMIT: 'abc123', DEPLOYED_FAILS: '1' });
    assert.notEqual(r.status, 0);
    assert.equal(served(s, 'release/iphone/release.json'), '0.1.0-ccc');
    assert.doesNotMatch(r.stdout, /Switched prod's iphone/);
    assert.equal(served(s, 'release/desktop/release.json'), '0.1.0-ccc');
  });

  it('runs no nightly suites when main has not moved since the last one passed', async () => {
    const s = configured();
    s.param('/multiscale/pipeline/nightly', 'abc123');
    const r = await s.run(['nightly']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Nothing new on main/);
    assert.doesNotMatch(s.log(), /npm |npx |staging-lease/);
  });

  it("switches each of staging's surfaces back one version and forward again each night, checking what its host serves", async () => {
    const s = configured();
    kept(s);
    const r = await s.run(['nightly-round-trip'], s.publishing);
    assert.equal(r.status, 0, r.stderr);
    for (const [surface, key, before] of [['web', 'web/version.json', '0.1.0-bbb'], ['desktop', 'release/desktop/release.json', '0.1.0-bbb']]) {
      assert.match(r.stdout, new RegExp(`Switched staging's ${surface} from 0\\.1\\.0-ccc to ${before}\\.\\n(.*\\n)*Switched staging's ${surface} from ${before} to 0\\.1\\.0-ccc\\.`));
      assert.equal(served(s, key), '0.1.0-ccc');
    }
    // As staging's publish role, read back from each host.
    assert.match(readFileSync(join(s.root, '.aws/config'), 'utf8'), /\[profile ms-staging\]\nrole_arn = arn:aws:iam::210987654321:role\/multiscale-publish\n/);
    assert.match(s.log(), /aws AWS_PROFILE=ms-staging s3 cp s3:\/\/bucket\/versions\/0\.1\.0-bbb\/web\/ s3:\/\/bucket\/web\/ --recursive/);
    assert.match(s.log(), /curl -fsS --max-time 20 https:\/\/web\.example\.net\/version\.json/);
    assert.match(s.log(), /curl -fsS --max-time 20 https:\/\/release\.example\.net\/desktop\/release\.json/);
    // The iPhone has had no version before this one.
    assert.match(r.stdout, /iphone has no version before 0\.1\.0-ccc to go back to/);
    // Installing and running nothing, as publishing, and signing in as no test user, so taking no lease.
    assert.doesNotMatch(s.log(), /^(npm|npx|go|test-deployed|staging-lease) /m);
  });

  it("runs no round trip when main has not moved since the nightly suites last passed", async () => {
    const s = configured();
    kept(s);
    s.param('/multiscale/pipeline/nightly', 'abc123');
    const r = await s.run(['nightly-round-trip'], s.publishing);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Nothing new on main/);
    assert.doesNotMatch(s.log(), /s3 cp/);
  });

  it('runs the nightly suites, but for retention, which has a nightly build of its own, and switches nothing', async () => {
    const s = configured();
    kept(s);
    const r = await s.run(['nightly']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /test-deployed ENV=staging .*SKIP_IOS=1 .*SKIP_RETENTION=1 /);
    // All of it holding the lease on staging's test users.
    assert.match(s.log(), /^(git .*\n|aws .*get-parameter.*\n)*staging-lease nightly of abc123\n/);
    assert.doesNotMatch(s.log(), /test-retention/);
    assert.doesNotMatch(s.log(), /s3 cp s3:\/\/bucket\/versions/);
    assert.equal(served(s, 'web/version.json'), '0.1.0-ccc');
  });

  it('runs the retention suite against staging in its own nightly build, and records the commit it passed', async () => {
    const s = configured();
    const r = await s.run(['nightly-retention']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(s.log(), /staging-lease nightly-retention of abc123\n(.*\n)*test-retention ENV=staging\n/);
    assert.match(s.log(), /test-retention ENV=staging\n(.*\n)*aws AWS_PROFILE=\S* ssm put-parameter --name \/multiscale\/pipeline\/nightly-retention --type String --overwrite --value abc123\n/);
    assert.doesNotMatch(s.log(), /test-deployed|pipeline\/nightly /);
  });

  it('runs no retention suite when main has not moved since it last passed, and records nothing when it fails', async () => {
    const s = configured();
    s.param('/multiscale/pipeline/nightly-retention', 'abc123');
    const r = await s.run(['nightly-retention']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Nothing new on main since the retention suite last passed at abc123/);
    assert.doesNotMatch(s.log(), /test-retention|npm |staging-lease/);
    const failing = configured();
    assert.notEqual((await failing.run(['nightly-retention'], { RETENTION_FAILS: '1' })).status, 0);
    assert.match(failing.log(), /test-retention ENV=staging/);
    assert.doesNotMatch(failing.log(), /put-parameter/);
  });

  it("publishes CI's performance results to staging's dashboard each night, as staging's release role, and goes on if that fails", async () => {
    for (const fails of ['', '1']) {
      const s = configured();
      kept(s);
      const r = await s.run(['nightly'], { PUBLISH_FAILS: fails });
      assert.equal(r.status, 0, r.stderr);
      assert.match(s.log(), /perf-publish AWS_PROFILE=ms-staging \n(.*\n)*test-deployed ENV=staging/);
      if (fails) assert.match(r.stderr, /Publishing the performance results failed, above\. The suites go on\./);
    }
  });

  it("runs the request mix and times sync against staging each night, publishing that too, and goes on if they fail", async () => {
    for (const fails of ['', '1']) {
      const s = configured();
      kept(s);
      const r = await s.run(['nightly'], { MIX_FAILS: fails, PERF_FAILS: fails });
      assert.equal(r.status, 0, r.stderr);
      assert.match(s.log(), /integration ENV=staging MULTISCALE_REQUEST_MIX=1 INTEGRATION_RUN=\^TestNightlyRequestMix\$\n/);
      assert.match(s.log(), /test-perf PERF_SYNC=staging PERF_PLATFORMS=none\n/);
      assert.match(s.log(), /test-deployed ENV=staging/);
      if (fails) {
        assert.match(r.stderr, /The request mix failed, above\. The suites go on\./);
        assert.match(r.stderr, /Timing sync against staging failed, above\. The suites go on\./);
        assert.doesNotMatch(s.log(), /perf-publish \S+ \S*summary/);
      } else {
        assert.match(s.log(), /perf-publish AWS_PROFILE=ms-staging \S*frontend\/test-results\/perf\/summary\/this\.json/);
      }
    }
  });

  it("goes back across native code each night when the desktop feed's version before names an app, and forward again", async () => {
    const s = configured();
    kept(s);
    const app = { ...APP_RECORD, version: '0.1.2', folder: 'mac/0.1.2/', shell: 'e0' };
    s.put('s3://bucket/versions/0.1.0-bbb/web/version.json', JSON.stringify({ version: '0.1.0-bbb', build: 2, shell: { electron: 'e0', ios: 'i1' } }));
    s.put('s3://bucket/versions/0.1.0-bbb/release.json', JSON.stringify({ manifest: JSON.stringify({ version: '0.1.0-bbb', build: 2, shell: { electron: 'e0', ios: 'i1' }, files: [], app }), signature: 'x' }));
    s.put('s3://bucket/downloads/mac/0.1.2/latest-mac.yml', 'version: 0.1.2');
    s.put('s3://bucket/downloads/mac/0.1.2/Multiscale.dmg', 'old disk image');
    // And the version it serves names its own app, which it goes forward to again.
    const current = { ...APP_RECORD, version: '0.1.3', folder: 'mac/0.1.3/', shell: 'e1' };
    s.put('s3://bucket/versions/0.1.0-ccc/release.json', JSON.stringify({ manifest: JSON.stringify({ version: '0.1.0-ccc', build: 3, shell, files: [], app: current }), signature: 'x' }));
    s.put('s3://bucket/downloads/mac/0.1.3/latest-mac.yml', 'version: 0.1.3');
    s.put('s3://bucket/downloads/mac/0.1.3/Multiscale.dmg', 'disk image');
    const r = await s.run(['nightly-round-trip'], s.publishing);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Switched staging's desktop from 0\.1\.0-ccc to 0\.1\.0-bbb\.\n(.*\n)*Switched staging's desktop from 0\.1\.0-bbb to 0\.1\.0-ccc\./);
    assert.equal(served(s, 'release/desktop/release.json'), '0.1.0-ccc');
    assert.equal(s.get('s3://bucket/downloads/Multiscale.dmg'), 'disk image');
    assert.deepEqual(JSON.parse(s.get('s3://bucket/mac/manifest.json')!), { record: current });
  });

  it('fails the round trip when a host keeps serving the old version, after switching that surface forward again', async () => {
    const s = configured();
    kept(s);
    const r = await s.run(['nightly-round-trip'], { ...s.publishing, STALE_HOST: 'https://web.example.net' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /staging's web still doesn't serve 0\.1\.0-bbb/);
    assert.equal(served(s, 'web/version.json'), '0.1.0-ccc');
  });
});
