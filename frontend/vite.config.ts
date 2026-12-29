import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { forEnv } from '@multiscale/config';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { parse } from 'yaml';
import { loadRetention } from '../config/retention';
import { appIdentity } from './electron/identity';
import { contentSecurityPolicy } from './electron/security';
import { loadAppConfig, loadPrivacyUrl } from './src/core/appConfig';
import type { Retention } from './src/core/retention';
import { licensesPlugins } from './scripts/licenses';
import { macBuild, shellHashes } from './scripts/shell-hash';
import { releaseKeyIn } from './scripts/sign-release.mjs';

const readConfigFile = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
const configDir = resolve(process.env.MULTISCALE_CONFIG_DIR || join(import.meta.dirname, '../config'));
const git = (command: string, fallback: string) => {
  try {
    return execSync(`git ${command}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return fallback;
  }
};
// The commit's first seven characters rather than git's abbreviation, which grows with the clone's objects: the MacApp
// step builds a commit again, in another clone and later, to compare byte for byte with GitHub Actions' build of it.
const version = `${(JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8')) as { version: string }).version}-${git('rev-parse HEAD', 'dev').slice(0, 7)}`;
const build = Number(git('log -1 --format=%ct', '0'));
// Every commit the build's commit has behind it, not only first parents: main takes fast-forward pushes and local merges,
// so a first parent needn't be main's previous tip, and that count could drop. With force-push off, this one only grows
// as main moves on. The same in any full clone of the commit, as the MacApp step's rebuild needs. A shallow clone would
// count only what it holds, so it counts nothing, and the server's update gate reads 0 as the oldest build.
const release = git('rev-parse --is-shallow-repository', 'true') === 'false' ? Number(git('rev-list --count HEAD', '0')) : 0;
const appConfig = loadAppConfig(process.env.ENV, readConfigFile, configDir, process.env.LOCAL_API_URL);
// The Mac app built for this environment and backend, as electron-compile.mjs builds it. Its name and scheme don't
// depend on the bundle id, which only the Mac build reads.
const mac = macBuild(appConfig, appIdentity(appConfig.env));
const shell = shellHashes(import.meta.dirname, mac);
// The repo's own retention policy, not the config folder's: it's the same for everyone who builds this code. RETENTION
// takes another environment's block for a build that talks to this one's backend, so CI can run the suites staging
// runs with staging's minutes rather than local's years.
const retention: Retention = loadRetention(process.env.RETENTION || appConfig.env, { read: (path) => readFileSync(path, 'utf8'), parse });
const privacyUrl = loadPrivacyUrl(readConfigFile, configDir);
const config = { ...appConfig, version, build, release, shell, settings: forEnv(appConfig.env), retention, ...(privacyUrl ? { privacyUrl } : {}) };
// The public half of the key releases are signed with (docs/releasing.md, The release keys). Without it the apps take no
// updates.
const releaseKey = releaseKeyIn(configDir, config.env);

const openSource = licensesPlugins(import.meta.dirname);

export default defineConfig({
  plugins: [
    react(),
    {
      // Read by the native code: the bundle shipped inside each app says which key and which native code updates must match.
      name: 'version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version, build, shell, ...(releaseKey ? { releaseKey } : {}) }) });
      },
    },
    {
      // The page the iPhone app loads (PageRouter in BridgeViewController.swift): this one, with the Mac app's content
      // security policy for this build's backend as a meta tag, since nothing on the phone sends it as a header. The web
      // app's host and the Mac app send theirs as headers, so their page stays as it is. After Vite writes index.html.
      name: 'ios-page',
      enforce: 'post',
      generateBundle(_, bundle) {
        const page = bundle['index.html'];
        const html = page?.type === 'asset' && typeof page.source === 'string' ? page.source : '';
        if (!html.includes('<head>')) throw new Error('The build has no index.html with a <head> for the iPhone page');
        const meta = `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(mac.backendOrigins)}" />`;
        this.emitFile({ type: 'asset', fileName: 'ios.html', source: html.replace('<head>', `<head>\n    ${meta}`) });
      },
    },
    openSource.page,
  ],
  // ENV picks the backend this build talks to, local (the default), staging or prod, and its retention block, unless
  // RETENTION names another. LOCAL_API_URL picks a local stack.
  define: { __APP_CONFIG__: JSON.stringify(config) },
  // This checkout's own config, even when node_modules is another checkout's, as the older one in make test-compat is.
  resolve: { alias: { '@multiscale/config': join(import.meta.dirname, '../config/app.gen.ts') } },
  // From the root, so the web app's /auth/callback page loads the same files as its home page. Electron's app scheme and
  // capacitor:// on iPhone serve the bundle at their root too.
  base: '/',
  build: { outDir: 'dist', sourcemap: true },
  // The OPFS database worker (platform/opfs.worker.ts) is a module, as SQLite's WebAssembly build is.
  worker: { format: 'es', plugins: () => [openSource.worker] },
  // As SQLite's WebAssembly build asks. Only the worker imports it, so prebundling would find it late and reload the page.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  // The dev server the browser tests start doesn't watch the files: an edit saved while a run goes on would reach the
  // pages of the tests in flight as a hot update, leaving them on two copies of a module, such as the navigation's.
  ...(process.env.E2E_DEV_SERVER ? { server: { watch: null } } : {}),
  // Dependencies prebundled for the dev server stay in this checkout rather than node_modules/.vite. Checkouts that link
  // to another's node_modules, as agents' do, would otherwise rewrite one shared copy, and each rewrite reloads the other
  // dev servers' pages, mid-test.
  cacheDir: '.vite',
});
