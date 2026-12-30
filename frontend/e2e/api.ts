import type { BrowserContext, Page } from '@playwright/test';

/** An OpenTelemetry event as the app sent it, with its attributes' values unwrapped. */
export interface SentEvent {
  name: string;
  attributes: Record<string, string | number | boolean>;
}

type OtlpValue = { stringValue?: string; intValue?: string | number; doubleValue?: number; boolValue?: boolean };

function sentEvents(body: string | null): SentEvent[] {
  const logs = JSON.parse(body ?? '{}') as {
    resourceLogs?: { scopeLogs?: { logRecords?: { eventName?: string; attributes?: { key: string; value: OtlpValue }[] }[] }[] }[];
  };
  return (logs.resourceLogs ?? []).flatMap((resource) =>
    (resource.scopeLogs ?? []).flatMap((scope) =>
      (scope.logRecords ?? []).map((record) => ({
        name: record.eventName ?? '',
        attributes: Object.fromEntries(
          (record.attributes ?? []).map(({ key, value }) => [key, value.intValue !== undefined ? Number(value.intValue) : (value.doubleValue ?? value.boolValue ?? value.stringValue ?? '')]),
        ),
      })),
    ),
  );
}

/**
 * A stand-in for the API, on its own origin as the real one is, with nothing new for each sync. It counts the syncs the
 * app was answered, the bytes of JSON they carried, both ways, and how many changes the last one pushed, and keeps the
 * telemetry the app sends. isApi picks the
 * requests it answers: by default, those to any origin but the page's.
 */
export async function standInApi(context: BrowserContext, baseURL: string, isApi = (url: URL) => url.origin !== new URL(baseURL).origin) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, x-multiscale-build, x-multiscale-device' };
  const api = { asked: 0, syncs: 0, bytes: 0, pushed: 0, events: [] as SentEvent[] };
  // Counted as the page gets each answer, not as the stand-in sends it. Playwright's clock also runs the app's request
  // timeout, so a clock run past it gives up on a sync still in flight, which the app then never counts as answered.
  context.on('response', (response) => {
    if (response.request().method() === 'POST' && response.url().endsWith('/sync')) api.syncs++;
  });
  await context.route(
    (url) => isApi(url),
    (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (request.url().endsWith('/v1/logs')) {
        api.events.push(...sentEvents(request.postData()));
        return route.fulfill({ headers: cors, contentType: 'application/json', body: '{}' });
      }
      const body = JSON.stringify({ cursor: 0, more: false, changes: [] });
      if (request.url().endsWith('/sync')) {
        api.asked++;
        api.pushed = (JSON.parse(request.postData() ?? '{}') as { changes?: unknown[] }).changes?.length ?? 0;
        api.bytes += Buffer.byteLength(request.postData() ?? '') + Buffer.byteLength(body);
      }
      return route.fulfill({ headers: cors, contentType: 'application/json', body });
    },
  );
  return api;
}

/** Takes the browser build's sign-in away, as one that has run out. It holds from the next sync or load. */
export async function loseSignIn(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('multiscale-dev', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('files', 'readwrite');
          tx.objectStore('files').delete('token:auth.session');
          tx.oncomplete = () => (open.result.close(), resolve());
        };
      }),
  );
}

/**
 * Signs the app in as the account the token names, as a sign-in leaves it: the browser build's session in IndexedDB, the
 * Mac app's in its keychain. It holds from the next load.
 */
export async function signIn(page: Page): Promise<void> {
  const token = ['e30', Buffer.from(JSON.stringify({ sub: 'e2e-user' })).toString('base64url'), 'signature'].join('.');
  await page.evaluate(async (accessToken) => {
    // A day from the page's own clock, which a test may have set.
    const session = JSON.stringify({ access_token: accessToken, refresh_token: null, expires_at: Date.now() + 86_400_000 });
    const mac = (window as unknown as { multiscaleElectron?: { tokens: { set(key: string, value: string): Promise<void> } } }).multiscaleElectron;
    if (mac) return mac.tokens.set('auth.session', session);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('multiscale-dev', 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put(session, 'token:auth.session');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }, token);
}
