// The sync client. One sync pushes the outbox in batches and pulls what this device hasn't seen, repeating until
// both are done. Merging is idempotent, so anything lost or repeated along the way is safe to send again. That's
// why applying a response, clearing the outbox and storing the cursor can be separate steps: a crash between them
// only means the next sync repeats some work.
//
// When this device may hold an older copy of something that has expired, which pulls leave out, the server answers
// with a reset for expired records instead (docs/retention.md). The device then pulls everything without sending,
// drops what didn't come back unless it made it since it last synced, and sends its outbox after.

import { protocol } from '@multiscale/config';
import type { Clock } from './clock';
import { getMeta, META, refreshStatistics, setMeta } from './db';
import { perf } from './perf';
import type { Db, Sql } from './db';
import { applyRemote, parse } from './records';
import { tokenSubject } from './tokenClaims';
import type { Instant, RecordChange } from './types';

// The server's limits, from config/protocol.yaml.
const BATCH_RECORDS = protocol.sync.maxChanges;
/** The server refuses a change over this, measured as its fields' values and clocks in JSON. */
const RECORD_BYTES = protocol.sync.maxRecordBytes;
/** How far the server lets a merged record pass RECORD_BYTES, so one at the limit can still take deleted_at. */
const MERGED_ROOM = protocol.sync.mergedRoomBytes;
/** Well under the 6 MB a request can carry, leaving room for the rest of the request. */
const BATCH_BYTES = protocol.sync.clientBatchBytes;
const REQUEST_TIMEOUT_MS = 30_000;

export type SyncErrorCode =
  | 'offline'
  | 'sign_in_expired'
  | 'sign_in_failed'
  | 'clock_ahead'
  | 'other_account'
  | 'too_large'
  /** The account was deleted, here or on another device: this device's copy is erased and it's signed out. */
  | 'account_deleted'
  /** The server refuses this build for the account, as too old for what it holds: it syncs again once updated. */
  | 'update_required'
  | 'error';

/** A failed sync, by what the user can be told about it. Stored as last_sync_error. */
export class SyncError extends Error {
  constructor(
    readonly code: SyncErrorCode,
    /** For account_deleted, the account that was deleted, from the token that found it, when the token said. */
    readonly account: string | null = null,
    /** For a request a rate limit holds, when it may go again, in epoch milliseconds. */
    readonly retryAt: number | null = null,
  ) {
    super(code);
    this.name = 'SyncError';
  }
}

export interface SyncRequest {
  cursor: number;
  changes: RecordChange[];
  /** This app takes a reset for expired records. Left off while it pulls everything after one. */
  expiry_reset?: boolean;
  /** During a first sync, the snapshot its first response gave: records deleted by then are left out. */
  snapshot?: number;
}

export interface SyncResponse {
  cursor: number;
  more: boolean;
  changes: RecordChange[];
  /** Absent until the server's table is first restored from a backup, and new after each restore. */
  generation?: string;
  /** 'expired' when this device may hold an older copy of an expired record. Nothing it sent was kept. */
  reset?: string;
  /** Answering a device that holds nothing yet: the server's counter, which it sends for the rest of its first sync. */
  snapshot?: number;
}

export type SyncSend = (request: SyncRequest) => Promise<SyncResponse>;

interface OutboxRow {
  record_id: string;
  type: string;
  field: string;
  clock: string;
}

/**
 * A value's size in JSON as the server measures it: Go writes U+2028 and U+2029 as 6-byte escapes, where they are 3 bytes
 * in UTF-8.
 */
export const byteLength = (value: unknown) => {
  const json = JSON.stringify(value);
  return new TextEncoder().encode(json).length + 3 * (json.match(/[\u2028\u2029]/g)?.length ?? 0);
};

/**
 * The next records to send, in id order, up to 99 or BATCH_BYTES. A record too large for the server, or one it has
 * refused this sync, stays in the outbox, set aside and counted in `held`, so it can't hold up the rest. Each record
 * up to `oneByOne` goes alone, to find the one the server refused in a batch. One transaction, so a record and its
 * outbox rows can't be read mid-edit.
 */
function readBatch(db: Db, refused: ReadonlySet<string>, oneByOne: string) {
  return db.transaction(async (tx) => {
    const rows: OutboxRow[] = [];
    const changes: RecordChange[] = [];
    let bytes = 0;
    let held = 0;
    let after = '';
    for (;;) {
      const ids = await tx.all<{ record_id: string }>(
        `SELECT DISTINCT record_id FROM outbox WHERE record_id > :after ORDER BY record_id LIMIT ${BATCH_RECORDS}`,
        { after },
      );
      if (ids.length === 0) return { rows, changes, held, more: false };
      for (const { record_id } of ids) {
        after = record_id;
        let own = await tx.all<OutboxRow>('SELECT record_id, type, field, clock FROM outbox WHERE record_id = :id', { id: record_id });
        const record = await tx.get<{ data: string; clocks: string }>('SELECT data, clocks FROM records WHERE id = :id', { id: record_id });
        const data = record ? parse(record.data) : {};
        const clocks = record ? parse(record.clocks) : {};
        // The latest value, so a field edited twice goes once.
        const change: RecordChange = { type: own[0]!.type, id: record_id, fields: Object.fromEntries(own.map((r) => [r.field, { v: data[r.field] ?? null, c: r.clock }])) };
        // Its expiry goes with every change, as it stands, so the server can tell a change to a record that has expired
        // even when it doesn't hold the record any more.
        if (typeof data.expires_at === 'string' && !change.fields.expires_at && typeof clocks.expires_at === 'string') {
          change.fields.expires_at = { v: data.expires_at, c: clocks.expires_at };
        }
        // The server merges into what it holds, which is all of this, so the whole record has to fit, with its room.
        const whole = byteLength(Object.fromEntries(Object.keys(data).map((f) => [f, { v: data[f], c: clocks[f] }])));
        if (refused.has(record_id) || byteLength(change.fields) > RECORD_BYTES || whole > RECORD_BYTES + MERGED_ROOM) {
          // A deleted record can't be shortened, so its delete goes alone, which the server has room for on what it
          // holds. The rest waits without counting, and is held again if the record comes back.
          const deleted = own.filter((r) => r.field === 'deleted_at');
          if (!data.deleted_at) held++;
          if (!data.deleted_at || deleted.length === 0) continue;
          own = deleted;
          change.fields = { deleted_at: change.fields.deleted_at! };
        }
        const size = byteLength(change);
        if (changes.length > 0 && bytes + size > BATCH_BYTES) return { rows, changes, held, more: true };
        changes.push(change);
        rows.push(...own);
        bytes += size;
        if (changes.length === BATCH_RECORDS || record_id <= oneByOne) return { rows, changes, held, more: true };
      }
    }
  });
}

/**
 * Removes only rows whose clock still matches what was sent, so an edit made during the sync goes next time. One
 * statement, since on the web each one waits its turn in the database worker behind every screen's reads.
 */
function clearSent(db: Db, rows: readonly OutboxRow[]) {
  return db.run(
    `DELETE FROM outbox WHERE (record_id, field, clock) IN (
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(:sent))`,
    { sent: JSON.stringify(rows.map((r) => [r.record_id, r.field, r.clock])) },
  );
}

/** After the server's table was restored from a backup: start over from 0 and queue every field of every record. */
function resetForRestoredServer(db: Db, generation: string) {
  return db.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO outbox (record_id, type, field, clock)
       SELECT r.id, r.type, j.key, j.value FROM records r, json_each(r.clocks) j WHERE true
       ON CONFLICT (record_id, field) DO NOTHING`,
    );
    await setMeta(tx, META.cursor, '0');
    await setMeta(tx, META.generation, generation);
    await tx.run('DELETE FROM meta WHERE key = :key', { key: META.snapshot });
  });
}

/**
 * After a pull of everything that followed a reset for expired records: drops what the server didn't send, with its
 * outbox rows, unless every field of it is still to send, which means this device made it since it last synced. Then
 * stores the cursor. The screens never show an empty app, as they would if it emptied first.
 */
function finishExpiryReset(db: Db, pulled: ReadonlySet<string>, cursor: number) {
  return db.transaction(async (tx) => {
    const pending = new Map<string, Set<string>>();
    for (const { record_id, field } of await tx.all<{ record_id: string; field: string }>('SELECT record_id, field FROM outbox')) {
      pending.set(record_id, (pending.get(record_id) ?? new Set()).add(field));
    }
    const records = await tx.all<{ id: string; clocks: string }>('SELECT id, clocks FROM records');
    const stale = records
      .filter(({ id, clocks }) => !pulled.has(id) && !Object.keys(JSON.parse(clocks) as object).every((field) => pending.get(id)?.has(field)))
      .map(({ id }) => id);
    for (let i = 0; i < stale.length; i += BATCH_RECORDS) {
      const ids = stale.slice(i, i + BATCH_RECORDS);
      const list = ids.map((_, n) => `:id${n}`).join(', ');
      const params = Object.fromEntries(ids.map((id, n) => [`id${n}`, id]));
      await tx.run(`DELETE FROM outbox WHERE record_id IN (${list})`, params);
      await tx.run(`DELETE FROM records WHERE id IN (${list})`, params);
    }
    await setMeta(tx, META.cursor, String(cursor));
  });
}

function assertResponse(res: SyncResponse): void {
  const ok =
    res !== null &&
    typeof res === 'object' &&
    Number.isSafeInteger(res.cursor) &&
    res.cursor >= 0 &&
    typeof res.more === 'boolean' &&
    Array.isArray(res.changes) &&
    res.changes.every((change) => change !== null && typeof change === 'object') &&
    (res.generation === undefined || typeof res.generation === 'string') &&
    (res.reset === undefined || res.reset === 'expired') &&
    (res.snapshot === undefined || (Number.isSafeInteger(res.snapshot) && res.snapshot > 0));
  if (!ok) throw new SyncError('error');
}

/**
 * One full sync. Throws on failure, leaving the outbox and cursor as they were before the failed request. A record too
 * large to send waits in the outbox while the rest syncs, and then the sync throws too_large. So does one the server
 * refuses as too long, which send reports as too_large: its batch goes again one record at a time to find it. Resolves
 * to how many changes it brought down.
 * shortcut: a batch the server refuses for any other reason fails whole every time until edited; send its records one
 * by one on a refusal if that ever happens in practice.
 * shortcut: what the server refused isn't kept between syncs, so each sync finds a held record again with a refused
 * request and its batch one by one. Keep the refused records' clocks if that ever costs too much.
 */
export async function runSync(db: Db, send: SyncSend): Promise<number> {
  const refused = new Set<string>();
  let oneByOne = '';
  let cursor = Number((await getMeta(db, META.cursor)) ?? 0);
  let seen = (await getMeta(db, META.generation)) ?? '';
  // Starting from 0, nothing here can be an older copy of the server's: every id it sends goes in here, and a reset
  // carries on from where the pull is rather than starting over.
  let received: Set<string> | null = cursor === 0 ? new Set() : null;
  // Set while pulling everything after a reset: the ids that came back.
  let pulled: Set<string> | null = null;
  let resets = 0;
  let restores = 0;
  let applied = 0;
  // A pull already asked for, from cursor, sent before the page before it was applied.
  let ahead: Promise<SyncResponse> | null = null;
  // A first sync leaves out records deleted before it began: a delete since has a higher sequence number, so it still
  // comes, and a device that holds nothing has no copy for the delete to reach. Kept until the pull reaches the end, so
  // one that stops part way resumes with it.
  let snapshot = Number((await getMeta(db, META.snapshot)) ?? 0);
  const ask = (from: number, changes: RecordChange[]) =>
    timedSend(send, { cursor: from, changes, ...(pulled ? {} : { expiry_reset: true }), ...(snapshot ? { snapshot } : {}) });
  for (;;) {
    const { rows, changes, held, more } = pulled || ahead ? { rows: [], changes: [], held: 0, more: false } : await readBatch(db, refused, oneByOne);
    const sent = ahead ?? ask(cursor, changes);
    ahead = null;
    let res: SyncResponse;
    try {
      res = await sent;
    } catch (err) {
      // The server refuses a whole request for one record too long, without saying which, so the batch goes again one
      // record at a time, and the one it refuses alone is held. Refused again once held, it can't be held any further.
      const alone = changes.length === 1 ? changes[0]!.id : null;
      if (!(err instanceof SyncError && err.code === 'too_large') || changes.length === 0 || (alone && refused.has(alone))) throw err;
      if (alone) refused.add(alone);
      else oneByOne = changes.at(-1)!.id;
      continue;
    }
    assertResponse(res);
    // A restore shows as a new generation. The cursor check also catches one whose generation was never written, but
    // only until other devices move the counter past this cursor.
    const generation = res.generation ?? '';
    if ((res.cursor < cursor && !res.reset) || generation !== seen) {
      // One real restore can show twice, as a cursor going back before its generation is written and then as the new
      // generation. More than that in one sync is a server answering wrongly, which would otherwise loop forever.
      if (restores++ > 1) throw new SyncError('error');
      await resetForRestoredServer(db, generation);
      cursor = snapshot = 0;
      seen = generation;
      received = pulled = null;
      continue;
    }
    if (res.reset) {
      // A pull sent without expiry_reset is never answered with one, and one reset leaves nothing to reset again.
      if (pulled || resets++ > 0) throw new SyncError('error');
      pulled = received ?? new Set();
      if (!received) cursor = 0;
      continue;
    }
    // A server that claims more without moving the cursor would otherwise loop forever.
    if (res.more && res.cursor === cursor) throw new SyncError('error');
    // Only to a request from 0 that sent nothing, so nothing here can be a copy that one of the left-out deletes reaches.
    if (res.snapshot && received && !snapshot) {
      snapshot = res.snapshot;
      await setMeta(db, META.snapshot, String(snapshot));
    }
    // With nothing to send, the next page comes down while this one is applied, so a first sync takes about as long as
    // the slower of the two rather than their sum. Pages are still applied in order, and a cursor is stored only once
    // its page is, so a crash still only repeats work. Changes made meanwhile go once the pull is done.
    if (res.more && (pulled || (changes.length === 0 && !more && !(await db.get('SELECT 1 FROM outbox LIMIT 1'))))) {
      ahead = ask(res.cursor, []);
      // Awaited on the next turn. If applying this page fails first, its failure has nowhere to go.
      ahead.catch(() => undefined);
    }
    // A pull of everything says which of its pages has more to come, so the search list waits for its end.
    const landing = !!(received || pulled || snapshot) && res.more;
    await applyRemote(db, res.changes, { landing });
    // Every page has every open screen read again. Planned by the statistics of the few records the device opened with,
    // Today's queue on a five-year history read every open task again for each answer, and once the last page was in
    // it ran for minutes in the browser, with the statistics made after the sync queued behind it. SQLite makes them
    // again only when a table has grown tenfold, so this costs nothing on most pages.
    if (landing) await refreshStatistics(db);
    applied += res.changes.length;
    for (const change of res.changes) {
      received?.add(change.id);
      pulled?.add(change.id);
    }
    if (pulled) {
      cursor = res.cursor;
      if (res.more) continue;
      await finishExpiryReset(db, pulled, cursor);
      db.notifyChanged({ source: 'remote' });
      received = pulled = null;
      continue;
    }
    if (rows.length > 0) await clearSent(db, rows);
    await setMeta(db, META.cursor, String(res.cursor));
    cursor = res.cursor;
    if (!res.more && snapshot) {
      await db.run('DELETE FROM meta WHERE key = :key', { key: META.snapshot });
      snapshot = 0;
    }
    if (res.more || more) continue;
    if (held > 0) throw new SyncError('too_large');
    return applied;
  }
}

/**
 * A request, with the sync KPIs of a push (docs/performance.md): sync.send, the request alone, and sync.push, from the
 * first change it carries, which syncRunner starts on that change's commit. A failed push leaves sync.push to the next.
 */
async function timedSend(send: SyncSend, request: SyncRequest): Promise<SyncResponse> {
  if (request.changes.length === 0) return send(request);
  const since = perf.pending('sync.push');
  perf.cancel('sync.push');
  const sent = performance.now();
  try {
    const res = await send(request);
    perf.measure('sync.send', sent);
    if (since !== undefined) perf.measure('sync.push', since);
    return res;
  } catch (err) {
    if (since !== undefined) perf.start('sync.push', Math.min(since, perf.pending('sync.push') ?? since));
    throw err;
  }
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface SyncAuth {
  accessToken(options?: { refresh?: boolean }): Promise<string>;
  expire(): Promise<void>;
}

export interface ApiDeps {
  apiUrl: string;
  auth: SyncAuth;
  fetch: FetchFn;
  /** What every request names besides its sign-in: this build and this device (syncRunner). */
  headers?: () => Promise<Record<string, string>>;
  /** The rate limit every request shares, which holds them all after a 429 that says how long. */
  limit?: RateLimit;
}

/** The longest a rate limit holds requests, whatever it says: a later time, from a wrong clock or header, holds this long. */
const MAX_HOLD_MS = 60 * 60_000;

/** A time in a rate limit's header: seconds from now, or an HTTP date. */
function headerTime(value: string | null | undefined, now: number): number | null {
  const v = value?.trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return now + Number(v) * 1000;
  // An HTTP date names its weekday and month; Date.parse alone reads a bare number such as -5 as a year.
  const at = /[a-z]/i.test(v) ? Date.parse(v) : NaN;
  return Number.isNaN(at) ? null : at;
}

/**
 * When a 429 says to send again, in epoch milliseconds: by Retry-After, else RateLimit-Reset, else the reset RateLimit
 * names (t, or reset in older drafts), and no more than MAX_HOLD_MS away. Null when none says, or the time has passed.
 */
export function retryAt(headers: Headers, now: number): number | null {
  const reset = /(?:^|[;,\s])(?:t|reset)=(\d+)/.exec(headers.get('ratelimit') ?? '')?.[1];
  const at = headerTime(headers.get('retry-after'), now) ?? headerTime(headers.get('ratelimit-reset'), now) ?? headerTime(reset, now);
  return at === null || at <= now ? null : Math.min(at, now + MAX_HOLD_MS);
}

/** Answers made here for requests a rate limit held, which never reached the server. */
const heldAnswers = new WeakSet<Response>();

/**
 * The limit the edge sets on each sign-in token, which counts every request to the API: sync, files, calendar, export,
 * telemetry. After a 429 that says when to send again, each request until then is answered here with a 429 of its own,
 * since sending it would only keep the limit going. A 429 that doesn't say, as the gateway's throttle sends, holds
 * nothing: each caller tries again as it would after any failure.
 */
export function createRateLimit(clock: Pick<Clock, 'now'>) {
  let until = 0;
  // A clock set back since would otherwise hold requests for as long as it went back.
  const heldUntil = (): number | null => {
    const now = clock.now();
    return now < until && until - now <= MAX_HOLD_MS ? until : null;
  };
  return {
    /** When requests may go again, in epoch milliseconds, or null when they may go now. */
    heldUntil,
    /** While held, the 429 a request gets instead of being sent, saying how long is left. Null when it may go. */
    answer(): Response | null {
      const held = heldUntil();
      if (held === null) return null;
      const res = new Response(JSON.stringify({ error: 'rate_limited' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': String(Math.ceil((held - clock.now()) / 1000)) },
      });
      heldAnswers.add(res);
      return res;
    },
    /** Holds requests for as long as a 429 says. */
    observe(res: Response): void {
      if (res.status === 429) until = Math.max(until, retryAt(res.headers, clock.now()) ?? 0);
    },
  };
}

export type RateLimit = ReturnType<typeof createRateLimit>;

/** Whether the API refused a request because the account was deleted, which no refresh can mend. */
const accountDeleted = async (res: Response) =>
  res.status === 401 && ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error === 'account_deleted';

/** POSTs to the API signed in, refreshing the token once on a 401. Throws SyncError: offline, sign_in_expired or account_deleted. */
export function apiPost(deps: ApiDeps, path: string, body?: unknown): Promise<Response> {
  return apiRequest(deps, 'POST', path, body);
}

/** A request to the API signed in, as apiPost makes. */
export async function apiRequest(deps: ApiDeps, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
  const held = deps.limit?.answer();
  if (held) return held;
  const named = await deps.headers?.();
  const post = async (token: string) => {
    try {
      return await deps.fetch(`${deps.apiUrl}${path}`, {
        method,
        headers: { ...named, authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new SyncError('offline');
    }
  };
  let token = await deps.auth.accessToken();
  let res = await post(token);
  if (await accountDeleted(res)) throw new SyncError('account_deleted', tokenSubject(token));
  if (res.status === 401) {
    token = await deps.auth.accessToken({ refresh: true });
    res = await post(token);
    if (await accountDeleted(res)) throw new SyncError('account_deleted', tokenSubject(token));
    if (res.status === 401) {
      await deps.auth.expire();
      throw new SyncError('sign_in_expired');
    }
  }
  deps.limit?.observe(res);
  return res;
}

/**
 * The server's codes for one record it refuses, so the request goes again one record at a time and that record is held:
 * one too long, by its text or as a whole once merged with what other devices sent, which this one may not have pulled
 * yet; and one whose tags, picked tag colours, answered link offers, deadline, time range, Later mark or kept-free
 * days it can't take, which only a changed client sends. And for a request too large as a whole, which no app fills, but whose records each fit alone, so
 * it goes again one at a time like the rest.
 */
const TOO_LONG: unknown[] = [
  'notes_too_long',
  'memo_too_long',
  'record_too_large',
  'request_too_large',
  'invalid_tags',
  'invalid_tag_colours',
  'invalid_link_offers',
  'invalid_deadline',
  'invalid_between',
  'invalid_later',
  'invalid_kept_free_days',
];

/**
 * The real network behind runSync. A record refused as too long is reported as too_large, which runSync holds. A build
 * the server refuses for the account, with a 426, as update_required. A 429 as error, with when the rate limit lets
 * requests go again, if it says.
 * counted hears of each request the server answered, with the characters it sent and received, about its bytes for
 * JSON: each one wakes the radio, which telemetry's app.sync.count reports.
 */
export function createHttpSend(deps: ApiDeps, counted?: (bytes: number) => void): SyncSend {
  return async (request) => {
    const res = await apiPost(deps, '/sync', request);
    const text = await res.text().catch(() => '');
    if (!heldAnswers.has(res)) counted?.(JSON.stringify(request).length + text.length);
    // Push and pull are one request, so a rate limit holds both, and the sync runner syncs again when it ends.
    if (res.status === 429) throw new SyncError('error', null, deps.limit?.heldUntil() ?? null);
    if (res.ok) {
      try {
        return JSON.parse(text) as SyncResponse;
      } catch {
        // Not JSON, such as a captive portal's sign-in page.
        throw new SyncError('error');
      }
    }
    let error: unknown;
    try {
      error = (JSON.parse(text) as { error?: unknown } | null)?.error;
    } catch {
      // Not JSON, such as a proxy's error page.
    }
    throw new SyncError(
      error === 'clock_ahead' ? 'clock_ahead' : error === 'app_update_required' ? 'update_required' : TOO_LONG.includes(error) ? 'too_large' : 'error',
    );
  };
}

export interface SyncStatus {
  lastSyncAt: Instant | null;
  lastError: SyncErrorCode | null;
}

/** Whether the last sync found no one signed in: a sign-in that lapsed or failed, or an account deleted. */
export const isSignedOut = (status: SyncStatus): boolean =>
  status.lastError === 'sign_in_expired' || status.lastError === 'sign_in_failed' || status.lastError === 'account_deleted';

/** Signed in once it has synced, or tried to, and the last try wasn't refused for sign-in. */
export function isSignedIn(status: SyncStatus): boolean {
  const signedOut = isSignedOut(status);
  return !signedOut && !!(status.lastSyncAt || status.lastError);
}

/** How many records have changes this device hasn't sent yet. */
export async function unsyncedChanges(sql: Sql): Promise<number> {
  return (await sql.get<{ n: number }>('SELECT COUNT(DISTINCT record_id) AS n FROM outbox'))?.n ?? 0;
}

/**
 * The same records by id, with the photos and files among `kept`, those this device holds, that haven't uploaded: all
 * that would be lost if this device's copy were erased.
 */
export async function unsyncedIds(sql: Sql, kept: readonly string[]): Promise<string[]> {
  const rows = await sql.all<{ id: string; file: number }>(
    `SELECT DISTINCT record_id AS id, 0 AS file FROM outbox
     UNION ALL SELECT id, 1 FROM attachment WHERE kind IN ('photo', 'file') AND uploaded_at IS NULL AND deleted_at IS NULL`,
  );
  return [...new Set(rows.filter((row) => !row.file || kept.includes(row.id)).map((row) => row.id))];
}

/** What Settings shows. Re-read through useQuery: a finished sync announces a change. */
export async function syncStatus(sql: Sql): Promise<SyncStatus> {
  return {
    lastSyncAt: await getMeta(sql, META.lastSyncAt),
    lastError: (await getMeta(sql, META.lastSyncError)) as SyncErrorCode | null,
  };
}
