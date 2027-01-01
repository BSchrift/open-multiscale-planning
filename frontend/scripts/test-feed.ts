// A build that takes updates, for the tests of taking one. Only a deployed environment's builds have a feed, and the key
// its releases are signed with, so these give a local build both, as its page and version.json carry them.
//   node scripts/test-feed.ts <the app's web bundle> <folder served> <its address>
// gives a built iPhone app a feed with an update, whose own feed has the next (scripts/test-ios.sh).

import { generateKeyPairSync } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { publicKeyOf, writeRelease } from './sign-release.mjs';

interface Info {
  build: number;
  version: string;
}

export const testKey = (): string => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const infoOf = (dist: string) => JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8')) as Info;

/** Makes a build, or a copy of it at `to`, the build and version named, taking its updates from `feed`. */
export function withFeed(dist: string, { build, version, feed, key }: Info & { feed: string; key: string }, to = dist): string {
  if (to !== dist) cpSync(dist, to, { recursive: true });
  const info = infoOf(to);
  writeFileSync(join(to, 'version.json'), JSON.stringify({ ...info, build, version, releaseKey: publicKeyOf(key) }));
  // The build's config, which Vite writes into the page's scripts as it stands (vite.config.ts).
  const config = `version:\`${info.version}\`,build:${info.build}`;
  const scripts = readdirSync(join(to, 'assets')).filter((file) => file.endsWith('.js')).map((file) => join(to, 'assets', file));
  const holding = scripts.filter((file) => readFileSync(file, 'utf8').includes(config));
  if (!holding.length) throw new Error(`${to} has no config to give a feed: no script holds ${config}`);
  for (const file of holding) writeFileSync(file, readFileSync(file, 'utf8').replaceAll(config, () => `releaseUrl:\`${feed}\`,version:\`${version}\`,build:${build}`));
  // The iPhone's page carries its content security policy, which names what the page may reach.
  const page = join(to, 'ios.html');
  writeFileSync(page, readFileSync(page, 'utf8').replace("connect-src 'self'", `connect-src 'self' ${new URL(feed).origin}`));
  return to;
}

function main([inside, served, address]: string[]) {
  if (!inside || !served || !address) throw new Error('Use: node scripts/test-feed.ts <web bundle> <folder served> <its address>');
  const dist = join(import.meta.dirname, '../dist');
  const key = testKey();
  const { build } = infoOf(dist);
  const scratch = mkdtempSync(join(tmpdir(), 'multiscale-feed-'));
  // Each takes the one after it, from a feed of its own. The last finds none.
  withFeed(inside, { build, version: '0.1.0-inside', feed: `${address}/first`, key });
  const releases = [
    { name: 'first', version: '0.2.0-first', next: 'second' },
    { name: 'second', version: '0.3.0-second', next: 'none' },
  ];
  for (const [n, { name, version, next }] of releases.entries()) {
    const out = join(served, name);
    writeRelease(withFeed(dist, { build: build + n + 1, version, feed: `${address}/${next}`, key }, join(scratch, name)), key, out);
    mkdirSync(join(out, 'iphone'));
    renameSync(join(out, 'release.json'), join(out, 'iphone/release.json'));
  }
  rmSync(scratch, { recursive: true, force: true });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
