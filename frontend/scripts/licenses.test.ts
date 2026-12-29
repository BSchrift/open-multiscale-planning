import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { licenseName, licenses, unwrapped } from './licenses';
import { ELECTRON_PACKAGES } from './shell-hash';

const root = join(import.meta.dirname, '..');
const installed = (name: string) => join(root, 'node_modules', name);
const all = licenses(root, ['react', '@capacitor/app', '@fontsource-variable/instrument-sans', '@sqlite.org/sqlite-wasm'].map(installed));
const group = (name: string) => all.groups.find((g) => g.name === name)!.packages;
const named = (name: string) => all.groups.flatMap((g) => g.packages).filter((p) => p.name === name);

const made: string[] = [];
afterEach(() => made.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A folder holding a package with these files. */
function packageWith(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'licenses-'));
  made.push(dir);
  const folder = join(dir, 'node_modules/leftpad');
  for (const [path, text] of Object.entries({ 'package.json': '{"name":"leftpad","version":"1.0.0"}', ...files })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return folder;
}

describe('licenses', () => {
  it('lists what each app and the server hold, each with its license', () => {
    expect(all.groups.map((g) => g.name)).toEqual(['Web, Mac and iPhone', 'Mac', 'iPhone', 'Server']);
    for (const { name, license, text } of all.groups.flatMap((g) => g.packages)) {
      expect(license, name).toBeTruthy();
      expect(all.texts[text]!.length, name).toBeGreaterThan(200);
    }
    const names = all.groups.flatMap((g) => g.packages.map((p) => p.name));
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });

  it('says SQLite is in the public domain and gives the font its own license', () => {
    expect(group('Web, Mac and iPhone')[0]).toMatchObject({ name: 'SQLite', license: 'Public domain' });
    expect(named('@fontsource-variable/instrument-sans')).toMatchObject([{ license: 'SIL Open Font License 1.1' }]);
    expect(named('react')).toMatchObject([{ license: 'MIT', version: (JSON.parse(readFileSync(join(installed('react'), 'package.json'), 'utf8')) as { version: string }).version }]);
  });

  it("lists every package in the Mac app's main process, and not what only builds it", () => {
    const names = group('Mac').map((p) => p.name);
    for (const key of ELECTRON_PACKAGES) if (key !== 'electron-builder') expect(names, key).toContain(key.split('node_modules/').at(-1));
    expect(named('electron-builder')).toEqual([]);
    // Chromium's own list is too long for the page, and ships inside the app.
    expect(all.texts[named('electron')[0]!.text]).toContain('Contents/Resources/LICENSES.chromium.html');
  });

  it("lists the iPhone app's Swift packages and plugins", () => {
    const { pins } = JSON.parse(readFileSync(join(root, 'ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved'), 'utf8')) as { pins: { identity: string; state: { version: string } }[] };
    expect(pins.length).toBeGreaterThan(0);
    for (const pin of pins) expect(group('iPhone')).toContainEqual(expect.objectContaining({ name: pin.identity, version: pin.state.version }));
    expect(group('iPhone').map((p) => p.name)).toContain('@capacitor-community/sqlite');
    // In the web app too, which every app holds.
    expect(group('iPhone').map((p) => p.name)).not.toContain('@capacitor/app');
  });

  it('lists what the server is built from', () => {
    const names = group('Server').map((p) => p.name);
    for (const name of ['Go', 'github.com/aws/aws-lambda-go', 'golang.org/x/oauth2']) expect(names).toContain(name);
  });

  it('stops the build for a package with no license, or one it cannot name', () => {
    expect(() => licenses(root, [packageWith({})])).toThrow('Add its license as frontend/licenses/leftpad.txt');
    expect(() => licenses(root, [packageWith({ LICENSE: 'All rights reserved.' })])).toThrow("leftpad has a license scripts/licenses.ts doesn't know");
    expect(licenses(root, [packageWith({ 'license.md': 'Redistribution and use in source and binary forms, with or without modification, are permitted.' })]).groups[0]!.packages).toContainEqual(
      expect.objectContaining({ name: 'leftpad', version: '1.0.0', license: 'BSD' }),
    );
  });
});

it('names a license by its words, and each one in a text with several', () => {
  const fee = 'Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted';
  expect(licenseName(`${fee}.`)).toBe('0BSD');
  expect(licenseName(`${fee}, provided that the above copyright notice appears`)).toBe('ISC');
  // The font's license has much of MIT's wording.
  expect(licenseName('SIL OPEN FONT LICENSE Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software')).toBe('SIL Open Font License 1.1');
  expect(licenseName('Apache License Version 2.0. SQLite is in the public domain. Any person obtaining a copy of this software')).toBe('Apache 2.0, MIT and public domain');
  expect(licenseName('Ask first.')).toBeNull();
});

it("joins a license's lines into paragraphs, leaving its headings and lists", () => {
  const long = 'Redistribution and use in source and binary forms, with or without';
  expect(unwrapped(`MIT License\r\n\r\nCopyright (c) One\nCopyright (c) Two\n\n   ${long}\n   modification, are permitted provided that the following conditions are met:\n   * First, the notice, and a line as long as this\n     goes on here\n   * Second\n\n\n=======\nTHE END\nof it\n`)).toBe(
    `MIT License\n\nCopyright (c) One\nCopyright (c) Two\n\n${long} modification, are permitted provided that the following conditions are met:\n* First, the notice, and a line as long as this goes on here\n* Second\n\nTHE END\nof it`,
  );
});
