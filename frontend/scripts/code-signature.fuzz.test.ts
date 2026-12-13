// Property tests for the code signature readers the release pipeline checks a Mac app with: whatever bytes a binary or
// disk image holds, each reader returns what lies inside the file or throws an Error, in time bounded by the file's
// size, and the native-code comparison sees every byte it should. Seeds are signed ad hoc from fixed bodies, so a
// printed FUZZ_SEED and FUZZ_PATH replay a failure.

import { beforeAll, describe, expect, it } from 'vitest';
import { codeDirectoryProblems, dmgSignature, FUSE_SENTINEL, fuseWires, hasTicket, machOSignatures, parseCodeDirectory, unsignedCode } from './code-signature';
import type { Signature } from './code-signature';
import { linkedMachO, signedDmg, signedMachO, signMachO } from './fake-mac-build';
import { fc, fuzz, fuzzAsync, jsonValue } from '../src/test/fuzz';

const patterned = (length: number) => Buffer.from(Array.from({ length }, (_, i) => i & 0xff));
const info = Buffer.from('<plist>the app info</plist>');
const resources = Buffer.from('<plist>the code resources</plist>');
const external = { 1: info, 3: resources };

let thin: Buffer;
let linked: Buffer;
let dmg: Buffer;
let universal: Buffer;

// A universal binary with one architecture, thin, right after its header.
function universalOf(slice: Buffer, nfat = 1, offset = 28, size = slice.length): Buffer {
  const header = Buffer.alloc(28);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt32BE(nfat, 4);
  header.writeUInt32BE(0x0100000c, 8);
  header.writeUInt32BE(offset, 16);
  header.writeUInt32BE(size, 20);
  return Buffer.concat([header, slice]);
}

beforeAll(() => {
  thin = signedMachO(undefined, 'TEAMID0001', { info, resources }, patterned(10000));
  linked = signMachO(linkedMachO(Buffer.from('some code')), undefined, '', {}, 0x200);
  dmg = signedDmg(undefined, 'TEAMID0001', patterned(20000));
  universal = universalOf(thin);
});

// The offsets of a signature superblob's fields, and of its code directory's, from where the superblob starts.
function signatureFields(file: Buffer, at: number): number[] {
  const fields = [at, at + 4, at + 8];
  const count = file.readUInt32BE(at + 8);
  for (let i = 0; i < count; i++) fields.push(at + 12 + 8 * i, at + 16 + 8 * i);
  const cd = at + file.readUInt32BE(at + 16);
  return [...fields, ...[4, 8, 16, 20, 24, 28, 32, 36, 48].map((n) => cd + n)];
}

// The offsets of a thin Mach-O's header and load command fields, its LC_CODE_SIGNATURE's and its signature's.
function machOFields(file: Buffer): number[] {
  const fields = [16, 20];
  let at = 32;
  for (let i = 0; i < file.readUInt32LE(16); i++) {
    fields.push(at, at + 4);
    if (file.readUInt32LE(at) === 0x1d) fields.push(at + 8, at + 12, ...signatureFields(file, file.readUInt32LE(at + 8)));
    at += file.readUInt32LE(at + 4);
  }
  return fields;
}

const universalFields = (file: Buffer) => [4, 16, 20, ...machOFields(file.subarray(28)).map((n) => n + 28)];
const dmgFields = (file: Buffer) => {
  const koly = file.length - 512;
  return [koly + 296, koly + 300, koly + 304, koly + 308, ...signatureFields(file, Number(file.readBigUInt64BE(koly + 296)))];
};

type Mutation =
  | { kind: 'flip'; at: number; x: number }
  | { kind: 'u32'; at: number; value: number | 'len' | 'len-1'; le: boolean }
  | { kind: 'cut'; at: number }
  | { kind: 'extend'; bytes: Uint8Array };

// Up to four changes: a flipped byte, a 32-bit field overwritten (mostly at a known field, either byte order, with a
// value that breaks bounds), the end cut off, or bytes appended.
const mutations = (fields: number[]) =>
  fc.array(
    fc.oneof(
      fc.record({ kind: fc.constant('flip' as const), at: fc.nat(), x: fc.integer({ min: 1, max: 255 }) }),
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

/** Whether part lies inside whole, as a view of the same bytes. */
const within = (part: Buffer, whole: Buffer, from = 0) =>
  part.buffer === whole.buffer && part.byteOffset >= whole.byteOffset + from && part.byteOffset + part.length <= whole.byteOffset + whole.length;

/** Runs f, and returns what it returned or the Error it threw. A throw of anything else fails. */
function returnsOrThrowsError<T>(f: () => T): T | Error {
  try {
    return f();
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  }
}

describe('machOSignatures', () => {
  const holds = (file: Buffer) => {
    const result = returnsOrThrowsError(() => machOSignatures(file));
    if (result instanceof Error) return;
    expect(result.length).toBeGreaterThan(0);
    for (const { slice, signature } of result) {
      expect(within(slice, file)).toBe(true);
      expect(signature.codeLimit).toBeLessThanOrEqual(slice.length);
      // The signature lies after the code it signs, inside the slice.
      expect(within(signature.codeDirectory, slice, signature.codeLimit)).toBe(true);
      for (const blob of signature.blobs.values()) expect(within(blob, slice, signature.codeLimit)).toBe(true);
    }
  };

  it('finds signatures only inside a changed thin binary, or throws an Error', () => {
    fuzz(mutations(machOFields(thin)), (changes) => holds(mutate(thin, changes)));
  });

  it('finds signatures only inside a changed universal binary, or throws an Error', () => {
    fuzz(mutations(universalFields(universal)), (changes) => holds(mutate(universal, changes)));
  });

  it('refuses a load command smaller than itself at once, even with billions of commands', () => {
    const file = Buffer.from(linked);
    file.writeUInt32LE(0xffffffff, 16);
    file.writeUInt32LE(0, 36);
    expect(() => machOSignatures(file)).toThrow('has a load command too small to hold itself');
  });

  it('checks the size of LC_CODE_SIGNATURE before reading it', () => {
    const file = Buffer.from(thin);
    file.writeUInt32LE(0, 36);
    expect(() => machOSignatures(file)).toThrow('has a load command too small to hold itself');
  });

  it('refuses a universal binary that nests itself', () => {
    expect(() => machOSignatures(universalOf(thin, 1, 0, thin.length + 28))).toThrow('nests a universal binary');
  });

  it('refuses a universal binary with more architectures than it holds, or none', () => {
    expect(() => machOSignatures(universalOf(thin, 0x7fffffff))).toThrow('more architectures than it holds');
    expect(() => machOSignatures(universalOf(thin, 0))).toThrow('holds no architectures');
  });
});

describe('dmgSignature', () => {
  it('finds the signature between the data and the trailer of a changed disk image, or throws an Error', () => {
    fuzz(mutations(dmgFields(dmg)), (changes) => {
      const file = mutate(dmg, changes);
      const result = returnsOrThrowsError(() => dmgSignature(file));
      if (result instanceof Error) return;
      const { signature, trailer } = result;
      expect(trailer.length).toBe(512);
      expect(trailer.subarray(304, 312).equals(Buffer.alloc(8))).toBe(true);
      const signed = file.subarray(0, file.length - 512);
      expect(within(signature.codeDirectory, signed, signature.codeLimit)).toBe(true);
      for (const blob of signature.blobs.values()) expect(within(blob, signed, signature.codeLimit)).toBe(true);
    });
  });

  it('accepts a signature that ends right at the trailer, and refuses one a byte longer', () => {
    expect(dmgSignature(dmg).signature.codeLimit).toBe(20000);
    const longer = Buffer.from(dmg);
    longer.writeBigUInt64BE(longer.readBigUInt64BE(longer.length - 512 + 304) + 1n, longer.length - 512 + 304);
    expect(() => dmgSignature(longer)).toThrow('runs into its trailer');
  });
});

describe('codeDirectoryProblems', () => {
  // Offsets inside the code directory: the fields it reads, the hash type and page size bytes, and its hashes.
  const CD_FIELDS = [4, 8, 16, 20, 24, 28, 32, 36, 39];
  const READ = ['hashOffset', 'codeSlots', 'codeLimit', 'hashSize', 'hashType', 'pageSize'] as const;

  it('finds a bounded list of problems, and some whenever a hash or a field it checks changed', () => {
    const [{ signature: seed }] = machOSignatures(thin) as [{ slice: Buffer; signature: Signature }];
    const before = parseCodeDirectory(seed.codeDirectory);
    expect(codeDirectoryProblems(thin, seed, external)).toEqual([]);
    const hashes = Array.from({ length: before.hashOffset + 32 * before.codeSlots - (before.hashOffset - 32 * before.specialSlots) }, (_, i) => before.hashOffset - 32 * before.specialSlots + i);
    fuzz(mutations([...CD_FIELDS, ...hashes.filter((_, i) => i % 32 === 0)]), (changes) => {
      const cd = mutate(seed.codeDirectory, changes);
      const result = returnsOrThrowsError(() => codeDirectoryProblems(thin, { ...seed, codeDirectory: cd }, external));
      if (result instanceof Error) return;
      expect(result.length).toBeLessThanOrEqual(cd.length / 32 + 4);
      const after = returnsOrThrowsError(() => parseCodeDirectory(cd));
      if (after instanceof Error) return;
      // Hash bytes the code directory still checks: every code slot, and the special slots both versions have.
      const checked = (i: number) => i >= before.hashOffset || i >= before.hashOffset - 32 * Math.min(before.specialSlots, after.specialSlots);
      const changed =
        READ.some((key) => after[key] !== before[key]) ||
        after.specialSlots > before.specialSlots ||
        hashes.some((i) => checked(i) && cd[i] !== seed.codeDirectory[i]);
      if (changed) expect(result.length).toBeGreaterThan(0);
    });
  });

  it('gives one problem for special slots past the code directory, rather than one per slot', () => {
    const [{ signature }] = machOSignatures(thin) as [{ slice: Buffer; signature: Signature }];
    for (const slots of [0x00100000, 0xffffffff]) {
      const cd = Buffer.from(signature.codeDirectory);
      cd.writeUInt32BE(slots, 24);
      expect(codeDirectoryProblems(thin, { ...signature, codeDirectory: cd }, external)).toEqual(["The code directory's hashes run past its end"]);
    }
  });
});

describe('unsignedCode', () => {
  const signatureCommand = (file: Buffer) => {
    let at = 32;
    for (let i = 0; i < file.readUInt32LE(16); i++, at += file.readUInt32LE(at + 4)) if (file.readUInt32LE(at) === 0x1d) return at;
    throw new Error('no LC_CODE_SIGNATURE');
  };

  it('is the same however much room a new signature takes', () => {
    fuzz(fc.integer({ min: 0x100, max: 0x4000 }), (reserve) => {
      expect(unsignedCode(signMachO(linked, undefined, '', {}, reserve)).equals(unsignedCode(linked))).toBe(true);
    });
  });

  it('sees one changed byte anywhere in the code, once signed again', () => {
    const lc = signatureCommand(linked);
    const dataOffset = linked.readUInt32LE(lc + 8);
    // Bytes signing itself rewrites: LC_CODE_SIGNATURE, the load command count and size, and __LINKEDIT's sizes.
    const hidden = (i: number) => (i >= lc && i < lc + 16) || (i >= 16 && i < 24) || (i >= 64 && i < 72) || (i >= 80 && i < 88);
    const original = unsignedCode(linked);
    fuzz(fc.nat({ max: dataOffset - 1 }).filter((i) => !hidden(i)), fc.integer({ min: 1, max: 255 }), (at, x) => {
      const changed = Buffer.from(linked);
      changed[at]! ^= x;
      let resigned: Buffer;
      try {
        resigned = signMachO(changed, undefined, '', {}, 0x200);
      } catch {
        // The test's signer can't sign every broken binary, which is no finding about the check.
        fc.pre(false);
        return;
      }
      const result = returnsOrThrowsError(() => unsignedCode(resigned));
      if (!(result instanceof Error)) expect(result.equals(original)).toBe(false);
    });
  });

  it('hides no bytes behind an LC_CODE_SIGNATURE that claims more room than it takes', () => {
    const lc = signatureCommand(linked);
    // signMachO puts LC_CODE_SIGNATURE last, so the bytes after it are the header's padding.
    expect(lc + 16).toBe(32 + linked.readUInt32LE(20));
    const original = unsignedCode(linked);
    fuzz(fc.integer({ min: 1, max: 64 }).chain((k) => fc.uint8Array({ minLength: k, maxLength: k })), (bytes) => {
      const file = Buffer.from(linked);
      file.writeUInt32LE(16 + bytes.length, lc + 4);
      file.writeUInt32LE(file.readUInt32LE(20) + bytes.length, 20);
      file.set(bytes, lc + 16);
      const result = returnsOrThrowsError(() => unsignedCode(file));
      if (!(result instanceof Error)) expect(result.equals(original)).toBe(false);
    });
  });
});

describe('fuseWires', () => {
  const wire = (fuses: Uint8Array) => Buffer.concat([FUSE_SENTINEL, Buffer.from([1, fuses.length]), fuses]);
  const sentinels = (file: Buffer) => {
    let n = 0;
    for (let at = file.indexOf(FUSE_SENTINEL); at >= 0; at = file.indexOf(FUSE_SENTINEL, at + 1)) if (at + FUSE_SENTINEL.length + 2 <= file.length) n++;
    return n;
  };

  it('reads each wire inside the file, wherever a wire is cut off', () => {
    fuzz(
      mutations(machOFields(linked)),
      fc.nat(),
      fc.uint8Array({ maxLength: 12 }),
      fc.option(fc.nat({ max: 46 }), { nil: undefined }),
      (changes, at, fuses, cut) => {
        const base = mutate(linked, changes);
        const where = at % (base.length + 1);
        const w = wire(fuses);
        // Cut off: the file ends partway through the wire, sentinel and header included.
        const file = cut === undefined ? Buffer.concat([base.subarray(0, where), w, base.subarray(where)]) : Buffer.concat([base.subarray(0, where), w.subarray(0, Math.min(cut, w.length))]);
        const wires = fuseWires(file);
        expect(wires.length).toBe(sentinels(file));
        for (const found of wires) {
          expect(found.at).toBeLessThanOrEqual(file.length);
          expect(within(found.fuses, file)).toBe(true);
          expect(Number.isInteger(found.version) && found.version >= 0 && found.version <= 255).toBe(true);
        }
      },
    );
  });

  it('finds no wire in a sentinel at the very end of the file', () => {
    expect(fuseWires(Buffer.concat([Buffer.from('code'), FUSE_SENTINEL]))).toEqual([]);
  });
});

describe('hasTicket', () => {
  const ticket = jsonValue.map((signedTicket) => ({ records: [{ recordType: 'DeveloperIDTicket', fields: { signedTicket } }] }));
  const notFound = fc.dictionary(fc.string({ maxLength: 8 }), jsonValue, { maxKeys: 3 }).map((extra) => ({ records: [{ ...extra, serverErrorCode: 'NOT_FOUND' }] }));

  it('answers true or false only for the two answers Apple gives, and throws an Error otherwise', async () => {
    await fuzzAsync(fc.uint8Array({ minLength: 20, maxLength: 20 }), fc.boolean(), fc.oneof(jsonValue, ticket, notFound), async (bytes, ok, body) => {
      const hash = Buffer.from(bytes);
      let sent: unknown;
      const request = (async (_url: string, init: RequestInit) => {
        sent = JSON.parse(String(init.body));
        return { ok, status: ok ? 200 : 503, json: async () => parsed };
      }) as unknown as typeof fetch;
      const parsed = JSON.parse(JSON.stringify(body) ?? 'null') as unknown;
      const record = ok && parsed !== null && typeof parsed === 'object' ? (parsed as { records?: Record<string, unknown>[] }).records?.[0] : undefined;
      const fields = record?.fields as { signedTicket?: unknown } | undefined;
      const isTicket = record?.recordType === 'DeveloperIDTicket' && !!fields?.signedTicket;
      const result = await hasTicket(hash, request).catch((error: unknown) => error);
      expect(sent).toEqual({ records: [{ recordName: `2/2/${hash.toString('hex')}` }] });
      if (isTicket) expect(result).toBe(true);
      else if (record?.serverErrorCode === 'NOT_FOUND') expect(result).toBe(false);
      else expect(result).toBeInstanceOf(Error);
    });
  });
});
