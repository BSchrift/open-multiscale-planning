// The Mac app taking updates over the air, on a copy of this build that has a release key and a feed: the app carries this
// bundle, downloads this one as a newer build and runs it, and from it takes the next. Each is the real app: its page
// checks the feed and downloads, its main process checks the signature and every file, and a launch picks the newest.

import { generateKeyPairSync } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { pastSetup } from '../../e2e/setup';
import { packRelease, publicKeyOf } from '../../scripts/sign-release.mjs';

const ROOT = join(import.meta.dirname, '../..');
const KEYCHAIN = process.platform === 'linux' ? ['-r', join(import.meta.dirname, 'linux-keychain.cjs')] : [];
const FEED = 'https://release.example.test';
const KEY = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

let scratch: string;
let app: ElectronApplication | undefined;

test.beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'multiscale-updates-'));
});
test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(scratch, { recursive: true, force: true });
});

const scripts = (dist: string) => readdirSync(join(dist, 'assets')).filter((file) => file.endsWith('.js')).map((file) => join(dist, 'assets', file));

/** This build again as the build numbered, with the feed and the key only a deployed environment's builds have. */
function bundle(build: number, to = join(scratch, `bundle-${build}`)): string {
  cpSync(join(ROOT, 'dist'), to, { recursive: true });
  const file = join(to, 'version.json');
  const info = JSON.parse(readFileSync(file, 'utf8')) as { build: number };
  writeFileSync(file, JSON.stringify({ ...info, build, releaseKey: publicKeyOf(KEY) }));
  let changed = 0;
  for (const script of scripts(to)) {
    const code = readFileSync(script, 'utf8');
    const next = code.replaceAll('authClientId:`local-client`,', () => (changed++, `authClientId:\`local-client\`,releaseUrl:\`${FEED}\`,`)).replaceAll(`build:${info.build}`, `build:${build}`);
    if (next !== code) writeFileSync(script, next);
  }
  expect(changed, "the page's config, which Vite writes into it").toBeGreaterThan(0);
  return to;
}

/** The app with the bundle inside it, as it's installed. */
function install(build: number): string {
  const root = join(scratch, 'app');
  cpSync(join(ROOT, 'dist-electron'), join(root, 'dist-electron'), { recursive: true });
  cpSync(join(ROOT, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
  bundle(build, join(root, 'dist'));
  return root;
}

/** Opens the app with a release out, and says which build its page is. */
async function open(root: string, release: string) {
  const data = join(scratch, 'data');
  app = await electron.launch({
    args: [...KEYCHAIN, root, `--user-data-dir=${data}`, '--use-mock-keychain'],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    // The content security policy of a local build lets the page reach no feed.
    bypassCSP: true,
  });
  const { release: signed, files } = packRelease(release, KEY) as { release: string; files: { sha256: string; from: string }[] };
  await app.context().route(`${FEED}/**`, (route) => {
    const name = route.request().url().slice(`${FEED}/`.length);
    const file = files.find(({ sha256 }) => name === `files/${sha256}`);
    return name === 'desktop/release.json' ? route.fulfill({ body: signed, headers: { 'access-control-allow-origin': '*' } }) : file ? route.fulfill({ body: readFileSync(file.from), headers: { 'access-control-allow-origin': '*' } }) : route.abort();
  });
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.getElementById('root')?.childElementCount);
  return { page, build: await page.evaluate(async () => ((await (await fetch('/version.json')).json()) as { build: number }).build) };
}

test('an app takes an update from its feed by itself, runs it from the next launch, and from there takes the next', async () => {
  const root = install(100);
  const [second, third] = [bundle(200), bundle(300)];
  let { page, build } = await open(root, second);
  expect(build).toBe(100);
  await pastSetup(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  // Ten seconds after it starts, with nothing pressed.
  const ready = 'An update is ready. It starts the next time Multiscale opens.';
  await expect(page.getByText(ready)).toBeVisible({ timeout: 30_000 });
  await app!.close();

  ({ page, build } = await open(root, third));
  expect(build).toBe(200);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText(ready)).toBeVisible({ timeout: 30_000 });
  await app!.close();

  ({ build } = await open(root, third));
  expect(build).toBe(300);
});

test('an app whose updater is missing from its bundle takes the update with its other copy', async () => {
  const root = install(100);
  // The page asks for the copy it names last, and for the first once that fails.
  const copies = scripts(join(root, 'dist')).flatMap((script) => [...readFileSync(script, 'utf8').matchAll(/import\(`\.\/(updates-[\w-]+\.js)`\)/g)].map((m) => m[1]!));
  expect(copies).toHaveLength(2);
  rmSync(join(root, 'dist/assets', copies[1]!));
  await open(root, bundle(200));
  await expect.poll(() => existsSync(join(scratch, 'data/web/200/index.html')), { timeout: 30_000 }).toBe(true);
});
