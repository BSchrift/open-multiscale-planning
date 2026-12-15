import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { envs } from '@multiscale/config';
import type { Plugin } from 'vite';
import { expect, it, vi } from 'vitest';

it("builds the environment's settings from config/env into the app", async () => {
  vi.stubEnv('ENV', '');
  vi.stubEnv('LOCAL_API_URL', '');
  const { default: viteConfig } = await import('../vite.config');
  expect(JSON.parse(viteConfig.define!.__APP_CONFIG__ as string)).toMatchObject({ env: 'local', settings: envs.local });
});

// git abbreviates a commit to more characters as the clone's objects grow, so a build stamped with git's length changes
// as the repo does. The MacApp step builds a commit again, in another clone, at another time, to match GitHub Actions'.
it("stamps the version with the commit's first seven characters, however long git would abbreviate it", async () => {
  vi.resetModules();
  vi.stubEnv('ENV', '');
  vi.stubEnv('LOCAL_API_URL', '');
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', 'core.abbrev');
  vi.stubEnv('GIT_CONFIG_VALUE_0', '12');
  const { default: viteConfig } = await import('../vite.config');
  const frontend = join(import.meta.dirname, '..');
  const { version } = JSON.parse(readFileSync(join(frontend, 'package.json'), 'utf8')) as { version: string };
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: frontend, encoding: 'utf8' }).trim();
  expect(JSON.parse(viteConfig.define!.__APP_CONFIG__ as string)).toMatchObject({ version: `${version}-${commit.slice(0, 7)}` });
});

// The server's update gate (encrypted spaces) compares builds by this number, so it has to say which code a build holds:
// its commit's place on main. A later main commit is always higher; a build of an older commit, as when a run is started
// by hand on one, is lower, as its code is. The same commit counts the same in any full clone, as the MacApp step's
// rebuild needs. A shallow clone can't count, so it numbers the build 0, which the gate reads as the oldest.
it("numbers the build by its commit's place on main, or 0 in a clone too shallow to count", async () => {
  vi.resetModules();
  vi.stubEnv('ENV', '');
  vi.stubEnv('LOCAL_API_URL', '');
  const { default: viteConfig } = await import('../vite.config');
  const frontend = join(import.meta.dirname, '..');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: frontend, encoding: 'utf8' }).trim();
  const release = git('rev-parse', '--is-shallow-repository') === 'true' ? 0 : Number(git('rev-list', '--count', 'HEAD'));
  expect(JSON.parse(viteConfig.define!.__APP_CONFIG__ as string)).toMatchObject({ release });
});

// An edit saved while the browser tests run would otherwise reach the pages of the tests in flight as a hot update,
// leaving a page on two copies of a module, as when two at the start of a full run failed with "useNav needs a NavProvider".
it("starts the browser tests' dev server without watching the files", async () => {
  vi.resetModules();
  vi.stubEnv('ENV', '');
  vi.stubEnv('LOCAL_API_URL', '');
  vi.stubEnv('E2E_DEV_SERVER', '1');
  const { default: viteConfig } = await import('../vite.config');
  expect(viteConfig.server?.watch).toBeNull();
});

it('has the browser and stack tests start their dev server that way', async () => {
  // The stack's config asks for the local stack it runs against.
  vi.stubEnv('ENV', '');
  vi.stubEnv('LOCAL_API_URL', 'http://localhost:1');
  for (const path of ['../playwright.config', '../e2e/stack/playwright.config']) {
    const { default: tests } = (await import(path)) as { default: { webServer: { env?: Record<string, string> } } };
    expect(tests.webServer.env).toMatchObject({ E2E_DEV_SERVER: '1' });
  }
});

// Nothing on the phone sends the page a header, as CloudFront does for the web app and the main process for the Mac app,
// so the iPhone app loads a copy of the page with the policy as a meta tag, for the backend this build talks to.
it("gives the iPhone app a copy of the page with the Mac app's content security policy for this build's backend", async () => {
  vi.resetModules();
  vi.stubEnv('ENV', '');
  vi.stubEnv('LOCAL_API_URL', 'http://127.0.0.1:4321');
  const { default: viteConfig } = await import('../vite.config');
  const { contentSecurityPolicy } = await import('../electron/security');
  const plugin = viteConfig.plugins!.flat().find((p) => p && typeof p === 'object' && 'name' in p && p.name === 'ios-page') as Plugin;
  const page = '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <script type="module" src="/assets/index.js"></script>\n  </head>\n</html>\n';
  const emitted: unknown[] = [];
  const generate = plugin.generateBundle as (this: unknown, options: unknown, bundle: Record<string, unknown>) => void;
  generate.call({ emitFile: (file: unknown) => emitted.push(file) }, {}, { 'index.html': { type: 'asset', fileName: 'index.html', source: page } });
  const policy = contentSecurityPolicy(['http://127.0.0.1:4321']);
  expect(policy).toContain("connect-src 'self' http://127.0.0.1:4321");
  expect(emitted).toEqual([
    {
      type: 'asset',
      fileName: 'ios.html',
      source: page.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`),
    },
  ]);
});
