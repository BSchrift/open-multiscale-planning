// Property tests for the Mac app's sign-in tokens: whatever tokens.json holds, reading, saving and removing a token
// never throw, and once one is saved or removed the file is a JSON object again.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileTokens } from './tokens';
import type { TokenCrypt } from './tokens';
import { anyText, fc, fuzzAsync, jsonValue, printableId } from '../src/test/fuzz';

// Stands in for the keychain: it only decrypts what it encrypted.
const crypt: TokenCrypt = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(`enc:${s}`),
  decryptString: (b) => {
    const s = b.toString();
    if (!s.startsWith('enc:')) throw new Error('not ours');
    return s.slice(4);
  },
};
const content = fc.oneof(anyText(), jsonValue.map((v) => JSON.stringify(v)), fc.constantFrom('null', '"str"', '[1]'));
const key = fc.oneof(printableId(), fc.constantFrom('__proto__', 'toString', 'constructor', 'hasOwnProperty', '0'));
// Tokens are ASCII JWTs, and both this stand-in and the keychain encode UTF-8, which has no lone surrogates.
const value = fc.string({ unit: 'grapheme' });

async function inFile<T>(text: string | undefined, f: (path: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'tokens-'));
  try {
    const path = join(dir, 'tokens.json');
    if (text !== undefined) writeFileSync(path, text);
    return await f(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const isJsonObject = (path: string) => {
  const v: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return typeof v === 'object' && v !== null && !Array.isArray(v);
};

describe('fileTokens', () => {
  it('read, save and remove any token from any file', async () => {
    await fuzzAsync(content, key, value, async (text, k, v) => {
      await inFile(text, async (path) => {
        const tokens = fileTokens(path, crypt);
        const got = await tokens.get(k);
        expect(got === null || typeof got === 'string').toBe(true);
        expect(readFileSync(path).equals(Buffer.from(text))).toBe(true);
        await tokens.set(k, v);
        expect(await tokens.get(k)).toBe(v);
        expect(isJsonObject(path)).toBe(true);
        await tokens.remove(k);
        expect(await tokens.get(k)).toBeNull();
        expect(isJsonObject(path)).toBe(true);
      });
    }, { runs: 50, examples: [['\uD800', '!', '']] });
  });

  it('read a tokens.json of null as empty, and remove from a file that is only text', async () => {
    await inFile('null', async (path) => expect(await fileTokens(path, crypt).get('id')).toBeNull());
    await inFile('"str"', async (path) => {
      await fileTokens(path, crypt).remove('0');
      expect(isJsonObject(path)).toBe(true);
    });
  });
});
