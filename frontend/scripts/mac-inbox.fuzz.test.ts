// Property tests for the readers the release pipeline checks an inbox build with: the zip the Mac app updates itself
// from, app.asar, property lists, the inbox manifest and notarytool's history, and MAC_BUILD_CONFIG. Whatever bytes or
// text they're given, each returns what's really there or throws an Error of its own, in bounded time and memory.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { asar, file, zipOf } from './fake-mac-build';
import type { Entry } from './fake-mac-build';
import { inboxBuildFor, notarizations, parsePlist, readAsar, readManifest, readZip, stampLength, unpackConfig, writeManifest, zipProblems } from './mac-inbox';
import type { AppFile } from './mac-inbox';
import { anyText, fc, fuzz, jsonValue, printableId, validInstant } from '../src/test/fuzz';

// Paths. A plain segment is one readZip accepts; the others are what it must refuse, or what a name on disk can be.
const plainSegment = printableId(12).filter((s) => !/[/\\]/.test(s) && s !== '.' && s !== '..');
const segment = fc.oneof(
  { weight: 4, arbitrary: plainSegment },
  { weight: 1, arbitrary: fc.constantFrom('', '.', '..', 'a\\b', 'a/b', 'a\0b', '\x01', '__proto__', 'é', 'é') },
);
const pathOf = (part: fc.Arbitrary<string>) => fc.array(part, { minLength: 1, maxLength: 4 }).map((parts) => parts.join('/'));
const mode = fc.integer({ min: 0, max: 0o7777 });
/** Whether a link at path to target resolves outside the app's folder, as POSIX reads it. */
const leaves = (path: string, target: string) => {
  const to = posix.normalize(posix.join(posix.dirname(path), target));
  return target.startsWith('/') || to === '..' || to.startsWith('../');
};
const insideTarget = (path: string) =>
  fc
    .array(fc.constantFrom('.', 'x', 'Contents', '..'), { maxLength: 4 })
    .map((parts) => parts.join('/'))
    .filter((t) => !leaves(path, t));
const anyTarget = fc
  .tuple(fc.boolean(), fc.array(fc.constantFrom('..', '.', '', 'x', 'Contents'), { maxLength: 4 }))
  .map(([absolute, parts]) => (absolute ? '/' : '') + parts.join('/'));

const entryAt = (path: string, target: (path: string) => fc.Arbitrary<string>): fc.Arbitrary<Entry> =>
  fc.oneof(
    fc.tuple(mode, fc.uint8Array({ maxLength: 64 })).map(([m, data]): Entry => ({ type: 'file', mode: m, data: Buffer.from(data) })),
    mode.map((m): Entry => ({ type: 'dir', mode: m, data: Buffer.alloc(0) })),
    fc.tuple(mode, target(path)).map(([m, t]): Entry => ({ type: 'link', mode: m, data: Buffer.from(t) })),
  );
/** Up to six entries at unique paths. A zip lists paths flat, so both a and a/b may be there. */
const treeOf = (part: fc.Arbitrary<string>, target: (path: string) => fc.Arbitrary<string>) =>
  fc
    .uniqueArray(pathOf(part), { minLength: 1, maxLength: 6 })
    .chain((paths) => fc.tuple(...(paths.map((p) => entryAt(p, target).map((e): [string, Entry] => [p, e])) as [fc.Arbitrary<[string, Entry]>])));

// The byte flips, 32-bit overwrites, cuts and appends of the code signature properties, at a zip's fields.
type Mutation =
  | { kind: 'flip'; at: number; x: number }
  | { kind: 'u32'; at: number; value: number | 'len' | 'len-1'; le: boolean }
  | { kind: 'cut'; at: number }
  | { kind: 'extend'; bytes: Uint8Array };

const mutations = (fields: number[]) =>
  fc.array(
    fc.oneof(
      fc.record({ kind: fc.constant('flip' as const), at: fc.oneof(fc.constantFrom(...fields), fc.nat()), x: fc.integer({ min: 1, max: 255 }) }),
      fc.record({
        kind: fc.constant('u32' as const),
        at: fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...fields) }, { weight: 1, arbitrary: fc.nat() }),
        value: fc.oneof(fc.constantFrom<number | 'len' | 'len-1'>(0, 1, 7, 8, 0x7fffffff, 0xffffffff, 'len', 'len-1'), fc.nat()),
        le: fc.boolean(),
      }),
      fc.record({ kind: fc.constant('cut' as const), at: fc.nat() }),
      fc.record({ kind: fc.constant('extend' as const), bytes: fc.uint8Array({ minLength: 1, maxLength: 64 }) }),
    ),
    { maxLength: 4 },
  );

function mutate(seed: Buffer, changes: Mutation[]): Buffer {
  let b = Buffer.from(seed);
  for (const change of changes) {
    if (change.kind === 'extend') b = Buffer.concat([b, change.bytes]);
    else if (b.length === 0) continue;
    else if (change.kind === 'flip') b[change.at % b.length]! ^= change.x;
    else if (change.kind === 'cut') b = b.subarray(0, change.at % b.length);
    else if (b.length >= 4) {
      const value = change.value === 'len' ? b.length : change.value === 'len-1' ? b.length - 1 : change.value;
      const at = change.at % (b.length - 3);
      if (change.le) b.writeUInt32LE(value >>> 0, at);
      else b.writeUInt32BE(value >>> 0, at);
    }
  }
  return b;
}

// The end of central directory's fields, and each entry's in the central directory and its local header, with the
// first byte of each name and of each entry's data.
function zipFields(zip: Buffer): number[] {
  const eocd = zip.length - 22;
  const fields = [8, 10, 12, 16, 20].map((n) => eocd + n);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < zip.readUInt16LE(eocd + 10); i++) {
    const local = zip.readUInt32LE(p + 42);
    fields.push(...[8, 10, 16, 20, 24, 28, 30, 38, 42, 46].map((n) => p + n), ...[6, 8, 14, 18, 22, 26, 30].map((n) => local + n), local + 30 + zip.readUInt16LE(local + 26));
    p += 46 + zip.readUInt16LE(p + 28) + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  return fields;
}

const brokenZip = fc.oneof(
  treeOf(segment, () => anyTarget).chain((tree) => {
    const zip = zipOf(tree);
    return mutations(zipFields(zip)).map((changes) => mutate(zip, changes));
  }),
  fc.uint8Array({ maxLength: 512 }).map((bytes) => Buffer.from(bytes)),
);

/** What readZip returns, or undefined after checking it threw one of its own Errors. */
function readOrRefuse(zip: Buffer): Map<string, AppFile> | undefined {
  try {
    return readZip(zip);
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/^The zip /);
    return undefined;
  }
}

describe('readZip', () => {
  it('reads back the entries of a zip, with their types, modes and contents', () => {
    fuzz(treeOf(plainSegment, () => anyTarget), (tree) => {
      const files = readZip(zipOf(tree));
      expect([...files.keys()].sort()).toEqual(tree.map(([p]) => p).sort());
      for (const [path, entry] of tree) {
        const read = files.get(path)!;
        expect(read.type).toBe(entry.type);
        expect(read.mode).toBe(entry.mode & 0o7777);
        expect(read.data().equals(entry.data)).toBe(true);
      }
    });
  });

  it('refuses any broken zip with its own message, before or while reading an entry', () => {
    fuzz(brokenZip, (zip) => {
      for (const entry of readOrRefuse(zip)?.values() ?? []) {
        try {
          entry.data();
        } catch (error) {
          expect(error).toBeInstanceOf(Error);
          expect((error as Error).message).toMatch(/^The zip /);
        }
      }
    });
  });

  it('accepts only plain relative paths', () => {
    fuzz(brokenZip, (zip) => {
      for (const [path, entry] of readOrRefuse(zip) ?? []) {
        expect(path).not.toBe('');
        expect(path.split('/').some((part) => part === '' || part === '.' || part === '..')).toBe(false);
        expect(path).not.toMatch(/^\/|\\|[\0-\x1f\x7f]/);
        if (entry.type === 'dir') expect(zip.includes(Buffer.from(`${path}/`))).toBe(true);
      }
    });
  });

  it('compares a local header name with its central directory byte for byte', () => {
    fuzz(plainSegment, fc.nat(), fc.integer({ min: 0x80, max: 0xbf }), fc.integer({ min: 1, max: 63 }), (name, at, central, step) => {
      const zip = zipOf([[name, file('x')]]);
      const i = at % name.length;
      // Two different bytes that are each invalid UTF-8 on their own, so both names decode alike.
      zip[30 + i] = 0x80 + ((central - 0x80 + step) % 64);
      zip[zip.readUInt32LE(zip.length - 22 + 16) + 46 + i] = central;
      expect(() => readZip(zip)).toThrow('disagrees with its central directory');
    });
  });

  it('stops inflating an entry at the size it declares', () => {
    fuzz(fc.integer({ min: 1, max: 4096 }), fc.integer({ min: 1, max: 65536 }), fc.integer({ min: 0, max: 255 }), (declared, over, byte) => {
      const zip = zipOf([['a', file(Buffer.alloc(declared + over, byte))]]);
      zip.writeUInt32LE(declared, 22);
      zip.writeUInt32LE(declared, zip.readUInt32LE(zip.length - 22 + 16) + 24);
      const entry = readZip(zip).get('a')!;
      expect(() => entry.data()).toThrow('The zip holds a, which inflates past its size');
    }, { runs: 20 });
  });

  it('refuses a deflated entry that is not deflate, and a small entry that inflates to ten megabytes', () => {
    const notDeflate = zipOf([['a', file('some text, long enough that its deflate stream is longer than what replaces it')]]);
    Buffer.from('not deflate').copy(notDeflate, 30 + 'a'.length);
    expect(() => readOrRefuse(notDeflate)?.get('a')?.data()).toThrow(/^The zip /);
    const bomb = zipOf([['a', file(Buffer.alloc(10_000_000))]]);
    bomb.writeUInt32LE(10, 22);
    bomb.writeUInt32LE(10, bomb.readUInt32LE(bomb.length - 22 + 16) + 24);
    expect(() => readZip(bomb).get('a')!.data()).toThrow('inflates past its size');
  });

  it('refuses a local name that disagrees only in an invalid byte', () => {
    const zip = zipOf([['ab', file('x')]]);
    zip[31] = 0x81;
    zip[zip.readUInt32LE(zip.length - 22 + 16) + 47] = 0x80;
    expect(() => readZip(zip)).toThrow('disagrees with its central directory');
  });
});

describe('readAsar', () => {
  const PROTOTYPE_NAMES = new Set(Object.getOwnPropertyNames(Object.prototype));
  // asar() builds its header with ??=, so a prototype's name there would write onto Object.prototype.
  const asarSegment = plainSegment.filter((s) => !PROTOTYPE_NAMES.has(s));
  // No path is a folder of another: asar() can't write both a and a/b.
  const asarFiles = fc
    .uniqueArray(fc.tuple(pathOf(asarSegment), fc.option(fc.uint8Array({ maxLength: 64 }), { nil: null })), { selector: ([p]) => p, minLength: 1, maxLength: 8 })
    .filter((files) => files.every(([p]) => files.every(([q]) => !q.startsWith(`${p}/`))));

  /** An asar archive as fake-mac-build's asar() writes one, with this header and these contents. */
  function asarWith(header: string, contents = Buffer.alloc(64, 7)): Buffer {
    const u32 = (n: number) => Buffer.from(new Uint32Array([n]).buffer);
    const json = Buffer.from(header);
    const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4)]);
    const pickle = Buffer.concat([u32(4 + padded.length), u32(json.length), padded]);
    return Buffer.concat([u32(4), u32(pickle.length), pickle, contents]);
  }

  const sizeish = fc.oneof(fc.nat({ max: 80 }), fc.constantFrom<unknown>(-1, 1.5, 2 ** 53, 1e21, 1_000_000, '0', '-8', null), jsonValue);
  const offsetish = fc.oneof(fc.nat({ max: 80 }).map(String), fc.constantFrom<unknown>('-8', '0x10', ' 1', '1e3', '', 5, null, '9007199254740993'), jsonValue);
  const nodeName = fc.oneof({ weight: 4, arbitrary: plainSegment }, { weight: 1, arbitrary: fc.constantFrom('', '.', '..', 'a/b', '__proto__', 'constructor') });
  const asarNode: fc.Arbitrary<unknown> = fc.letrec<{ node: unknown }>((tie) => ({
    node: fc.oneof(
      { maxDepth: 3, depthSize: 'small' },
      fc.record({ size: sizeish, offset: offsetish }, { requiredKeys: [] }),
      fc.record({ size: sizeish, unpacked: fc.constant(true) }, { requiredKeys: ['unpacked'] }),
      fc.record({ link: fc.oneof(plainSegment, jsonValue) }),
      fc.record({ files: fc.oneof(fc.dictionary(nodeName, tie('node'), { maxKeys: 4 }), fc.constantFrom<unknown>(null, 0, 'x', [])) }),
      jsonValue,
    ),
  })).node;
  const header = fc.oneof(
    jsonValue,
    fc.dictionary(nodeName, asarNode, { maxKeys: 4 }).map((files) => ({ files })),
    fc.constantFrom<unknown>({ files: { a: { files: { b: { size: 1, offset: '0' } } }, 'a/b': { size: 1, offset: '0' } } }),
  );

  it('reads back the files of an archive, packed and unpacked', () => {
    fuzz(asarFiles, (files) => {
      const archive = readAsar(asar(Object.fromEntries(files.map(([p, d]) => [p, d && Buffer.from(d)]))));
      expect(archive.entries.map((e) => e.path).sort()).toEqual(files.map(([p]) => p).sort());
      for (const [path, data] of files) {
        const entry = archive.entries.find((e) => e.path === path)!;
        expect(entry.unpacked).toBe(data === null);
        if (data) expect(archive.contents(entry).equals(Buffer.from(data))).toBe(true);
      }
    });
  });

  it('refuses a header of any other shape with its own message, or reads only entries that fit', () => {
    fuzz(header, (h) => {
      const data = asarWith(JSON.stringify(h) ?? 'null');
      let archive: ReturnType<typeof readAsar>;
      try {
        archive = readAsar(data);
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/^app\.asar /);
        return;
      }
      const base = 8 + data.readUInt32LE(4);
      for (const e of archive.entries) {
        expect(Number.isSafeInteger(e.size) && e.size >= 0).toBe(true);
        expect(e.path.split('/').some((part) => part === '' || part === '.' || part === '..')).toBe(false);
        if (e.unpacked || e.link) continue;
        expect(Number.isSafeInteger(e.offset) && e.offset >= 0).toBe(true);
        expect(base + e.offset + e.size).toBeLessThanOrEqual(data.length);
        expect(archive.contents(e).length).toBe(e.size);
      }
      expect(new Set(archive.entries.map((e) => e.path)).size).toBe(archive.entries.length);
    });
  });

  it('refuses null entries, bad sizes and offsets, and names that are not plain', () => {
    for (const files of [{ a: null }, { a: { size: -1, offset: '0' } }, { a: { size: 1, offset: '-8' } }, { a: { files: { b: { size: 1, offset: '0' } } }, 'a/b': { size: 1, offset: '0' } }, { '..': { size: 1, offset: '0' } }]) {
      expect(() => readAsar(asarWith(JSON.stringify({ files })))).toThrow(/^app\.asar /);
    }
    for (const files of [{ a: { size: 0, unpacked: true } }, { a: { size: 1_000_000, unpacked: true } }, { a: { link: 'b' } }]) {
      expect(readAsar(asarWith(JSON.stringify({ files }))).entries).toHaveLength(1);
    }
  });
});

describe('parsePlist', () => {
  type Value = string | number | boolean | Buffer | Value[] | { dict: [string, Value][] };
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const toPlist = (v: Value): string =>
    typeof v === 'string' ? `<string>${escape(v)}</string>`
      : typeof v === 'number' ? `<integer>${v}</integer>`
        : typeof v === 'boolean' ? (v ? '<true/>' : '<false/>')
          : Buffer.isBuffer(v) ? `<data>${v.toString('base64')}</data>`
            : Array.isArray(v) ? `<array>${v.map(toPlist).join('')}</array>`
              : `<dict>${v.dict.map(([k, x]) => `<key>${escape(k)}</key>${toPlist(x)}`).join('')}</dict>`;
  const document = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${body}\n</plist>\n`;
  /** The value parsePlist should give: dicts with no prototype, so every key is their own. */
  const expected = (v: Value): unknown =>
    typeof v !== 'object' || Buffer.isBuffer(v) ? v : Array.isArray(v) ? v.map(expected) : Object.assign(Object.create(null) as object, Object.fromEntries(v.dict.map(([k, x]) => [k, expected(x)])));
  const dicts = (v: unknown): object[] => (v && typeof v === 'object' && !Buffer.isBuffer(v) ? [...(Array.isArray(v) ? [] : [v]), ...Object.values(v).flatMap(dicts)] : []);

  const wellFormed = anyText().filter((s) => Buffer.from(s).toString() === s);
  const key = fc.oneof(wellFormed, fc.constantFrom('__proto__', 'constructor', 'toString', 'CFBundleIdentifier'));
  const value: fc.Arbitrary<Value> = fc.letrec<{ value: Value }>((tie) => ({
    value: fc.oneof(
      { maxDepth: 6, depthSize: 'small' },
      wellFormed,
      fc.constantFrom(' ', '   ', '\n'),
      fc.maxSafeInteger(),
      fc.boolean(),
      fc.uint8Array({ maxLength: 16 }).map((b) => Buffer.from(b)),
      fc.array(tie('value'), { maxLength: 4 }),
      fc.uniqueArray(fc.tuple(key, tie('value')), { selector: ([k]) => k, maxLength: 4 }).map((dict) => ({ dict })),
    ),
  })).value;

  it('reads back any value, with every key a dict own', () => {
    fuzz(value, (v) => {
      const parsed = parsePlist(document(toPlist(v)));
      expect(parsed).toEqual(expected(v));
      for (const dict of dicts(parsed)) expect(Object.getPrototypeOf(dict)).toBeNull();
    });
  });

  it('refuses a dict with a key twice', () => {
    fuzz(fc.uniqueArray(fc.tuple(key, value), { selector: ([k]) => k, minLength: 1, maxLength: 4 }), fc.nat(), (dict, at) => {
      const [k] = dict[at % dict.length]!;
      expect(() => parsePlist(document(toPlist({ dict: [...dict, [k, 'again']] })))).toThrow(`The property list has ${k} twice`);
    });
  });

  it('refuses nesting deeper than 64', () => {
    fuzz(fc.integer({ min: 1, max: 5000 }), (n) => {
      const xml = document(`${'<array>'.repeat(n)}${'</array>'.repeat(n)}`);
      if (n <= 64) expect(() => parsePlist(xml)).not.toThrow();
      else expect(() => parsePlist(xml)).toThrow('The property list nests deeper than 64');
    }, { examples: [[64], [65]] });
  });

  it('reads any text or throws an Error of its own', () => {
    const tag = fc.constantFrom('<dict>', '</dict>', '<key>', '</key>', '<string>', '</string>', '<array>', '</array>', '<integer>', '</integer>', '<data>', '</data>', '<plist>', '</plist>', '<dict/>', '<true/>', '<!--', '-->', 'x', '1', ' ');
    fuzz(fc.oneof(anyText({ maxLength: 200 }), fc.array(tag, { maxLength: 30 }).map((t) => t.join(''))), (xml) => {
      try {
        parsePlist(xml);
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/^(The property list|A binary property list)/);
      }
    });
  });

  it('keeps __proto__ as a key, and a string of spaces', () => {
    const parsed = parsePlist(document('<dict><key>__proto__</key><dict><key>CFBundleIdentifier</key><string>x</string></dict></dict>')) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(parsed)).toBeNull();
    expect(parsed.CFBundleIdentifier).toBeUndefined();
    expect(parsePlist(document('<string>   </string>'))).toBe('   ');
  });
});

describe('zipProblems', () => {
  const NAME = 'Multiscale';
  const appFile = (e: Entry): AppFile => ({ type: e.type, mode: e.mode, data: () => e.data });
  const zipFrom = (tree: [string, Entry][]) => readZip(zipOf([[`${NAME}.app`, { type: 'dir', mode: 0o755, data: Buffer.alloc(0) }], ...tree.map(([p, e]): [string, Entry] => [`${NAME}.app/${p}`, e])]));
  const appOf = (tree: [string, Entry][]) => new Map(tree.map(([p, e]) => [p, appFile(e)]));

  it('says a link leaves the app exactly when its target resolves outside it', () => {
    fuzz(pathOf(plainSegment), anyTarget, (path, target) => {
      const link: Entry = { type: 'link', mode: 0o755, data: Buffer.from(target) };
      const outside = leaves(path, target);
      const problems = zipProblems(zipFrom([[path, link]]), NAME, appOf([[path, link]]));
      expect(problems).toEqual(outside ? [`The zip's ${path} links outside the app, to ${target}`] : []);
    }, { examples: [['..!/!', ''], ['a', '..']] });
  });

  type Change = 'add' | 'drop' | 'byte' | 'swap' | 'retarget' | 'move';
  it('sees any one difference between the zip and the app', () => {
    fuzz(treeOf(plainSegment, insideTarget), fc.constantFrom<Change>('add', 'drop', 'byte', 'swap', 'retarget', 'move'), fc.nat(), fc.integer({ min: 1, max: 255 }), pathOf(plainSegment), anyTarget, (a, change, at, x, newPath, newTarget) => {
      expect(zipProblems(zipFrom(a), NAME, appOf(a))).toEqual([]);
      const b = a.map(([p, e]): [string, Entry] => [p, { ...e, data: Buffer.from(e.data) }]);
      const i = at % b.length;
      const [, entry] = b[i]!;
      const fresh = !a.some(([p]) => p === newPath);
      if (change === 'add' && fresh) b.push([newPath, file('new')]);
      else if (change === 'drop') b.splice(i, 1);
      else if (change === 'byte' && entry.type === 'file' && entry.data.length > 0) entry.data[at % entry.data.length]! ^= x;
      else if (change === 'swap' && entry.type !== 'dir') entry.type = entry.type === 'file' ? 'link' : 'file';
      else if (change === 'retarget' && entry.type === 'link' && newTarget !== entry.data.toString()) entry.data = Buffer.from(newTarget);
      else if (change === 'move' && fresh) b[i] = [newPath, entry];
      // A change this tree can't take, such as a byte of a folder.
      else fc.pre(false);
      expect(zipProblems(zipFrom(b), NAME, appOf(a)).length).toBeGreaterThan(0);
    });
  });
});

// The inbox manifest, as GitHub Actions writes it.
const hex = (n: number) => fc.stringMatching(new RegExp(`^[0-9a-f]{${n}}$`));
const fileHash = fc.record({ sha256: hex(64), size: fc.maxSafeNat() });
const version = fc.tuple(fc.nat(), fc.nat(), fc.nat()).map((v) => v.join('.'));
const extra = fc.dictionary(fc.string({ maxLength: 8 }), jsonValue, { maxKeys: 2 });
const validManifest = fc
  .tuple(
    extra,
    fc.record({
      commit: hex(40),
      env: fc.constantFrom('staging', 'prod'),
      version: fc.string({ minLength: 1, maxLength: 20 }),
      build: fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
      appVersion: version,
      electron: version,
      shell: hex(16),
      files: fc.tuple(extra, fc.record({ 'Multiscale.dmg': fileHash, 'Multiscale.zip': fileHash, 'app.asar': fileHash })).map(([more, files]) => ({ ...more, ...files })),
      notarizations: fc.array(fc.record({ id: fc.string(), name: fc.string(), status: fc.string() }), { minLength: 1, maxLength: 3 }),
    }),
  )
  .map(([more, m]) => ({ ...more, ...m }));
const FIELDS = [['commit'], ['env'], ['version'], ['build'], ['appVersion'], ['electron'], ['shell'], ['files'], ['files', 'Multiscale.dmg'], ['files', 'Multiscale.zip', 'size'], ['files', 'app.asar', 'size'], ['files', 'app.asar', 'sha256'], ['notarizations']];
const nearMiss = fc.constantFrom<unknown>(-1, 0, 2 ** 60, 1e21, 1.5, -0.5, '', ' ', 'null', null);
/** One field of a valid manifest replaced by any JSON value or a near miss. */
const changedManifest = fc.tuple(validManifest, fc.constantFrom(...FIELDS), fc.oneof(jsonValue, nearMiss)).map(([m, path, value]) => {
  const changed = JSON.parse(JSON.stringify(m)) as Record<string, unknown>;
  const parent = path.slice(0, -1).reduce<Record<string, unknown>>((o, k) => o[k] as Record<string, unknown>, changed);
  parent[path.at(-1)!] = value;
  return changed;
});

describe('readManifest', () => {
  it('accepts only whole sizes and a positive build, and refuses anything else with its own message', () => {
    fuzz(fc.oneof(anyText(), jsonValue.map((v) => JSON.stringify(v)), changedManifest.map((m) => JSON.stringify(m))), (text) => {
      let m: ReturnType<typeof readManifest>;
      try {
        m = readManifest(text);
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/^The inbox manifest/);
        return;
      }
      expect(Number.isSafeInteger(m.build) && m.build > 0).toBe(true);
      for (const name of ['Multiscale.dmg', 'Multiscale.zip', 'app.asar'] as const) expect(Number.isSafeInteger(m.files[name].size) && m.files[name].size >= 0).toBe(true);
    }, { examples: [['null']] });
  });

  it('writes what it reads unchanged', () => {
    fuzz(validManifest, (m) => {
      const written = writeManifest(m as never);
      expect(writeManifest(readManifest(written))).toBe(written);
    });
  });

  it('names what is wrong with null, sizes that are not whole, and a build of 0', () => {
    const hash = { sha256: 'a'.repeat(64), size: 1 };
    const m = { commit: 'c'.repeat(40), env: 'prod', version: '0.1.0', build: 1, appVersion: '0.1.1', electron: '45.2.1', shell: 'f'.repeat(16), files: { 'Multiscale.dmg': hash, 'Multiscale.zip': hash, 'app.asar': hash }, notarizations: [{ id: 'i', name: 'n', status: 'Accepted' }] };
    expect(readManifest(JSON.stringify(m))).toEqual(m);
    expect(() => readManifest('null')).toThrow('The inbox manifest is not a JSON object');
    for (const size of [-1, 2 ** 60]) expect(() => readManifest(JSON.stringify({ ...m, files: { ...m.files, 'app.asar': { sha256: 'b'.repeat(64), size } } }))).toThrow("files lack app.asar's SHA-256 and size");
    expect(() => readManifest(JSON.stringify({ ...m, build: 0 }))).toThrow('build is not a whole number');
  });
});

describe('notarizations', () => {
  const submission = fc.record({ id: fc.string(), name: fc.string(), status: fc.constantFrom('Accepted', 'Invalid', 'In Progress'), createdDate: fc.oneof(validInstant, anyText(), fc.constant(undefined)) }, { requiredKeys: ['id', 'name', 'status'] });

  it("keeps the submissions made since the build started, and throws unless one was accepted", () => {
    fuzz(fc.array(submission, { maxLength: 6 }), validInstant, (history, sinceText) => {
      const since = new Date(sinceText);
      const mine = history.filter((s) => Date.parse(s.createdDate as string) >= since.getTime()).map(({ id, name, status }) => ({ id, name, status }));
      if (mine.some((s) => s.status === 'Accepted')) expect(notarizations(JSON.stringify({ history }), since)).toEqual(mine);
      else expect(() => notarizations(JSON.stringify({ history }), since)).toThrow("Apple's notary service accepted nothing");
    });
  });

  it('reads any JSON or throws an Error, a TypeError only for the shapes notarytool never writes', () => {
    fuzz(fc.oneof(jsonValue, fc.record({ history: jsonValue })), validInstant, (json, sinceText) => {
      try {
        notarizations(JSON.stringify(json), new Date(sinceText));
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        if (!(error instanceof TypeError)) return;
        const history = (json as { history?: unknown } | null)?.history;
        const notObject = json === null;
        const notArray = history !== undefined && history !== null && !Array.isArray(history);
        const nullEntry = Array.isArray(history) && history.includes(null);
        expect(notObject || notArray || nullEntry).toBe(true);
      }
    });
  });
});

describe('stampLength', () => {
  it("gives the length of the commit's start a version names, or nothing", () => {
    fuzz(hex(40), fc.oneof(anyText(), jsonValue.map((v) => JSON.stringify(v)), fc.tuple(fc.nat({ max: 40 }), fc.string({ maxLength: 3 })).map(([n, end]) => [n, end] as const)), (commit, made) => {
      const text = typeof made === 'string' ? made : JSON.stringify({ version: `0.1.0-${commit.slice(0, made[0])}${made[1]}` });
      const n = stampLength(text, commit);
      if (n === undefined) return;
      expect(n >= 4 && n <= 40).toBe(true);
      expect(String((JSON.parse(text) as { version: unknown }).version).endsWith(`-${commit.slice(0, n)}`)).toBe(true);
    });
  });
});

describe('unpackConfig', () => {
  const ALLOWED = ['control.yaml', ...['staging', 'prod'].flatMap((env) => [`${env}.outputs.json`, `${env}.yaml`, `${env}.release-key.pub`])];
  const leaf = fc.oneof(
    fc.webUrl().map((u) => u.replace(/^http:/, 'https:')),
    fc.constantFrom('', 'https://', 'https://[x', 'line one\nline two', 'a\r\nb\n'),
    anyText({ maxLength: 20 }),
    fc.tuple(anyText({ maxLength: 10 }), anyText({ maxLength: 10 })).map(([a, b]) => `${a}\n${b}`),
  );
  const config = fc.dictionary(fc.string({ maxLength: 6 }), fc.oneof(leaf, fc.dictionary(fc.string({ maxLength: 6 }), leaf, { maxKeys: 3 })), { maxKeys: 4 }).map((v) => JSON.stringify(v));
  const files = fc.record(
    Object.fromEntries([
      ...ALLOWED.map((name) => [name, name.endsWith('.pub') ? fc.oneof({ weight: 9, arbitrary: fc.string() }, { weight: 1, arbitrary: fc.constant(5) }) : fc.oneof({ weight: 9, arbitrary: config }, { weight: 1, arbitrary: fc.constant(null) })]),
      ...['../x', 'a/b', '__proto__'].map((name) => [name, fc.string()]),
    ]) as Record<string, fc.Arbitrary<unknown>>,
    { requiredKeys: ALLOWED },
  );
  const strings = (value: unknown): string[] => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);

  it('writes only the seven files, and hides every value, URL host and line of them', () => {
    fuzz(fc.oneof({ weight: 9, arbitrary: files.map((f) => Buffer.from(JSON.stringify(f)).toString('base64')) }, { weight: 1, arbitrary: anyText().map((t) => Buffer.from(t).toString('base64')) }), (encoded) => {
      const dir = join(mkdtempSync(join(tmpdir(), 'unpack-config-')), 'config');
      try {
        let hidden: string[];
        try {
          hidden = unpackConfig(encoded, dir);
        } catch (error) {
          expect(error).toBeInstanceOf(Error);
          expect(readdirSync(join(dir, '..')).every((name) => name === 'config')).toBe(true);
          if (readdirSync(join(dir, '..')).length > 0) expect(readdirSync(dir).every((name) => ALLOWED.includes(name))).toBe(true);
          return;
        }
        const given = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as Record<string, string>;
        expect(readdirSync(dir).sort()).toEqual([...ALLOWED].sort());
        for (const name of ALLOWED) expect(readFileSync(join(dir, name), 'utf8')).toBe(given[name]);
        for (const name of ALLOWED.filter((n) => !n.endsWith('.pub'))) {
          for (const value of strings(JSON.parse(given[name]!))) {
            expect(hidden).toContain(value);
            if (value.startsWith('https://') && URL.canParse(value)) expect(hidden).toContain(new URL(value).host);
            if (value.includes('\n')) for (const line of value.split(/\r?\n/).filter(Boolean)) expect(hidden).toContain(line);
          }
        }
      } finally {
        rmSync(join(dir, '..'), { recursive: true, force: true });
      }
    }, { runs: 50 });
  });

  it('hides a value that only starts like an address whole', () => {
    const dir = mkdtempSync(join(tmpdir(), 'unpack-config-'));
    try {
      const config = Object.fromEntries(ALLOWED.map((name) => [name, name.endsWith('.pub') ? 'key' : JSON.stringify({ ApiUrl: 'https://' })]));
      expect(unpackConfig(Buffer.from(JSON.stringify(config)).toString('base64'), dir)).toContain('https://');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('inboxBuildFor', () => {
  let repo: { dir: string; hashes: string[]; times: number[] };

  beforeAll(() => {
    // Four commits under frontend, the third changing the Mac native code, in one git fast-import.
    const dir = mkdtempSync(join(tmpdir(), 'inbox-pick-repo-'));
    const times = [1794000000, 1794000100, 1794000200, 1794000300];
    const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
    const stream = times.map((at, i) => {
      const who = `Tester <tester@example.com> ${at} +0000`;
      const path = i === 2 ? 'frontend/electron/main.ts' : 'frontend/src/app.ts';
      return `commit refs/heads/main\nmark :${i + 1}\nauthor ${who}\ncommitter ${who}\n${data(`Commit ${i}`)}M 100644 inline ${path}\n${data(`change ${i}\n`)}`;
    });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['fast-import', '--quiet', '--export-marks=.git/marks'], { cwd: dir, input: stream.join('') });
    const marks = new Map(readFileSync(join(dir, '.git/marks'), 'utf8').trim().split('\n').map((line) => line.split(' ') as [string, string]));
    repo = { dir, hashes: times.map((_, i) => marks.get(`:${i + 1}`)!), times };
    return () => rmSync(dir, { recursive: true, force: true });
  });

  it("picks only a finished build of this environment, not skipped, at the commit or before it", () => {
    const env = fc.constantFrom('staging' as const, 'prod' as const);
    const key = fc.oneof(
      fc.tuple(fc.nat({ max: 3 }), env, fc.constantFrom('manifest.json', 'Multiscale.dmg')).map(([i, e, name]) => `inbox/${repo.hashes[i]}/${e}/${name}`),
      fc.stringMatching(/^inbox\/.*$/),
      anyText(),
    );
    fuzz(fc.nat({ max: 3 }), env, fc.array(key, { maxLength: 8 }), fc.option(fc.nat({ max: 3 }), { nil: undefined }), fc.subarray([0, 1, 2, 3]), (at, e, keys, prefer, skip) => {
      const skipped = skip.map((i) => repo.hashes[i]!);
      const picked = inboxBuildFor(repo.dir, repo.hashes[at]!, e, keys, prefer === undefined ? undefined : repo.times[prefer], skipped);
      if (picked === undefined) return;
      expect(picked).toMatch(/^[0-9a-f]{40}$/);
      expect(keys).toContain(`inbox/${picked}/${e}/manifest.json`);
      expect(skipped).not.toContain(picked);
      expect(repo.hashes.indexOf(picked)).toBeLessThanOrEqual(at);
    }, { runs: 20 });
  });
});
