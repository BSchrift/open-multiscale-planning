// Which changed files under frontend/src reach the iPhone's native code, for CI's iPhone jobs (scripts/ci-changes.sh).
// See "When the iPhone tests run" in docs/testing.md. Usage:
//   printf '%s\n' frontend/src/core/db.ts | node frontend/scripts/native-reach.mjs
// The boundary is frontend/scripts/native-boundary.txt. A changed file reaches it when it's listed there, or when a file
// listed under [with imports] imports it at run time, directly or through other files. Type-only imports are left out,
// as the build leaves them out. The import graph is esbuild's, from the iPhone app's entry and the files listed, as
// the iPhone build bundles them, without node_modules: packages are outside the repo, and a package bump changes
// package-lock.json, which runs the iPhone jobs by itself.
// Prints the first changed path that reaches the boundary, a tab, and how; prints nothing when none does.

import { build } from 'esbuild';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const frontend = resolve(import.meta.dirname, '..');
const repo = dirname(frontend);
const BOUNDARY = 'frontend/scripts/native-boundary.txt';

/** The boundary's lists, as paths from the repo's root. Only the tests read [not on the iPhone]. */
export function readBoundary(text = readFileSync(join(repo, BOUNDARY), 'utf8')) {
  const lists = { 'with imports': [], 'file only': [], 'not on the iPhone': [] };
  let list = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const section = /^\[(.+)\]$/.exec(line);
    if (section) {
      if (!(section[1] in lists)) throw new Error(`${BOUNDARY}: no list called [${section[1]}]`);
      list = lists[section[1]];
    } else if (!list) {
      throw new Error(`${BOUNDARY}: ${line} comes before a list's name`);
    } else {
      list.push(line);
    }
  }
  return { withImports: lists['with imports'], fileOnly: lists['file only'], notOnIphone: lists['not on the iPhone'] };
}

/** Every file in the iPhone app's bundle and the native checks', with the repo's files each imports at run time. */
export async function importGraph(entries) {
  const result = await build({
    absWorkingDir: frontend,
    entryPoints: entries.map((path) => join(repo, path)),
    bundle: true,
    write: false,
    metafile: true,
    outdir: 'native-reach',
    format: 'esm',
    splitting: true,
    platform: 'browser',
    logLevel: 'silent',
    alias: { '@multiscale/config': join(repo, 'config/app.gen.ts') },
    plugins: [
      {
        name: 'repo-files-only',
        setup(b) {
          // Packages, assets by URL (?url, url() in CSS) and anything else outside the repo's source stay out.
          b.onResolve({ filter: /.*/ }, (args) => {
            if (args.kind === 'url-token' || args.path.includes('?')) return { path: args.path, external: true };
            if (args.kind === 'entry-point' || args.path.startsWith('.') || args.path === '@multiscale/config') return undefined;
            return { path: args.path, external: true };
          });
        },
      },
    ],
  });
  const graph = new Map();
  for (const [input, { imports }] of Object.entries(result.metafile.inputs)) {
    const from = fromRepo(input);
    graph.set(from, imports.filter((i) => !i.external).map((i) => fromRepo(i.path)));
  }
  return graph;
}

const fromRepo = (path) => relative(repo, resolve(frontend, path)).replace(/\\/g, '/');

/** The first changed path that reaches the boundary, and how, or null. */
export async function reach(changed) {
  const { withImports, fileOnly } = readBoundary();
  for (const path of changed) {
    if (withImports.includes(path) || fileOnly.includes(path)) return { path, how: `which ${BOUNDARY} lists` };
  }
  const code = (path) => /\.(m?[jt]sx?)$/.test(path) && existsSync(join(repo, path));
  const graph = await importGraph(['frontend/src/main.tsx', ...withImports.filter(code)]);
  // Breadth first from each listed file, so the chain given is a shortest one.
  const via = new Map();
  for (const start of withImports) {
    if (!graph.has(start) || via.has(start)) continue;
    via.set(start, null);
    const queue = [start];
    while (queue.length) {
      const file = queue.shift();
      for (const next of graph.get(file) ?? []) {
        if (via.has(next)) continue;
        via.set(next, file);
        queue.push(next);
      }
    }
  }
  for (const path of changed) {
    if (!via.has(path)) continue;
    const chain = [];
    for (let file = via.get(path); file; file = via.get(file)) chain.unshift(file);
    const [listed, ...between] = chain;
    return { path, how: `which ${listed} imports${between.length ? `, through ${between.join(', ')}` : ''} (${BOUNDARY})` };
  }
  return null;
}

if (import.meta.main) {
  const changed = readFileSync(0, 'utf8').split('\n').filter(Boolean);
  const found = await reach(changed);
  if (found) console.log(`${found.path}\t${found.how}`);
}
