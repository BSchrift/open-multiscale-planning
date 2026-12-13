import { describe, expect, it } from 'vitest';
import { anyText, fc, fuzzAsync, jsonValue, printableId, urlish } from '../test/fuzz';
import { createAuth } from './auth';
import { fixedClock } from './clock';
import { SyncError } from './sync';
import { memoryTokens } from '../platform/memory';

const REDIRECT = 'multiscale://auth/callback';
const NOW = Date.parse('2026-11-02T15:00:00Z');

const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const goodTokens = () => json(200, { access_token: 'access-1', expires_in: 3600, refresh_token: 'refresh-1' });
const b64urlJson = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The auth module on fakes, counting every touch of the token store and every request. */
function setup(tokenEndpoint: () => Response = goodTokens) {
  const store = memoryTokens();
  const touches = { get: 0, set: 0, remove: 0 };
  const forms: URLSearchParams[] = [];
  const auth = createAuth({
    authUrl: 'https://auth.example.test',
    clientId: 'client-1',
    redirectUri: REDIRECT,
    clock: fixedClock(NOW),
    tokens: {
      get: (key) => (touches.get++, store.get(key)),
      set: (key, value) => (touches.set++, store.set(key, value)),
      remove: (key) => (touches.remove++, store.remove(key)),
    },
    openExternal: async () => undefined,
    fetch: async (url, init) => {
      forms.push(new URLSearchParams(init.body as string));
      return url.endsWith('/oauth2/revoke') ? new Response(null, { status: 200 }) : tokenEndpoint();
    },
  });
  return { auth, store, touches, forms };
}

/**
 * A callback link carrying `params`, and the query as the app reads it back. URLSearchParams writes a lone surrogate as
 * U+FFFD, so the oracle is the parsed link, not the dictionary it was written from.
 */
function callback(params: Record<string, string>, fragment: string) {
  const query = new URLSearchParams(params).toString();
  return { url: `${REDIRECT}?${query}${fragment}`, query, seen: new URLSearchParams(query) };
}

const notString = jsonValue.filter((v) => typeof v !== 'string');

describe('handleRedirect', () => {
  it('leaves every other link alone, touching neither the store nor the network', async () => {
    const other = fc
      .oneof(
        urlish,
        fc.constantFrom(REDIRECT, `${REDIRECT}?`, `${REDIRECT}/?code=x&state=y`, 'multiscale://auth/callbac?code=x&state=y'),
        fc.constantFrom('https', 'myapp', 'MULTISCALE').map((scheme) => `${scheme}://auth/callback?code=x&state=y`),
      )
      .filter((url) => {
        const i = url.indexOf('?');
        return (i < 0 ? url : url.slice(0, i)) !== REDIRECT || i < 0 || i === url.length - 1;
      });
    await fuzzAsync(other, async (url) => {
      const t = setup();
      expect(await t.auth.handleRedirect(url)).toBe(false);
      expect(t.touches).toEqual({ get: 0, set: 0, remove: 0 });
      expect(t.forms).toEqual([]);
    });
  });

  it('asks for tokens only when the state matches the sign-in in progress, with the code the link carried', async () => {
    const extra = fc.dictionary(printableId(), anyText(), { maxKeys: 3 });
    const pendingState = fc.oneof(printableId(43), anyText({ minLength: 1 }));
    const linkState = (own: string) => fc.oneof(fc.constant<string | undefined>(own), anyText(), fc.constant(undefined));
    const code = fc.oneof(anyText({ minLength: 1 }), fc.constant(''), fc.constant(undefined));
    const input = pendingState.chain((own) =>
      fc.tuple(fc.constant(own), extra, linkState(own), code, fc.constantFrom('', '#frag', '#state=x&code=y')),
    );
    await fuzzAsync(input, async ([own, more, state, code, fragment]) => {
      const t = setup();
      await t.store.set('auth.pending', JSON.stringify({ verifier: 'the-verifier', state: own }));
      const params: Record<string, string> = { ...more };
      delete params.state;
      delete params.code;
      if (state !== undefined) params.state = state;
      if (code !== undefined) params.code = code;
      const link = callback(params, fragment);
      const result = t.auth.handleRedirect(link.url);
      // A link with nothing after its ? is the browser coming back from signing out.
      if (!link.query && !fragment) return expect(await result).toBe(false);
      if (link.seen.get('state') !== own) {
        await expect(result).rejects.toThrow('does not match');
        expect(await t.store.get('auth.pending')).not.toBeNull();
        expect(t.forms).toEqual([]);
      } else if (link.seen.get('code')) {
        expect(await result).toBe(true);
        expect(t.forms.map((f) => f.get('code'))).toEqual([link.seen.get('code')]);
        expect(t.forms[0]!.get('code_verifier')).toBe('the-verifier');
      } else {
        await expect(result).rejects.toThrow('not completed');
        expect(t.forms).toEqual([]);
      }
    });
  });

  it('asks for no tokens when the sign-in in progress is unreadable or misshapen', async () => {
    const nearValid = fc
      .tuple(fc.constantFrom('verifier', 'state'), fc.option(notString, { freq: 2, nil: undefined }))
      .map(([field, value]) => {
        const pending: Record<string, unknown> = { verifier: 'v', state: 'S' };
        if (value === undefined) delete pending[field];
        else pending[field] = value;
        return JSON.stringify(pending);
      });
    const stored = fc.oneof(jsonValue.map((v) => JSON.stringify(v)), anyText(), nearValid);
    const link = fc.constantFrom(`${REDIRECT}?code=x&state=S`, `${REDIRECT}?code=x`, `${REDIRECT}?code=x&state=`);
    await fuzzAsync(stored, link, async (pending, url) => {
      const t = setup();
      await t.store.set('auth.pending', pending);
      const outcome = await t.auth.handleRedirect(url).then(
        (ok) => ({ ok }),
        (error: unknown) => ({ error }),
      );
      if ('ok' in outcome) expect(outcome.ok).toBe(false);
      else {
        expect(outcome.error).toBeInstanceOf(Error);
        expect(outcome.error).not.toBeInstanceOf(TypeError);
      }
      expect(t.forms).toEqual([]);
    }, { examples: [['{"state":null,"verifier":"v"}', `${REDIRECT}?code=x`], ['{"state":"S"}', `${REDIRECT}?code=x&state=S`]] });
  });

  it('keeps everything after the first ? as the query, a code with a ? in it included', async () => {
    const t = setup();
    await t.store.set('auth.pending', JSON.stringify({ verifier: 'v', state: 'S' }));
    expect(await t.auth.handleRedirect(`${REDIRECT}?code=a?b&state=S`)).toBe(true);
    expect(t.forms.map((f) => f.get('code'))).toEqual(['a?b']);
  });
});

// What a token endpoint might answer: any JSON, any text, numbers JSON can write but a double can't hold, and in about
// half the runs a near-valid answer, so the accepting path is reached.
const nearValidTokenBody = fc.record(
  {
    access_token: fc.oneof(anyText({ minLength: 1 }), jsonValue),
    expires_in: fc.oneof(fc.double(), fc.integer(), jsonValue),
    refresh_token: fc.oneof(anyText(), jsonValue),
    id_token: fc.oneof(
      fc.record({ email: fc.oneof(anyText(), jsonValue) }).map((p) => `h.${b64urlJson(p)}.s`),
      anyText(),
    ),
  },
  { requiredKeys: ['access_token', 'expires_in'] },
);
const bodyText = fc.oneof(
  { weight: 3, arbitrary: nearValidTokenBody.map((b) => JSON.stringify(b)) },
  { weight: 1, arbitrary: jsonValue.map((v) => JSON.stringify(v)) },
  { weight: 1, arbitrary: anyText() },
  { weight: 1, arbitrary: fc.constantFrom('1e400', '-1e400', '{"expires_in":1e400,"access_token":"a"}') },
);

describe('requestTokens', () => {
  it('stores only a session it can use, and refuses any other answer', async () => {
    await fuzzAsync(bodyText, async (body) => {
      const t = setup(() => new Response(body, { status: 200 }));
      await t.store.set('auth.pending', JSON.stringify({ verifier: 'v', state: 'S' }));
      const outcome = await t.auth.handleRedirect(`${REDIRECT}?code=c&state=S`).then(
        (ok) => ({ ok }),
        (error: unknown) => ({ error }),
      );
      const stored = await t.store.get('auth.session');
      if ('error' in outcome) {
        expect(outcome.error).toEqual(new SyncError('error'));
        expect(stored).toBeNull();
        return;
      }
      const session = JSON.parse(stored!) as Record<string, unknown>;
      expect(typeof session.access_token === 'string' && session.access_token.length > 0).toBe(true);
      expect(Number.isFinite(session.expires_at)).toBe(true);
      expect(session.email === null || typeof session.email === 'string').toBe(true);
    }, {
      examples: [
        ['{"access_token":"a","expires_in":1e400}'],
        ['{"access_token":"a","expires_in":1e306}'],
        // Found at FUZZ_RUNS=5000: an expiry of the wrong type must be refused before any arithmetic on it.
        ['{"access_token":"a","expires_in":{"toString":{}}}'],
      ],
    });
  });
});

describe('a stored session', () => {
  it('gives a token or a sync error, however the stored session reads', async () => {
    const nearValidSession = fc
      .record({
        expires_at: fc.oneof(fc.double(), fc.integer(), jsonValue),
        refresh_token: fc.oneof(anyText(), fc.constant(null), jsonValue),
        email: fc.oneof(anyText(), fc.constant(null), jsonValue),
      })
      .map((s) => JSON.stringify({ access_token: 'a', ...s }));
    const stored = fc.oneof(nearValidSession, jsonValue.map((v) => JSON.stringify(v)), anyText());
    const refreshAnswer = fc.constantFrom(200, 400);
    await fuzzAsync(stored, refreshAnswer, async (session, status) => {
      const t = setup(() => (status === 200 ? goodTokens() : json(400, { error: 'invalid_grant' })));
      await t.store.set('auth.session', session);
      const token = await t.auth.accessToken().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      if ('value' in token) expect(typeof token.value === 'string' && token.value.length > 0).toBe(true);
      else expect(token.error).toBeInstanceOf(SyncError);
      await t.store.set('auth.session', session);
      const email = await t.auth.email();
      expect(email === null || typeof email === 'string').toBe(true);
      const at = await t.auth.signedInAt();
      expect(at === null || typeof at === 'number').toBe(true);
      await t.auth.signOut();
    }, {
      examples: [
        ['{', 400],
        ['{"access_token":5,"expires_at":9e15}', 200],
        ['{"access_token":"a","expires_at":{"toString":1}}', 200],
        ['{"access_token":"a","expires_at":9e15,"refresh_token":{"toString":1}}', 200],
      ],
    });
  });

  it('is signed out when the stored session is unreadable or has no usable token', async () => {
    for (const stored of ['{', '{"access_token":5,"expires_at":9e15}']) {
      const t = setup();
      await t.store.set('auth.session', stored);
      await expect(t.auth.accessToken()).rejects.toEqual(new SyncError('sign_in_expired'));
    }
  });

  it('shows no email that is not text', async () => {
    const t = setup();
    await t.store.set('auth.session', '{"access_token":"a","expires_at":9e15,"email":5}');
    expect(await t.auth.email()).toBeNull();
  });

  it('refreshes a session whose expiry is unreadable', async () => {
    const t = setup();
    await t.store.set('auth.session', '{"access_token":"a","expires_at":{"toString":1}}');
    await expect(t.auth.accessToken()).rejects.toEqual(new SyncError('sign_in_expired'));
  });

  it('signs out without a revoke request when the stored refresh token is not text', async () => {
    const t = setup();
    await t.store.set('auth.session', '{"access_token":"a","expires_at":9e15,"refresh_token":{"toString":1}}');
    await t.auth.signOut();
    expect(t.forms).toEqual([]);
    expect(await t.store.get('auth.session')).toBeNull();
  });
});
