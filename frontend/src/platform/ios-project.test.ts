// A free personal team can't sign an app that asks for capabilities it isn't entitled to, and the failure only shows
// up when installing on a phone. These read the Xcode project, so that shows up here instead.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const app = join(import.meta.dirname, '../../ios/App');
const read = (path: string) => readFileSync(join(app, path), 'utf8');
const setting = (config: string, name: string) => new RegExp(`^${name} =[ ]?(.*)$`, 'm').exec(config)?.[1];

describe('the iOS project', () => {
  const config = read('Config.xcconfig');
  const project = read('App.xcodeproj/project.pbxproj');
  const info = read('App/Info.plist');

  // App Review reads them against what the app does: photos attach to notes as well as tasks.
  it('says why it asks for the camera and the photo library, for tasks and notes alike', () => {
    expect(info).toMatch(/<key>NSCameraUsageDescription<\/key>\s*<string>Take a photo to attach to a task or note\.<\/string>/);
    expect(info).toMatch(/<key>NSPhotoLibraryUsageDescription<\/key>\s*<string>Choose a photo to attach to a task or note\.<\/string>/);
  });

  it('has the extensions off by default, and the default bundle id', () => {
    expect(setting(config, 'MULTISCALE_EXTENSIONS')).toBe('NO');
    expect(setting(config, 'MULTISCALE_BUNDLE_ID')).toBe('io.github.bschrift.multiscale');
  });

  it('reads overrides from a local file after the defaults, with an example to copy', () => {
    expect(config.indexOf('#include? "Config.local.xcconfig"')).toBeGreaterThan(config.indexOf('MULTISCALE_EXTENSIONS = NO'));
    expect(existsSync(join(app, 'Config.example.xcconfig'))).toBe(true);
  });

  it('gives no target any entitlements while the extensions are off', () => {
    expect(setting(config, 'MULTISCALE_ENTITLEMENTS_NO')).toBe('');
    for (const [, value] of project.matchAll(/CODE_SIGN_ENTITLEMENTS = (.*);/g)) {
      expect(value).toBe('"$(MULTISCALE_ENTITLEMENTS_$(MULTISCALE_EXTENSIONS))"');
    }
  });

  it('asks only for an App Group once on, and nothing a phone install would need extra provisioning for', () => {
    const entitlements = read('Shared/AppGroup.entitlements');
    expect([...entitlements.matchAll(/<key>(.*)<\/key>/g)].map((m) => m[1])).toEqual(['com.apple.security.application-groups']);
    // Background fetch, for the widgets' refresh, is a mode, not an entitlement, so it needs no provisioning.
    expect(info).toMatch(/<key>UIBackgroundModes<\/key>\s*<array>\s*<string>fetch<\/string>\s*<\/array>/);
    expect(info).toMatch(/<key>BGTaskSchedulerPermittedIdentifiers<\/key>\s*<array>\s*<string>\$\(PRODUCT_BUNDLE_IDENTIFIER\)\.widget-refresh<\/string>\s*<\/array>/);
    expect(project).not.toMatch(/SystemCapabilities|com\.apple\.(Push|InAppPurchase|Keychain)/);
  });

  it('never signs the share extension, or commits a team, while it is off', () => {
    expect(setting(config, 'MULTISCALE_SIGN_EXTENSIONS_NO')).toBe('NO');
    expect(project.match(/CODE_SIGNING_ALLOWED = "\$\(MULTISCALE_SIGN_EXTENSIONS_\$\(MULTISCALE_EXTENSIONS\)\)"/g)).toHaveLength(2);
    expect(project).not.toContain('DEVELOPMENT_TEAM');
    expect(project).not.toContain('Embed App Extensions');
  });

  // The control only opens the app, in the app's own process, so it needs no App Group and a free personal team can sign
  // it. The widgets beside it read the App Group, so they and its entitlement are built in only with the extensions on.
  it('builds in the Control Center capture button by default, signed and embedded with no entitlements', () => {
    expect(setting(config, 'MULTISCALE_CONTROL')).toBe('YES');
    expect(project.match(/CODE_SIGNING_ALLOWED = "\$\(MULTISCALE_SIGN_EXTENSIONS_\$\(MULTISCALE_CONTROL\)\)"/g)).toHaveLength(2);
    const widget = [...project.matchAll(/buildSettings = \{([^}]*)\};/g)].map((m) => m[1]!).filter((b) => b.includes('CaptureWidget/Info.plist'));
    expect(widget).toHaveLength(2);
    for (const b of widget) {
      expect(b).toContain('CODE_SIGN_ENTITLEMENTS = "$(MULTISCALE_ENTITLEMENTS_$(MULTISCALE_EXTENSIONS))"');
      expect(b).toMatch(/SWIFT_ACTIVE_COMPILATION_CONDITIONS = "(DEBUG )?\$\(MULTISCALE_WIDGETS_\$\(MULTISCALE_EXTENSIONS\)\)"/);
    }
    expect(setting(config, 'MULTISCALE_WIDGETS_YES')).toBe('MULTISCALE_APP_GROUP');
    expect(setting(config, 'MULTISCALE_WIDGETS_NO')).toBe('');
    expect(read('CaptureWidget/Info.plist')).toMatch(/<key>MultiscaleAppGroup<\/key>\s*<string>\$\(MULTISCALE_APP_GROUP\)<\/string>/);
    expect(project).toContain('MultiscaleCapture.appex');
    expect(project).toMatch(/MULTISCALE_CONTROL\\" = YES \]; then\\n  cp -RH \\"\$BUILT_PRODUCTS_DIR\/MultiscaleCapture\.appex/);
    // An archive leaves each extension as a symlink there, and an app with one in it App Store Connect refuses.
    expect(project).not.toMatch(/cp -R \\"\$BUILT_PRODUCTS_DIR/);
  });

  // A fixed white launch image or web view background would flash white before a dark page, and the status bar
  // would keep the phone's style under a page set to the other one.
  it('follows the phone’s light or dark from launch, and the page’s own choice reaches the status bar', () => {
    const launch = read('App/Base.lproj/LaunchScreen.storyboard');
    expect(launch).not.toContain('image=');
    expect(launch).toMatch(/<view key="view"[^>]*>\s*<rect[^>]*\/>\s*(<autoresizingMask[^>]*\/>\s*)?<color key="backgroundColor" name="Ground"\/>/);
    const capacitor = JSON.parse(readFileSync(join(app, '../../capacitor.config.json'), 'utf8')) as Record<string, { backgroundColor?: string }>;
    expect(capacitor.backgroundColor ?? capacitor.ios?.backgroundColor).toBeUndefined();

    // From the launch screen to the page the ground stays one colour: the web view has it before the page paints.
    const bridge = read('App/BridgeViewController.swift');
    const loaded = bridge.slice(bridge.indexOf('override func capacitorDidLoad()'));
    expect(loaded).toMatch(/^[^}]*webView\?\.backgroundColor = PickerToken\.color\("ground"\)\s+webView\?\.scrollView\.backgroundColor = PickerToken\.color\("ground"\)/);
    expect(bridge).toContain('registerPluginInstance(AppearancePlugin())');
    expect(bridge).toContain('let jsName = "MultiscaleAppearance"');
    expect(bridge).toMatch(/window\?\.overrideUserInterfaceStyle = /);
    expect(bridge).toContain('setNeedsStatusBarAppearanceUpdate()');
  });

  // WebKit has no prefers-reduced-transparency, so the app tells the page, whose styles read the same mark.
  it('marks the page while the phone’s Reduce Transparency is on, for the ground to stay solid round the tab bar', () => {
    const bridge = read('App/BridgeViewController.swift');
    expect(bridge).toContain("toggleAttribute('data-solid', \\(UIAccessibility.isReduceTransparencyEnabled))");
    expect(bridge).toContain('UIAccessibility.reduceTransparencyStatusDidChangeNotification');
    expect(readFileSync(join(app, '../../src/ui/styles/shell.css'), 'utf8')).toContain(':root[data-solid]');
  });

  // App Store Connect refuses a build (ITMS-91053) whose code calls a required-reason API that no privacy manifest in
  // its bundle declares. The SDKs bring their own manifests; these are the calls the app's own Swift makes.
  describe('privacy manifest', () => {
    const requiredReason: Record<string, RegExp> = {
      NSPrivacyAccessedAPICategoryUserDefaults: /\bUserDefaults\b|@AppStorage/,
      NSPrivacyAccessedAPICategoryFileTimestamp:
        /\b(creationDate|modificationDate|contentModificationDate|attributesOfItem|getattrlist|fstat|lstat|NSFileCreationDate|NSFileModificationDate)\b|\bstat\(/,
      NSPrivacyAccessedAPICategorySystemBootTime: /\b(systemUptime|mach_absolute_time)\b/,
      NSPrivacyAccessedAPICategoryDiskSpace: /\b(volumeAvailableCapacity\w*|volumeTotalCapacity|systemFreeSize|systemSize|statfs|NSFileSystemFreeSize)\b/,
      NSPrivacyAccessedAPICategoryActiveKeyboards: /\bactiveInputModes\b/,
    };
    const swift = (dir: string): string =>
      readdirSync(join(app, dir), { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.swift'))
        .map((name) => read(join(dir, name)))
        .join('\n');
    const used = (code: string) => Object.keys(requiredReason).filter((category) => requiredReason[category]!.test(code));
    const manifest = read('App/PrivacyInfo.xcprivacy');
    const declared = [...manifest.matchAll(/<key>NSPrivacyAccessedAPIType<\/key>\s*<string>(\w+)<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>[0-9A-F]{4}\.1<\/string>/g)].map((m) => m[1]);

    it('declares, with a reason, every required-reason API the app’s own code calls', () => {
      expect(used(swift('App'))).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
      expect(declared.sort()).toEqual(used(swift('App')).sort());
      // UserDefaults.standard is the app's own, read by nothing else: CA92.1. App Group defaults would need 1C8F.1.
      expect(manifest).toMatch(/NSPrivacyAccessedAPICategoryUserDefaults<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>CA92\.1</);
      expect(swift('App')).not.toMatch(/UserDefaults\(suiteName/);
    });

    // An extension that starts calling one needs a manifest of its own, copied into its bundle.
    it('needs none for the extensions, which call no required-reason API', () => {
      for (const dir of ['ShareExtension', 'CaptureWidget', 'Shared', 'MultiscaleWidgets/Sources']) {
        expect(used(swift(dir)), dir).toEqual([]);
      }
    });

    it('is copied into the app, with no tracking and the data the app collects', () => {
      const file = /(\w{24}) \/\* PrivacyInfo\.xcprivacy \*\/ = \{isa = PBXFileReference;[^}]*path = PrivacyInfo\.xcprivacy;/.exec(project)?.[1];
      expect(file).toBeDefined();
      const build = new RegExp(`(\\w{24}) /\\* PrivacyInfo\\.xcprivacy in Resources \\*/ = \\{isa = PBXBuildFile; fileRef = ${file} `).exec(project)?.[1];
      expect(build).toBeDefined();
      const appResources = /504EC3021FED79650016851F \/\* Resources \*\/ = \{[^}]*\}/.exec(project)?.[0];
      expect(appResources).toContain(`${build} /* PrivacyInfo.xcprivacy in Resources */`);

      expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
      expect(manifest).toMatch(/<key>NSPrivacyTrackingDomains<\/key>\s*<array\/>/);
      // What the server keeps, as docs/releasing.md's table of App Store Connect's answers says: the sign-in email, what
      // people store, and telemetry that carries the hashed account id and a random install id. All of it is linked to
      // the account; none tracks.
      const collected = [...manifest.matchAll(/<key>NSPrivacyCollectedDataType<\/key>\s*<string>NSPrivacyCollectedDataType(\w+)<\/string>/g)].map((m) => m[1]);
      expect(collected.sort()).toEqual(
        ['CrashData', 'DeviceID', 'EmailAddress', 'OtherDiagnosticData', 'OtherUserContent', 'PerformanceData', 'PhotosorVideos', 'ProductInteraction', 'UserID'].sort(),
      );
      expect(manifest.match(/<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\/>/g)).toHaveLength(collected.length);
      expect(manifest.match(/<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>/g)).toHaveLength(collected.length);
    });
  });

  describe('SQLite', () => {
    // The secret scan leaves this file out (.gitleaks.toml), since its function names look like keys to it.
    it('is the source sqlite.org released, byte for byte', () => {
      const sum = createHash('sha256').update(readFileSync(join(app, 'CSQLite/Sources/CSQLite/sqlite3.c'))).digest('hex');
      expect(sum).toBe('0c657666d819f261cc4007526ad57e1669de9949df7a8ea847aa284a2bf0ee52');
    });

    const root = join(import.meta.dirname, '../../..');
    const modules = join(root, 'frontend/node_modules');

    // The browser's comes from npm, so a new version of it is how a new SQLite, or a security fix, gets noticed here.
    it('is the version the browser runs, unchanged', () => {
      const browser = (JSON.parse(readFileSync(join(modules, '@sqlite.org/sqlite-wasm/package.json'), 'utf8')) as { version: string }).version;
      const id = (path: string) => /^#define SQLITE_SOURCE_ID +"(.*)"$/m.exec(read(path))?.[1];
      const version = /^#define SQLITE_VERSION +"(.*)"$/m.exec(read('CSQLite/Sources/CSQLite/include/sqlite3.h'))?.[1];
      expect(version, 'see "The iPhone\'s SQLite" in docs/releasing.md').toBe(browser.replace(/-build\d+$/, ''));
      expect(id('CSQLite/Sources/CSQLite/sqlite3.c')).toBe(id('CSQLite/Sources/CSQLite/include/sqlite3.h'));
      // A file someone edited says so here: SQLite's own builds end it in "alt" and a digit.
      expect(id('CSQLite/Sources/CSQLite/sqlite3.c')).toMatch(/ [0-9a-f]{64}$/);
    });

    it('takes SQLCipher’s place in the plugin as npm installs it, and again changes nothing', () => {
      const plugin = mkdtempSync(join(tmpdir(), 'multiscale-sqlite-'));
      cpSync(join(modules, '@capacitor-community/sqlite'), plugin, { recursive: true });
      const patched = () => {
        execFileSync('node', [join(app, 'CSQLite/patch-plugin.mjs'), plugin]);
        const swift = readdirSync(join(plugin, 'ios/Plugin'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.swift'));
        return ['Package.swift', ...swift.map((name) => join('ios/Plugin', name))].map((name) => readFileSync(join(plugin, name), 'utf8')).join('\n');
      };
      const once = patched();
      expect(once).toContain('.package(path: "../../../ios/App/CSQLite")');
      expect(once).toContain('import CSQLite');
      expect(once).not.toMatch(/import SQLCipher|SQLCipher\.swift"/);
      expect(patched()).toBe(once);
      expect(read('App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved')).not.toMatch(/sqlcipher/i);
    });

    it('is in the plugin before anything resolves the Swift packages', () => {
      const github = join(root, '.github');
      const files = readdirSync(github, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.yml'));
      const resolving = files.map((name) => ({ name, text: readFileSync(join(github, name), 'utf8') })).filter(({ text }) => text.includes('-resolvePackageDependencies'));
      expect(resolving.length).toBeGreaterThan(0);
      for (const { name, text } of resolving) {
        expect(text.split('-resolvePackageDependencies')[0], name).toMatch(/run: .*(CSQLite\/patch-plugin\.mjs|npm run ios:sync)/);
      }
      expect(readFileSync(join(root, 'frontend/scripts/ios-sync.mjs'), 'utf8')).toMatch(/CSQLite\/patch-plugin\.mjs[\s\S]*cap sync ios/);
    });

    // It can't encrypt: it ignores a key, so an encrypted database would be written as plain text.
    it('is never asked to encrypt', () => {
      const { plugins } = JSON.parse(readFileSync(join(root, 'frontend/capacitor.config.json'), 'utf8')) as { plugins: { CapacitorSQLite: { iosIsEncryption: boolean } } };
      expect(plugins.CapacitorSQLite.iosIsEncryption).toBe(false);
    });
  });

  it('shows as Multiscale and answers the sign-in scheme', () => {
    expect(info).toMatch(/<key>CFBundleDisplayName<\/key>\s*<string>Multiscale<\/string>/);
    expect(info).toMatch(/<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>multiscale<\/string>/);
  });
});
