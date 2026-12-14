import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, fuzzAsync, jsonValue, urlish } from '../test/fuzz';
import { deleteAccount, ExportError, exportData, isFilesLink } from './account';
import { SyncError } from './sync';

const FILES = 'https://files.example.test';
const BASES: [string, boolean][] = [
  [FILES, false],
  ['https://api.example.test/edge', false],
  ['http://localhost:4566/edge', true],
];

const respond = (status: number, body: string | null) => new Response(status === 204 || status === 205 || status === 304 ? null : body, { status });

describe('the export link', () => {
  it('is opened only when it is on the files host, whatever the server answers', async () => {
    const reply = fc.record({
      status: fc.constantFrom(200, 200, 200, 404, 500),
      body: fc.oneof(
        fc.constant(JSON.stringify({ state: 'building' })),
        fc.oneof(urlish, anyText().map((s) => `${FILES}/${s}`), fc.constant(`${FILES}@evil.test/x`)).map((url) => JSON.stringify({ state: 'ready', url })),
        jsonValue.map((v) => JSON.stringify(v)),
        anyText(),
      ),
    });
    const filesLink = (url: string) => isFilesLink(url, FILES, false);
    await fuzzAsync(fc.constantFrom(200, 202, 403, 500, 501), fc.array(reply, { maxLength: 10 }), async (startStatus, replies) => {
      const answers = [...replies, { status: 200, body: JSON.stringify({ state: 'failed' }) }];
      let requests = 0;
      const outcome = await exportData({
        request: async (method) => {
          requests++;
          if (method === 'POST') return respond(startStatus, '{}');
          const next = answers.shift() ?? { status: 200, body: JSON.stringify({ state: 'failed' }) };
          return respond(next.status, next.body);
        },
        wait: async () => undefined,
        isFilesLink: filesLink,
      }).then(
        (url) => ({ url }),
        (error: unknown) => ({ error }),
      );
      if ('url' in outcome) expect(filesLink(outcome.url)).toBe(true);
      else expect(outcome.error instanceof ExportError || outcome.error instanceof SyncError).toBe(true);
      expect(requests).toBeLessThanOrEqual(1 + replies.length + 1);
    });
  });

  it('is on the files host it names, over https unless local', () => {
    const attack = fc.constantFrom('@evil.test/', '.evil.test/', '%2F%2Fevil.test', '\\evil.test', '/../../x');
    const afterSlash = fc.oneof(fc.constantFrom('/evil.test/', '\\evil.test', '@evil.test', '%2F%2Fevil.test'), anyText());
    const url = (base: string) => fc.oneof(urlish, attack.map((a) => base + a), anyText().map((t) => base + t), afterSlash.map((a) => `${base}/${a}`));
    const input = fc.constantFrom(...BASES).chain(([base, local]) => fc.tuple(fc.constant(base), fc.constant(local), url(base)));
    fuzz(input, ([base, local, link]) => {
      if (!isFilesLink(link, base, local)) return;
      const parsed = new URL(link);
      expect(parsed.origin).toBe(new URL(base).origin);
      if (!local) expect(parsed.protocol).toBe('https:');
    });
  });
});

describe('deleting the account', () => {
  it('maps every answer to what it means, and anything else to an error', async () => {
    const body = fc.oneof(
      fc.constantFrom('sign_in_again', 'protected_account', 'wrong_account').map((error) => JSON.stringify({ error })),
      jsonValue.map((v) => JSON.stringify(v)),
      anyText(),
    );
    const status = fc.oneof(fc.constantFrom(202, 403, 409), fc.integer({ min: 200, max: 599 }));
    await fuzzAsync(status, body, async (code, text) => {
      let error: unknown;
      try {
        error = code === 204 || code === 205 || code === 304 ? undefined : (JSON.parse(text) as { error?: unknown } | null)?.error;
      } catch {
        error = undefined;
      }
      const expected =
        code === 202 ? 'deleting'
        : code === 403 && error === 'sign_in_again' ? 'sign_in_again'
        : code === 403 && error === 'protected_account' ? 'protected'
        : code === 409 && error === 'wrong_account' ? 'wrong_account'
        : null;
      const result = deleteAccount(async () => respond(code, text), 'user-a');
      if (expected) expect(await result).toBe(expected);
      else await expect(result).rejects.toEqual(new SyncError('error'));
    });
  });
});
