// Attachments' files: up to private storage once their record has synced, and down again the first time they're
// opened on a device. The API checks each upload against the record the server has, so an upload waits for its
// record's sync, and runs after each one. Its state on each row is this device's alone, kept here, not synced.
//
//   const files = createFiles({ db, clock, store, api });
//   files.run();                 // after a sync: uploads what's waiting
//   files.state(id);             // { kind: 'uploading', sent } and so on, for the row
//   await files.open(id);        // the bytes, downloaded once and kept
//   await files.sweep();         // after expiry: removes the bytes of attachments that went

import { parseClock } from './clock';
import type { Clock } from './clock';
import { nowInstant } from './dates';
import { getMeta, META } from './db';
import type { Db } from './db';
import { transact } from './records';
import type { Instant } from './types';

/** Where a photo's or file's bytes are kept on this device. */
export interface FileBytes {
  get(id: string): Promise<Blob | null>;
  put(id: string, file: Blob): Promise<void>;
  remove(id: string): Promise<void>;
  /** The ids of every file kept. */
  ids(): Promise<string[]>;
}

/** The API's /files routes, and the plain requests to storage its links are for. Each throws when offline. */
export interface FilesApi {
  usage(): Promise<Response>;
  grantUpload(id: string): Promise<Response>;
  grantDownloads(ids: readonly string[]): Promise<Response>;
  /** PUTs the bytes to a granted link, reporting bytes sent, and resolves to the HTTP status. */
  put(url: string, headers: Record<string, string>, body: Blob, progress: (sent: number) => void): Promise<number>;
  get(url: string): Promise<Blob>;
}

export type UploadState =
  /** Its record hasn't reached the server yet, the device is offline, or a link expired: it goes with the next sync. */
  | { kind: 'waiting' }
  | { kind: 'uploading'; sent: number }
  /** The server found storage full. It waits for Retry. */
  | { kind: 'full' }
  /** Its task or note has more attachments than one may have, as two devices adding at once can make. It waits for Retry. */
  | { kind: 'tooMany' }
  /** Past this hour's uploads: it goes by itself from then. */
  | { kind: 'limit'; from: Instant }
  /** Refused for good, as a type or size no app sends. */
  | { kind: 'refused' }
  /** Its record changed after its upload was granted, so no upload under its id can match. Refused for good. */
  | { kind: 'changed' }
  /** Added on this device, which no longer has its bytes, so no device will ever send it. */
  | { kind: 'lost' };

export interface Usage {
  used: number;
  quota: number;
}

/** Why a file can't be opened. */
export class OpenError extends Error {
  constructor(
    readonly reason: 'offline' | 'gone' | 'limit',
    readonly from?: Instant,
  ) {
    super(reason);
  }
}

interface Pending {
  id: string;
}

const body = async (res: Response) => (await res.json().catch(() => null)) as Record<string, unknown> | null;

const BATCH = 100;

/** Files being kept whose records are still to be written. */
const arriving = new Set<string>();

/**
 * Runs a write that keeps files under these ids first, and then makes the records that name them, as any must: a record
 * without its file is a name that never opens, on any device. No sweep takes a file between the two.
 */
export async function withFiles<T>(ids: readonly string[], write: () => Promise<T>): Promise<T> {
  ids.forEach((id) => arriving.add(id));
  try {
    return await write();
  } finally {
    ids.forEach((id) => arriving.delete(id));
  }
}

export function createFiles(deps: { db: Db; clock: Clock; store: FileBytes; api: FilesApi }) {
  const { db, clock, store, api } = deps;
  const states = new Map<string, UploadState>();
  const listeners = new Set<() => void>();
  const set = (id: string, state: UploadState | null) => {
    if (state) states.set(id, state);
    else states.delete(id);
    listeners.forEach((l) => l());
  };
  let running: Promise<void> | null = null;
  let again = false;
  // How many times this device's files have been erased, so one asked for before isn't kept after.
  let erased = 0;
  // Past this hour's uploads, until then: every row waits for it.
  let limitedUntil: Instant | null = null;

  /** Photos and files added on this device that haven't gone up, whose records the server already has. */
  const pending = () =>
    db.all<Pending>(
      `SELECT a.id FROM attachment a
       WHERE a.kind IN ('photo', 'file') AND a.uploaded_at IS NULL AND a.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.record_id = a.id)
       ORDER BY a.id`,
    );

  /** Whether this device added it, by the clock its kind was written with, which nothing writes again. */
  async function addedHere(id: string): Promise<boolean> {
    const made = await db.get<{ clock: string | null }>("SELECT json_extract(clocks, '$.kind') AS clock FROM records WHERE id = :id", { id });
    return !!made?.clock && parseClock(made.clock).device === (await getMeta(db, META.deviceId));
  }

  async function uploadOne(id: string): Promise<'next' | 'stop' | 'limit'> {
    const state = states.get(id);
    if (state?.kind === 'full' || state?.kind === 'tooMany' || state?.kind === 'refused' || state?.kind === 'changed') return 'next';
    const bytes = await store.get(id);
    // Without them here, it's another device's to upload, or lost.
    if (!bytes) return (await addedHere(id)) && set(id, { kind: 'lost' }), 'next';
    const res = await api.grantUpload(id);
    const answer = await body(res);
    if (res.status === 403 && answer?.error === 'quota_exceeded') return set(id, { kind: 'full' }), 'next';
    if (res.status === 400 && answer?.error === 'too_many_attachments') return set(id, { kind: 'tooMany' }), 'next';
    if (res.status === 429 && typeof answer?.retry_at === 'string') {
      limitedUntil = answer.retry_at;
      return 'limit';
    }
    if (res.status === 404) return set(id, { kind: 'waiting' }), 'next';
    if (res.status === 409 && answer?.error === 'attachment_changed') return set(id, { kind: 'changed' }), 'next';
    if ([400, 413, 415].includes(res.status)) return set(id, { kind: 'refused' }), 'next';
    if (!res.ok || typeof answer?.url !== 'string' || !answer.headers || typeof answer.headers !== 'object') {
      set(id, { kind: 'waiting' });
      return 'stop';
    }
    set(id, { kind: 'uploading', sent: 0 });
    const status = await api.put(answer.url, answer.headers as Record<string, string>, bytes, (sent) => set(id, { kind: 'uploading', sent }));
    if (status !== 200) {
      // An expired link or a refused PUT: the next run asks again.
      set(id, { kind: 'waiting' });
      return 'stop';
    }
    await transact(db, clock, (w) => w.set('attachment', id, { uploaded_at: nowInstant(clock) }));
    set(id, null);
    return 'next';
  }

  async function runOnce(): Promise<void> {
    const waiting = await pending();
    for (const { id } of waiting) {
      if (limitedUntil && Date.parse(limitedUntil) > clock.now()) {
        const from = limitedUntil;
        for (const row of waiting) if (states.get(row.id)?.kind !== 'full') set(row.id, { kind: 'limit', from });
        return;
      }
      try {
        const next = await uploadOne(id);
        if (next === 'stop') return;
        // Asked again with the hour known, every row waits for it.
        if (next === 'limit') return runOnce();
      } catch {
        // Offline: everything waits for the next sync.
        set(id, { kind: 'waiting' });
        return;
      }
    }
  }

  /** Uploads what's waiting, one at a time. Called after each sync, so each record is on the server first. */
  function run(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await runOnce();
      } while (again);
    })().finally(() => (running = null));
    return running;
  }

  return {
    run,
    /** Resolves once the uploads under way, if any, have finished or failed. */
    settled: (): Promise<void> => running ?? Promise.resolve(),
    /** This device's upload state for a row, or null when there's nothing to say. */
    state: (id: string): UploadState | null => states.get(id) ?? null,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Tries an upload again that was held for storage or for the attachments a task may have. */
    retry(id: string): Promise<void> {
      set(id, { kind: 'waiting' });
      return run();
    },
    /** This device has no bytes for one not uploaded, as its store has just answered: if it added it, it's lost. */
    async missing(id: string): Promise<void> {
      if (!states.has(id) && (await addedHere(id))) set(id, { kind: 'lost' });
    },
    /** The storage used and allowed, or null where the server has no attachments. */
    async usage(): Promise<Usage | null> {
      const res = await api.usage();
      const answer = await body(res);
      if (!res.ok || typeof answer?.used_bytes !== 'number' || typeof answer.quota_bytes !== 'number') return null;
      return { used: answer.used_bytes, quota: answer.quota_bytes };
    },
    /** A photo's or file's bytes, from this device, or downloaded the first time and kept. Throws OpenError. */
    async open(id: string): Promise<Blob> {
      const since = erased;
      const kept = await store.get(id);
      if (kept) return kept;
      let res: Response;
      try {
        res = await api.grantDownloads([id]);
      } catch {
        throw new OpenError('offline');
      }
      const answer = await body(res);
      if (res.status === 429) throw new OpenError('limit', typeof answer?.retry_at === 'string' ? answer.retry_at : undefined);
      const granted = Array.isArray(answer?.files) ? (answer.files as { id?: unknown; url?: unknown }[]).find((f) => f.id === id) : undefined;
      if (!res.ok || typeof granted?.url !== 'string') throw new OpenError(res.ok ? 'gone' : 'offline');
      let file: Blob;
      try {
        file = await api.get(granted.url);
      } catch {
        throw new OpenError('offline');
      }
      if (since !== erased) throw new OpenError('gone');
      await store.put(id, file);
      return file;
    },
    /** This device's files are about to be erased: none on its way down is kept. */
    erasing: () => void erased++,
    /**
     * Removes the files kept here whose attachment this device no longer holds: expired, or left out of a pull of
     * everything. A removed attachment's record stays until it expires, and its file with it, so Undo brings back both.
     * A new attachment's file is kept before its record is written, and stays meanwhile (withFiles).
     * Returns how many it removed.
     */
    async sweep(): Promise<number> {
      const ids = await store.ids();
      // As of that list: one that's done arriving by now has its record, read next.
      const coming = new Set(arriving);
      let removed = 0;
      for (let i = 0; i < ids.length; i += BATCH) {
        const batch = ids.slice(i, i + BATCH);
        const params = Object.fromEntries(batch.map((id, n) => [`id${n}`, id]));
        const list = batch.map((_, n) => `:id${n}`).join(', ');
        const held = new Set((await db.all<{ id: string }>(`SELECT id FROM records WHERE type = 'attachment' AND id IN (${list})`, params)).map((r) => r.id));
        for (const id of batch) {
          if (held.has(id) || coming.has(id)) continue;
          await store.remove(id);
          removed++;
        }
      }
      return removed;
    },
  };
}

export type Files = ReturnType<typeof createFiles>;
