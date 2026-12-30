// Sign-in: the authorization code flow with PKCE, so no client secret ships in the app. The system browser does the
// sign-in and comes back through a deep link. Everything the device provides is passed in, and tokens only ever live
// in the token store it supplies. The sign-in in progress is stored there too, because the OS may end the app while
// the browser is in front.

import type { Clock } from './clock';
import { claim, rawClaim, tokenSubject } from './tokenClaims';
import { SyncError } from './sync';
import type { FetchFn } from './sync';

const SESSION_KEY = 'auth.session';
const PENDING_KEY = 'auth.pending';
/** A token this close to expiring could lapse on its way to the server. */
const EXPIRY_MARGIN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
/** Shorter where someone waits for the sign-in service only to leave for it. */
const CANCEL_TIMEOUT_MS = 10_000;

interface Session {
  access_token: string;
  refresh_token: string | null;
  expires_at: number;
  /** From the ID token, to tell the person which account they signed in as. */
  email?: string | null;
}

export interface AuthDeps {
  /** The identity provider's base URL. */
  authUrl: string;
  clientId: string;
  redirectUri: string;
  clock: Clock;
  tokens: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
  };
  openExternal(url: string): Promise<void>;
  fetch: FetchFn;
  /**
   * Asks whether the account a lapsed access token was issued to has been deleted, once the identity provider refuses
   * its refresh. Never throws: anything but a yes is a no.
   */
  accountGone?(token: string): Promise<boolean>;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export { tokenSubject };
export type Auth = ReturnType<typeof createAuth>;

export function createAuth(deps: AuthDeps) {
  const { tokens, clock } = deps;
  let refreshing: Promise<string> | null = null;
  /** How many times a session has ended here, or given way to a new sign-in's, so tokens asked for before aren't stored after. */
  let ended = 0;

  const readSession = async () => {
    const stored = await tokens.get(SESSION_KEY);
    let s: Partial<Record<keyof Session, unknown>> | null;
    try {
      s = stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
    // Read field by field, as anything in the store could have been written by another version or cut short.
    if (typeof s?.access_token !== 'string' || !s.access_token) return null;
    return {
      access_token: s.access_token,
      refresh_token: typeof s.refresh_token === 'string' ? s.refresh_token : null,
      // Unreadable, it's refreshed at once.
      expires_at: typeof s.expires_at === 'number' ? s.expires_at : 0,
      email: typeof s.email === 'string' ? s.email : null,
    } satisfies Session;
  };

  const expire = () => {
    ended++;
    return tokens.remove(SESSION_KEY);
  };

  /**
   * Forgets the tokens, and returns them for the rest of signing out. A sign-in under way goes too: one begun before a
   * sign out and finished after it would bring the plan back.
   */
  const forget = async () => {
    await tokens.remove(PENDING_KEY);
    const session = await readSession();
    await expire();
    return session;
  };

  /** The address that ends the sign-in page's own session in the browser, then comes back to `to`. */
  const logoutUrl = (to: string) => `${deps.authUrl}/logout?${new URLSearchParams({ client_id: deps.clientId, logout_uri: to })}`;

  const revoke = (token: string, init: RequestInit) =>
    deps.fetch(`${deps.authUrl}/oauth2/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, client_id: deps.clientId }).toString(),
      ...init,
    });

  /**
   * Stores what the token endpoint returned, or throws with the response's status for the caller to judge. since is what
   * `ended` said when the caller began: signed out meanwhile, nothing is stored.
   */
  async function requestTokens(form: Record<string, string>, previous: Session | null, since: number): Promise<string> {
    let res: Response;
    try {
      res = await deps.fetch(`${deps.authUrl}/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: deps.clientId, ...form }).toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new SyncError('offline');
    }
    if (res.status === 400 || res.status === 401) throw new SyncError('sign_in_expired');
    if (!res.ok) throw new SyncError('error');
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; refresh_token?: unknown; id_token?: unknown; expires_in?: unknown } | null;
    // An expiry past what a number holds would be stored as null, and every request would refresh.
    const expiresAt = typeof body?.expires_in === 'number' ? clock.now() + body.expires_in * 1000 : NaN;
    if (typeof body?.access_token !== 'string' || !body.access_token || !Number.isFinite(expiresAt)) throw new SyncError('error');
    const session: Session = {
      access_token: body.access_token,
      // The refresh grant usually leaves these out, and the existing ones stay good.
      refresh_token: typeof body.refresh_token === 'string' ? body.refresh_token : (previous?.refresh_token ?? null),
      expires_at: expiresAt,
      email: (typeof body.id_token === 'string' ? claim(body.id_token, 'email') : null) ?? previous?.email ?? null,
    };
    if (since !== ended) throw new SyncError('sign_in_expired');
    if (!previous) ended++;
    await tokens.set(SESSION_KEY, JSON.stringify(session));
    return session.access_token;
  }

  async function refresh(session: Session, since: number): Promise<string> {
    if (!session.refresh_token) {
      await expire();
      throw new SyncError('sign_in_expired');
    }
    try {
      return await requestTokens({ grant_type: 'refresh_token', refresh_token: session.refresh_token }, session, since);
    } catch (err) {
      // Only a refused token ends the session: being offline must not sign anyone out.
      if (err instanceof SyncError && err.code === 'sign_in_expired' && since === ended) {
        await expire();
        // Refused because the account was deleted on another device, while this one's token lapsed: it can't sync to
        // find out, so it asks with the lapsed token.
        if (await deps.accountGone?.(session.access_token).catch(() => false)) {
          throw new SyncError('account_deleted', tokenSubject(session.access_token));
        }
      }
      throw err;
    }
  }

  /** Ends a forgotten session: the sign-in page's own in the browser, and its refresh token. */
  const endSession = async (session: Session | null) => {
    await deps.openExternal(logoutUrl(deps.redirectUri)).catch(() => undefined);
    if (session?.refresh_token) await revoke(session.refresh_token, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch(() => undefined);
  };

  return {
    /**
     * Sends the user to the browser. The result arrives later through handleRedirect. again asks them to sign in even
     * when the browser is still signed in, as deleting an account needs a sign-in of the last few minutes.
     */
    async signIn(options: { again?: boolean } = {}): Promise<void> {
      const verifier = randomString();
      const state = randomString();
      await tokens.set(PENDING_KEY, JSON.stringify({ verifier, state }));
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: deps.clientId,
        redirect_uri: deps.redirectUri,
        scope: 'openid',
        state,
        code_challenge: base64url(new Uint8Array(digest)),
        code_challenge_method: 'S256',
      });
      // The sign-in pages remember a browser for an hour. /logout ends that, then goes on to a sign-in with this query.
      await deps.openExternal(`${deps.authUrl}${options.again ? '/logout' : '/oauth2/authorize'}?${query}`);
    },

    /** Finishes a sign-in from a deep link. False if the link is something else; throws if the sign-in failed. */
    async handleRedirect(url: string): Promise<boolean> {
      const since = ended;
      const i = url.indexOf('?');
      const target = i < 0 ? url : url.slice(0, i);
      const queryString = i < 0 ? '' : url.slice(i + 1);
      // With nothing on it, it's the browser coming back from signOut.
      if (target !== deps.redirectUri || !queryString) return false;
      const query = new URLSearchParams(queryString.split('#')[0]);
      const stored = await tokens.get(PENDING_KEY);
      const pending = stored ? (JSON.parse(stored) as { verifier?: unknown; state?: unknown } | null) : null;
      // The state proves this callback answers the sign-in started here, not one forged by another app or page.
      if (typeof pending?.state !== 'string' || typeof pending.verifier !== 'string' || query.get('state') !== pending.state) {
        throw new Error('Sign-in callback does not match a sign-in in progress');
      }
      await tokens.remove(PENDING_KEY);
      const code = query.get('code');
      if (!code) throw new Error('Sign-in was not completed');
      await requestTokens({ grant_type: 'authorization_code', code, code_verifier: pending.verifier, redirect_uri: deps.redirectUri }, null, since);
      return true;
    },

    /** A usable access token, refreshed if needed. Throws SyncError: sign_in_expired, offline or error. */
    async accessToken(options: { refresh?: boolean } = {}): Promise<string> {
      const since = ended;
      const session = await readSession();
      if (!session) throw new SyncError('sign_in_expired');
      if (!options.refresh && session.expires_at - EXPIRY_MARGIN_MS > clock.now()) return session.access_token;
      refreshing ??= refresh(session, since).finally(() => {
        refreshing = null;
      });
      return refreshing;
    },

    /** The signed-in account's email, or null when signed out or the identity provider didn't say. */
    email: async () => (await readSession())?.email ?? null,

    /** The signed-in account, without asking for a fresh token, or null when signed out. */
    account: async () => tokenSubject((await readSession())?.access_token ?? ''),

    /** When the person last signed in, in epoch milliseconds, from the token's auth_time, which a refresh keeps. */
    async signedInAt(): Promise<number | null> {
      const session = await readSession();
      const at = session ? rawClaim(session.access_token, 'auth_time') : null;
      return typeof at === 'number' && at > 0 ? at * 1000 : null;
    },

    /** Forgets the tokens. Local data stays. */
    expire,

    /**
     * Forgets the tokens, ends the sign-in page's own session in the browser so the next sign-in asks again, possibly
     * for another account, and revokes the refresh token so no copy of it still works. Local data stays.
     * shortcut: offline, the revoke is skipped and the refresh token stays good until it lapses; queue it for the next
     * time online if that matters.
     */
    signOut: async (): Promise<void> => endSession(await forget()),

    // The same, a step at a time, for a sign out that erases (signOut.ts), a browser's in its own tab.
    forget,
    endSession,
    logoutUrl,
    /**
     * Revokes a forgotten session's refresh token. Resolves to whether the sign-in service could be reached, which it
     * finds out with no session too: no-cors, since any answer will do, even one the page may not read.
     */
    cancel: (session: Session | null): Promise<boolean> =>
      revoke(session?.refresh_token ?? '', { mode: 'no-cors', signal: AbortSignal.timeout(CANCEL_TIMEOUT_MS) }).then(
        () => true,
        () => false,
      ),
  };
}
