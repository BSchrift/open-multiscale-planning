// Property tests for the build's config loader: whatever the stack outputs and YAML hold, it gives back URLs a build
// can inline as they are, or throws naming the file to fix.

import { describe, expect, it } from 'vitest';
import { loadAppConfig, loadBundleId } from './appConfig';
import { anyText, fc, fuzz, jsonValue, urlish } from '../test/fuzz';

const DIR = '/config';
const OUTPUTS = `${DIR}/staging.outputs.json`;
const YAML = `${DIR}/staging.yaml`;
const reading = (files: Record<string, string>) => (path: string) => files[path] ?? null;
const URL_KEYS = ['ApiUrl', 'CognitoDomain', 'ReleaseUrl', 'DownloadsUrl', 'FilesUrl', 'FilesUploadUrl'] as const;

const https = fc.webUrl().map((u) => u.replace(/^http:/, 'https:'));
const validOutputs = fc.record({ AppClientId: fc.string({ minLength: 1 }), ApiUrl: https, CognitoDomain: https, ReleaseUrl: https, DownloadsUrl: https, FilesUrl: https, FilesUploadUrl: https }, { requiredKeys: ['AppClientId', 'ApiUrl', 'CognitoDomain'] });
const changedOutputs = fc.tuple(validOutputs, fc.constantFrom('AppClientId', ...URL_KEYS), fc.oneof(jsonValue, urlish, fc.constantFrom<unknown>('', ' ', null, 0))).map(([outputs, key, value]) => ({ ...outputs, [key]: value }));

/** What a call returned, or undefined once it's checked that it threw an Error naming the file. */
function namesFile<T>(file: string, f: () => T): T | undefined {
  try {
    return f();
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(file);
    return undefined;
  }
}

describe('loadAppConfig and loadBundleId', () => {
  it('throw only Errors that name the file', () => {
    const yamlSoup = fc.array(fc.constantFrom(':', '- ', '&a', '*a', '!!binary', '\t', '\n', 'app', 'bundleId', ' ', '"', '{', '}'), { maxLength: 16 }).map((t) => t.join(''));
    fuzz(fc.oneof(anyText(), jsonValue.map((v) => JSON.stringify(v)), changedOutputs.map((o) => JSON.stringify(o))), fc.oneof(anyText(), yamlSoup), (outputs, yaml) => {
      const read = reading({ [OUTPUTS]: outputs, [YAML]: yaml });
      namesFile(OUTPUTS, () => loadAppConfig('staging', read, DIR));
      namesFile(YAML, () => loadBundleId('staging', read, DIR));
    });
  });

  it('gives each URL with nothing a build could not inline as it is', () => {
    fuzz(fc.array(urlish, { minLength: URL_KEYS.length, maxLength: URL_KEYS.length }), (urls) => {
      const outputs = { AppClientId: 'client', ...Object.fromEntries(URL_KEYS.map((key, i) => [key, urls[i]])) };
      const config = namesFile(OUTPUTS, () => loadAppConfig('staging', reading({ [OUTPUTS]: JSON.stringify(outputs) }), DIR));
      if (!config) return;
      for (const url of [config.apiUrl, config.authUrl, config.releaseUrl, config.downloadsUrl, config.filesUrl, config.filesUploadUrl]) {
        if (url === undefined) continue;
        expect(url).not.toMatch(/^[\s\0-\x1f]|[\s\0-\x1f]$|\/$|[\n\r\t"]/);
        expect(new URL(url).protocol).toBe('https:');
      }
    }, { examples: [[[' https://x/', 'https://x', 'https://x\t/a', 'https://x/\n', 'https://x/"', 'https://x']]] });
  });

  it('gives a reverse-DNS bundle id, or nothing, or throws naming the YAML', () => {
    fuzz(fc.oneof(jsonValue, anyText()), (bundleId) => {
      const id = namesFile(YAML, () => loadBundleId('staging', reading({ [YAML]: JSON.stringify({ app: { bundleId } }) }), DIR));
      if (id !== undefined) expect(id).toMatch(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/);
    });
  });

  it('cuts trailing slashes in time linear in the address', () => {
    const outputs = { AppClientId: 'client', ApiUrl: `https://x${'/'.repeat(100_000)}a`, CognitoDomain: ' https://x/' };
    const config = loadAppConfig('staging', reading({ [OUTPUTS]: JSON.stringify(outputs) }), DIR);
    expect(config.apiUrl.endsWith('/a')).toBe(true);
    expect(config.authUrl).toBe('https://x');
  });
});
