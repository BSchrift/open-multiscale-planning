// licenses.json, which Settings > Open source licenses shows: other people's code in the web, Mac and iPhone apps and
// the server, each with its license. Made with every build, from what the build holds.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin, Rolldown } from 'vite';
import { ELECTRON_PACKAGES } from './shell-hash.ts';

export interface Licenses {
  groups: { name: string; packages: { name: string; version?: string; license: string; text: number }[] }[];
  /** Each license once, as many packages share one. */
  texts: string[];
}

const LICENSES: readonly [name: string, words: RegExp][] = [
  ['Apache 2.0', /Apache License,?\s+Version 2\.0/i],
  ['MIT', /obtaining a copy of this software/i],
  ['BSD', /Redistribution and use in source and binary forms/i],
  ['ISC', /Permission to use, copy, modify, and(\/or)? distribute this software for any purpose with or without fee is hereby granted, provided/i],
  ['0BSD', /Permission to use, copy, modify, and(\/or)? distribute this software for any purpose with or without fee is hereby granted\./i],
  ['Blue Oak 1.0.0', /Blue Oak Model License/i],
  ['SIL Open Font License 1.1', /SIL Open Font License/i],
  ['public domain', /in the public domain/i],
];

/** The license or licenses an unwrapped text gives, by its words: a package's metadata can leave out one it holds. */
export function licenseName(text: string): string | null {
  const names = LICENSES.filter(([, words]) => words.test(text)).map(([name]) => name);
  if (names.length === 0) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
  return list[0]!.toUpperCase() + list.slice(1);
}

/** The text with its paragraphs' lines joined, so it wraps at any width. A line that stops short, as a heading does, ends there. */
export function unwrapped(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n').map((line) => line.trim().replace(/^[-=]{3,}$/, ''));
  const starts = /^([*•-]|\(?\w{1,3}[.)] |Copyright\b|$)/;
  return lines.reduce((sofar, line, i) => sofar + ((lines[i - 1]?.length ?? 0) < 45 || starts.test(line) ? '\n' : ' ') + line, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** The package a bundled file is from, as its folder. */
const packageFolder = (path: string) => path.match(/^(.*\bnode_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];

/** Everything shipped, given the folders of the packages in the web app, which is each app's page. root: the frontend folder. */
export function licenses(root: string, web: Iterable<string>): Licenses {
  const texts: string[] = [];
  const listed = new Set<string>();
  const entry = (name: string, version: string | undefined, original: string) => {
    listed.add(name);
    const text = unwrapped(original);
    const license = licenseName(text);
    if (!license) throw new Error(`${name} has a license scripts/licenses.ts doesn't know. Add it to LICENSES there.`);
    if (!texts.includes(text)) texts.push(text);
    return { name, ...(version ? { version } : {}), license, text: texts.indexOf(text) };
  };
  // A package's own files, then frontend/licenses, for what they leave out and for code that isn't installed here.
  const licenseOf = (name: string, folder?: string) => {
    const own = folder ? readdirSync(folder).filter((file) => /^(licen[cs]e|copying|notice)/i.test(file)).sort().map((file) => join(folder, file)) : [];
    const files = [...own, join(root, 'licenses', `${name}.txt`)].filter((file) => existsSync(file));
    if (files.length === 0) throw new Error(`${name} has no license file. Add its license as frontend/licenses/${name}.txt.`);
    return files.map((file) => readFileSync(file, 'utf8').trim()).join('\n\n');
  };
  const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);
  const fromFolders = (folders: Iterable<string>) =>
    [...new Set(folders)]
      // One listed for a build that no longer has it.
      .filter((folder) => existsSync(join(folder, 'package.json')))
      .map((folder) => ({ folder, ...(JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { name: string; version: string }) }))
      .filter(({ name }) => !listed.has(name))
      .sort(byName)
      .map(({ folder, name, version }) => entry(name, version, licenseOf(name, folder)));
  const installed = (name: string) => join(root, 'node_modules', name);

  const everywhere = [entry('SQLite', undefined, licenseOf('SQLite')), ...fromFolders(web)];
  // electron-compile.mjs checks the list against what it bundled. electron-builder is on it, and only builds the app.
  const mac = fromFolders([...ELECTRON_PACKAGES].filter((name) => name !== 'electron-builder').map(installed));
  const ios = readFileSync(join(root, 'ios/App/CapApp-SPM/Package.swift'), 'utf8');
  const { pins } = JSON.parse(readFileSync(join(root, 'ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved'), 'utf8')) as {
    pins: { identity: string; state: { version?: string } }[];
  };
  const iphone = [
    // Inside capacitor-swift-pm.
    entry('Apache Cordova', undefined, licenseOf('Apache Cordova')),
    ...fromFolders([...ios.matchAll(/path: "[./]*node_modules\/([^"]+)"/g)].map((match) => installed(match[1]!))),
    ...pins.map((pin) => entry(pin.identity, pin.state.version, licenseOf(pin.identity))),
  ];
  // Written and checked by backend/licenses_test.go.
  const go = JSON.parse(readFileSync(join(root, '../backend/licenses.json'), 'utf8')) as { packages: { name: string; version: string; text: number }[]; texts: string[] };
  const server = go.packages.map((pkg) => entry(pkg.name, pkg.version, go.texts[pkg.text]!));
  return {
    groups: [
      { name: 'Web, Mac and iPhone', packages: everywhere },
      { name: 'Mac', packages: mac },
      { name: 'iPhone', packages: iphone.sort(byName) },
      { name: 'Server', packages: server },
    ],
    texts,
  };
}

/** Writes licenses.json into the web build. worker is for its workers' builds, which run first and on their own. */
export function licensesPlugins(root: string): { page: Plugin; worker: Plugin } {
  const folders = new Set<string>();
  const collect = (bundle: Rolldown.OutputBundle) => {
    const files = Object.values(bundle).flatMap((file) => (file.type === 'chunk' ? Object.keys(file.modules) : file.originalFileNames.map((name) => join(root, name))));
    for (const file of files) {
      const folder = packageFolder(file);
      if (folder) folders.add(folder);
    }
  };
  return {
    worker: {
      name: 'licenses-worker',
      generateBundle(_, bundle) {
        collect(bundle);
      },
    },
    page: {
      name: 'licenses-json',
      // The dev server bundles nothing, so its page lists the packages the app names itself.
      configureServer(server) {
        const { dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
        const web = Object.keys(dependencies).filter((name) => !name.startsWith('@multiscale/') && !ELECTRON_PACKAGES.has(name));
        server.middlewares.use('/licenses.json', (_, response) => {
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify(licenses(root, web.map((name) => join(root, 'node_modules', name)))));
        });
      },
      generateBundle(_, bundle) {
        collect(bundle);
        this.emitFile({ type: 'asset', fileName: 'licenses.json', source: JSON.stringify(licenses(root, folders)) });
      },
    },
  };
}
