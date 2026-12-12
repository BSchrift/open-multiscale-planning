import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { sandboxRepo } from './sandbox.ts';

// scripts/mac-sign.sh with Apple's tools stubbed: each logs its call, and hdiutil mounts a folder that stands for the
// disk image's volume. Anything from npm, or Node, would log FORBIDDEN.
function sandbox() {
  const s = sandboxRepo('mac-sign.sh');
  mkdirSync(join(s.root, 'frontend/scripts'), { recursive: true });
  writeFileSync(join(s.root, 'frontend/scripts/entitlements.mac.plist'), '<plist/>');
  // electron-builder's release folder: the app, signed ad hoc, and its disk image, whose volume holds a background too.
  const release = join(s.root, 'release/prod');
  const app = join(release, 'mac-arm64/Multiscale.app');
  for (const [path, contents] of [
    ['Contents/MacOS/Multiscale', 'binary'],
    ['Contents/Info.plist', 'plist'],
    ['Contents/Resources/app.asar', 'asar'],
    ['Contents/Resources/app.asar.unpacked/better_sqlite3.node', 'binary'],
    ['Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework', 'binary'],
    ['Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libEGL.dylib', 'binary'],
    ['Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/en.lproj/locale.pak', 'data'],
    ['Contents/Frameworks/Multiscale Helper.app/Contents/MacOS/Multiscale Helper', 'binary'],
  ]) {
    mkdirSync(join(app, path, '..'), { recursive: true });
    writeFileSync(join(app, path), contents!);
  }
  writeFileSync(join(release, 'Multiscale-0.1.5-arm64.dmg'), 'unsigned disk image');
  const volume = join(s.root, 'volume');
  mkdirSync(join(volume, '.background'), { recursive: true });
  writeFileSync(join(volume, '.background/background.tiff'), 'arrow');
  mkdirSync(join(volume, 'Multiscale.app'));
  writeFileSync(join(volume, 'Multiscale.app/old'), 'the unsigned app');
  for (const name of ['npm', 'npx', 'node']) s.stub(name, 'echo "FORBIDDEN $0 $*" >> "$LOG"; exit 1');
  s.stub('file', 'case "$(cat "$2")" in binary) echo "Mach-O 64-bit executable arm64";; *) echo data;; esac');
  s.stub('codesign', 'for a in "$@"; do last="$a"; done; echo "codesign $1 $last" >> "$LOG"');
  s.stub('xcrun', `echo "xcrun $1 $2 $3" >> "$LOG"
case "$1 $2" in
  "notarytool submit") case "$3" in *"$NOTARY_REJECTS"*) [ -n "$NOTARY_REJECTS" ] && { echo '{"id":"n2","status":"Invalid"}'; exit 0; };; esac; echo '{"id":"n1","status":"Accepted"}';;
esac`);
  s.stub('plutil', 'sed -E "s/.*\\"$2\\":\\"([^\\"]*)\\".*/\\1/"');
  s.stub('ditto', 'echo "ditto $*" >> "$LOG"; if [ "$1" = -c ]; then : > "$5"; else cp -R "$1" "$2"; fi');
  s.stub('zip', 'echo "zip $* in $(basename "$PWD")" >> "$LOG"; : > "$2"');
  s.stub('hdiutil', `echo "hdiutil $1 $2" >> "$LOG"
case "$1" in
  imageinfo) echo "Format: UDZO";;
  convert) for a in "$@"; do [ "$prev" = -o ] && cp "$2" "$a"; prev="$a"; done;;
  resize) if [ "$2" = -limits ]; then printf '100\\t2000\\t9000\\n'; fi;;
  attach) for a in "$@"; do [ "$prev" = -mountpoint ] && cp -R "$VOLUME" "$a"; prev="$a"; done;;
  detach) cp -R "$2" "$VOLUME.after" && rm -rf "$2";;
esac`);
  const env = { IDENTITY: 'ABC123', KEYCHAIN: '/k.keychain-db', NOTARY_KEY: '/AuthKey_KEY.p8', NOTARY_KEY_ID: 'KEY', NOTARY_ISSUER: 'issuer', VOLUME: volume, RETRY_WAIT: '0' };
  const out = join(s.root, 'out');
  const run = (more: Record<string, string> = {}) =>
    spawnSync('bash', [join(s.root, 'scripts/mac-sign.sh'), release, out], { encoding: 'utf8', env: { ...process.env, ...s.env, ...env, ...more } });
  return { ...s, app, out, volume, run };
}

describe('scripts/mac-sign.sh', () => {
  it("signs each Mach-O file and nested bundle inside out, then the app, with Apple's tools alone", () => {
    const s = sandbox();
    const r = s.run();
    assert.equal(r.status, 0, `${r.stderr}${r.stdout}${s.log()}`);
    const signed = s.log().split('\n').filter((l) => l.startsWith('codesign --force ')).map((l) => l.slice('codesign --force '.length));
    const inApp = (path: string) => join(s.app, path);
    // Every binary and bundle, not the data files, and the app last.
    assert.deepEqual(new Set(signed.slice(0, -2)), new Set([
      'Contents/MacOS/Multiscale',
      'Contents/Resources/app.asar.unpacked/better_sqlite3.node',
      'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework',
      'Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libEGL.dylib',
      'Contents/Frameworks/Electron Framework.framework',
      'Contents/Frameworks/Multiscale Helper.app/Contents/MacOS/Multiscale Helper',
      'Contents/Frameworks/Multiscale Helper.app',
    ].map(inApp)));
    assert.equal(signed.at(-2), s.app);
    // Each bundle after everything inside it.
    for (const bundle of ['Contents/Frameworks/Electron Framework.framework', 'Contents/Frameworks/Multiscale Helper.app'].map(inApp)) {
      for (const inner of signed.filter((p) => p.startsWith(`${bundle}/`))) assert.ok(signed.indexOf(inner) < signed.indexOf(bundle), `${inner} after ${bundle}`);
    }
    assert.doesNotMatch(s.log(), /FORBIDDEN/);
  });

  it('notarizes and staples the app before zipping it, then signs, notarizes and staples the disk image with the app swapped in', () => {
    const s = sandbox();
    const r = s.run();
    assert.equal(r.status, 0, `${r.stderr}${r.stdout}${s.log()}`);
    const log = s.log();
    const at = (line: string) => {
      const i = log.indexOf(line);
      assert.notEqual(i, -1, `${line} not in\n${log}`);
      return i;
    };
    const order = [
      `codesign --force ${s.app}\n`,
      'codesign --verify',
      'xcrun notarytool submit',
      `xcrun stapler staple ${s.app}`,
      `xcrun stapler validate ${s.app}`,
      'zip -qryX',
      'hdiutil convert',
      'hdiutil attach',
      'hdiutil detach',
      `codesign --force ${join(s.out, 'Multiscale-0.1.5-arm64.dmg')}`,
      `xcrun notarytool submit ${join(s.out, 'Multiscale-0.1.5-arm64.dmg')}`,
      `xcrun stapler staple ${join(s.out, 'Multiscale-0.1.5-arm64.dmg')}`,
    ];
    for (let i = 1; i < order.length; i++) assert.ok(at(order[i - 1]!) < at(order[i]!), `${order[i - 1]} before ${order[i]}`);
    // The volume keeps electron-builder's background, with the signed app in place of the unsigned one.
    const after = `${s.volume}.after`;
    assert.equal(readFileSync(join(after, '.background/background.tiff'), 'utf8'), 'arrow');
    assert.ok(!existsSync(join(after, 'Multiscale.app/old')));
    assert.equal(readFileSync(join(after, 'Multiscale.app/Contents/Resources/app.asar'), 'utf8'), 'asar');
    // The zip of the stapled app, with its links, and the disk image, in the folder given.
    assert.match(log, /zip -qryX \S+\/out\/Multiscale\.zip Multiscale\.app in mac-arm64\n/);
    assert.ok(existsSync(join(s.out, 'Multiscale-0.1.5-arm64.dmg')));
    assert.ok(existsSync(join(s.out, 'Multiscale.app/Contents/Info.plist')));
  });

  it("stops with Apple's log when the notary service doesn't accept the app, and makes nothing from it", () => {
    const s = sandbox();
    const r = s.run({ NOTARY_REJECTS: 'app.zip' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Apple's notary service didn't accept app\.zip: Invalid/);
    assert.match(s.log(), /xcrun notarytool log n2/);
    assert.doesNotMatch(s.log(), /stapler|zip -q|hdiutil/);
  });

  it('refuses a release folder without exactly one app and one disk image', () => {
    const s = sandbox();
    writeFileSync(join(s.app, '../../second.dmg'), 'another');
    const r = s.run();
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /holds 1 apps and 2 disk images, not one of each/);
    assert.doesNotMatch(s.log(), /codesign/);
  });
});
