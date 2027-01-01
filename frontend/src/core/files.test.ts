import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixedClock } from './clock';
import { META } from './db';
import type { Db } from './db';
import { createFiles, OpenError, withFiles } from './files';
import type { FilesApi } from './files';
import { getRecord, newId, transact } from './records';
import { openTestDb } from '../platform/node-sqlite';

const NOW = '2026-11-02T15:00:00Z';
const clock = fixedClock(NOW);
let db: Db;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const grant = (id: string) => json(200, { url: `https://bucket.example/u/abc/${id}`, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '3' }, expires_at: NOW });

function setup(api: Partial<FilesApi> = {}) {
  const kept = new Map<string, Blob>();
  const calls: string[] = [];
  const full: FilesApi = {
    usage: async () => json(200, { used_bytes: 240, quota_bytes: 1000 }),
    grantUpload: async (id) => (calls.push(`grant ${id}`), grant(id)),
    grantDownloads: async (ids) => json(200, { files: ids.map((id) => ({ id, url: `https://files.example/${id}`, expires_at: NOW })), missing: [] }),
    put: async (url, _headers, body, progress) => (calls.push(`put ${url}`), progress(body.size), 200),
    get: async () => new Blob(['abc']),
    ...api,
  };
  const store = {
    get: async (id: string) => kept.get(id) ?? null,
    put: async (id: string, f: Blob) => void kept.set(id, f),
    remove: async (id: string) => void kept.delete(id),
    ids: async () => [...kept.keys()],
  };
  const files = createFiles({ db, clock, store, api: full });
  return { files, kept, calls, store };
}

/** A photo added on this device, its bytes kept here, and its record synced unless said otherwise. */
async function photo(kept: Map<string, Blob>, options: { synced?: boolean; bytes?: boolean; id?: string } = {}) {
  const id = await transact(db, clock, async (w) => {
    const task = await w.create('task', { kind: 'inbox', title: 'Fix the gate' });
    return w.create('attachment', { task_id: task, kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x' }, options.id);
  });
  if (options.bytes !== false) kept.set(id, new Blob(['abc']));
  if (options.synced !== false) await db.run('DELETE FROM outbox');
  return id;
}

beforeEach(async () => {
  db = await openTestDb();
  clock.set(NOW);
});

describe('uploads', () => {
  it('puts a synced photo to the link the API grants, then marks it uploaded', async () => {
    const { files, kept, calls } = setup();
    const id = await photo(kept);
    const seen: unknown[] = [];
    files.subscribe(() => seen.push(files.state(id)));
    await files.run();
    expect(calls).toEqual([`grant ${id}`, `put https://bucket.example/u/abc/${id}`]);
    expect(seen).toContainEqual({ kind: 'uploading', sent: 3 });
    expect((await getRecord(db, 'attachment', id))?.uploaded_at).toBe(NOW);
    expect(files.state(id)).toBeNull();
    // Done once: the next run asks for nothing.
    await files.run();
    expect(calls).toHaveLength(2);
  });

  it("waits for its record's sync, and leaves another device's photo to that device", async () => {
    const { files, kept, calls } = setup();
    const id = await photo(kept, { synced: false });
    await files.run();
    expect(calls).toEqual([]);
    // Synced now, beside a photo added on another device, whose bytes aren't here.
    await db.run('DELETE FROM outbox');
    await photo(kept, { bytes: false });
    await files.run();
    expect(calls).toEqual([`grant ${id}`, `put https://bucket.example/u/abc/${id}`]);
  });

  it("says a photo made here is lost once its bytes are gone, and never another device's", async () => {
    const { files, kept, calls } = setup();
    const lost = await photo(kept, { bytes: false });
    // Another device's, which is still to send it, though renamed here.
    const theirs = await photo(kept, { bytes: false });
    await db.run(`UPDATE records SET clocks = replace(clocks, (SELECT value FROM meta WHERE key = '${META.deviceId}'), 'ffffffffffffffff') WHERE id = :id`, { id: theirs });
    await transact(db, clock, (w) => w.set('attachment', theirs, { name: 'Our gate.jpg' }));
    await db.run('DELETE FROM outbox');
    const here = await photo(kept);
    await files.run();
    expect(files.state(lost)).toEqual({ kind: 'lost' });
    expect(files.state(theirs)).toBeNull();
    // The rest still go.
    expect(calls).toEqual([`grant ${here}`, `put https://bucket.example/u/abc/${here}`]);
  });

  it('says one added here is lost as soon as its row finds no bytes, with no sync, and no one else\'s', async () => {
    const { files, kept } = setup();
    const id = await photo(kept, { bytes: false });
    await files.missing(id);
    expect(files.state(id)).toEqual({ kind: 'lost' });
    const theirs = await photo(kept, { bytes: false });
    await db.run(`UPDATE records SET clocks = replace(clocks, (SELECT value FROM meta WHERE key = '${META.deviceId}'), 'ffffffffffffffff') WHERE id = :id`, { id: theirs });
    await files.missing(theirs);
    expect(files.state(theirs)).toBeNull();
  });

  it("doesn't call a photo lost while the store can't be read", async () => {
    const { files, kept, calls, store } = setup();
    const id = await photo(kept);
    const { get } = store;
    store.get = () => Promise.reject(new Error('closed'));
    await files.run();
    expect(files.state(id)).toEqual({ kind: 'waiting' });
    // Answering again, it has the bytes, which go up once.
    store.get = get;
    await files.run();
    await files.run();
    expect(calls).toEqual([`grant ${id}`, `put https://bucket.example/u/abc/${id}`]);
    expect(files.state(id)).toBeNull();
    // One it did call lost isn't, once the store no longer says.
    const other = await photo(kept, { bytes: false });
    await files.run();
    expect(files.state(other)).toEqual({ kind: 'lost' });
    store.get = () => Promise.reject(new Error('closed'));
    await files.run();
    expect(files.state(other)).toEqual({ kind: 'waiting' });
  });

  it("moves on past a file the server has no record of yet, and stops at a failed or malformed grant, marking nothing uploaded", async () => {
    let answer = () => json(404, { error: 'not_found' });
    const { files, kept, calls } = setup({ grantUpload: async (id) => (calls.push(`grant ${id}`), answer()) });
    const ids = [await photo(kept), await photo(kept)].sort();
    await files.run();
    expect(calls).toEqual(ids.map((id) => `grant ${id}`));
    for (const failed of [() => json(500, {}), () => json(200, { headers: {} }), () => json(200, { url: 'https://bucket.example/u' }), () => new Response('<html>')]) {
      calls.length = 0;
      answer = failed;
      await files.run();
      // The rest would fail the same way, so the run stops at the first.
      expect(calls).toEqual([`grant ${ids[0]}`]);
      for (const id of ids) {
        expect(files.state(id)).toEqual({ kind: 'waiting' });
        expect((await getRecord(db, 'attachment', id))?.uploaded_at).toBeUndefined();
      }
    }
    answer = () => grant('x');
    await files.run();
    for (const id of ids) expect((await getRecord(db, 'attachment', id))?.uploaded_at).toBe(NOW);
  });

  it('holds a photo the server found no room for until Retry', async () => {
    let room = false;
    const { files, kept, calls } = setup({
      grantUpload: async (id) => (calls.push(`grant ${id}`), room ? grant(id) : json(403, { error: 'quota_exceeded', used_bytes: 1000, quota_bytes: 1000 })),
    });
    const id = await photo(kept);
    await files.run();
    expect(files.state(id)).toEqual({ kind: 'full' });
    await files.run();
    expect(calls).toHaveLength(1);
    room = true;
    await files.retry(id);
    expect((await getRecord(db, 'attachment', id))?.uploaded_at).toBe(NOW);
  });

  it('holds a photo past the attachments a task may have until Retry, and goes on to the next', async () => {
    let over = true;
    const { files, kept, calls } = setup({
      grantUpload: async (id) => (calls.push(`grant ${id}`), over ? json(400, { error: 'too_many_attachments' }) : grant(id)),
    });
    const ids = [await photo(kept), await photo(kept)].sort();
    await files.run();
    expect(calls).toEqual(ids.map((id) => `grant ${id}`));
    for (const id of ids) expect(files.state(id)).toEqual({ kind: 'tooMany' });
    await files.run();
    expect(calls).toHaveLength(2);
    over = false;
    await files.retry(ids[0]!);
    expect((await getRecord(db, 'attachment', ids[0]!))?.uploaded_at).toBe(NOW);
  });

  it('waits out the hourly limit, then goes by itself', async () => {
    let limited = true;
    const { files, kept, calls } = setup({
      grantUpload: async (id) => (calls.push(`grant ${id}`), limited ? json(429, { error: 'upload_rate', retry_at: '2026-11-02T16:00:00Z' }) : grant(id)),
    });
    const first = await photo(kept);
    const second = await photo(kept);
    await files.run();
    // The rest wait for the same hour, without asking.
    expect(calls).toEqual([`grant ${first}`]);
    expect(files.state(first)).toEqual({ kind: 'limit', from: '2026-11-02T16:00:00Z' });
    await files.run();
    expect(calls).toHaveLength(1);
    limited = false;
    clock.set('2026-11-02T16:00:01Z');
    await files.run();
    for (const id of [first, second]) expect((await getRecord(db, 'attachment', id))?.uploaded_at).toBe('2026-11-02T16:00:01Z');
  });

  it('keeps waiting, offline or when a link has expired, and asks again next time', async () => {
    let offline = true;
    const put = vi.fn(async () => 403);
    const { files, kept } = setup({
      grantUpload: async (id) => {
        if (offline) throw new TypeError('Failed to fetch');
        return grant(id);
      },
      put,
    });
    const id = await photo(kept);
    await files.run();
    expect(files.state(id)).toEqual({ kind: 'waiting' });
    offline = false;
    await files.run();
    expect(put).toHaveBeenCalledTimes(1);
    expect(files.state(id)).toEqual({ kind: 'waiting' });
    put.mockResolvedValue(200);
    await files.run();
    expect((await getRecord(db, 'attachment', id))?.uploaded_at).toBe(NOW);
  });

  it('gives up on a photo whose record changed after its upload was granted, and goes on to the next', async () => {
    const { files, kept, calls } = setup({
      grantUpload: async (id) => (calls.push(`grant ${id}`), calls.length === 1 ? json(409, { error: 'attachment_changed' }) : grant(id)),
    });
    const ids = [await photo(kept), await photo(kept)].sort();
    await files.run();
    expect(files.state(ids[0]!)).toEqual({ kind: 'changed' });
    expect((await getRecord(db, 'attachment', ids[1]!))?.uploaded_at).toBe(NOW);
    // No upload under its id can match again, so it isn't asked for again.
    await files.run();
    expect(calls.filter((c) => c.startsWith('grant'))).toEqual(ids.map((id) => `grant ${id}`));
  });

  it('gives up on a file the API refuses for good', async () => {
    const { files, kept, calls } = setup({ grantUpload: async (id) => (calls.push(id), json(413, { error: 'file_too_large' })) });
    const id = await photo(kept);
    await files.run();
    await files.run();
    expect(files.state(id)).toEqual({ kind: 'refused' });
    expect(calls).toHaveLength(1);
  });
});

describe('opening a file', () => {
  it('uses the copy on this device, or downloads one and keeps it', async () => {
    const get = vi.fn(async () => new Blob(['downloaded']));
    const { files, kept } = setup({ get });
    kept.set('here', new Blob(['kept']));
    expect(await (await files.open('here')).text()).toBe('kept');
    expect(await (await files.open('there')).text()).toBe('downloaded');
    expect(await (await files.open('there')).text()).toBe('downloaded');
    expect(get).toHaveBeenCalledTimes(1);
    expect(kept.has('there')).toBe(true);
  });

  it('says why it cannot: the hourly limit, a file that has gone, or no connection', async () => {
    const limited = setup({ grantDownloads: async () => json(429, { error: 'download_rate', retry_at: '2026-11-02T16:00:00Z' }) });
    await expect(limited.files.open('a')).rejects.toEqual(new OpenError('limit', '2026-11-02T16:00:00Z'));
    const gone = setup({ grantDownloads: async (ids) => json(200, { files: [], missing: ids }) });
    await expect(gone.files.open('a')).rejects.toMatchObject({ reason: 'gone' });
    const offline = setup({ grantDownloads: async () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(offline.files.open('a')).rejects.toMatchObject({ reason: 'offline' });
  });
});

describe('files kept on this device', () => {
  it("removes those whose attachment this device no longer holds, and keeps a removed attachment's until its record goes", async () => {
    const { files, kept } = setup();
    const live = await photo(kept);
    // Removed: Undo can bring it back until its record expires.
    const removed = await photo(kept);
    await transact(db, clock, (w) => w.set('attachment', removed, { deleted_at: NOW }));
    // Expired, or left out of a pull of everything.
    const gone = await photo(kept);
    await db.run('DELETE FROM records WHERE id = :id', { id: gone });
    for (let i = 0; i < 150; i++) kept.set(`left-${i}`, new Blob(['x']));
    expect(await files.sweep()).toBe(151);
    expect([...kept.keys()].sort()).toEqual([live, removed].sort());

    await db.run('DELETE FROM records WHERE id = :id', { id: removed });
    expect(await files.sweep()).toBe(1);
    expect([...kept.keys()]).toEqual([live]);
  });

  it('leaves one whose record is still being written, whenever it lands, and takes it if it never was', async () => {
    const { files, kept, store } = setup();
    const id = newId(clock);
    const save = () => photo(kept, { id });
    // Swept before its record is written, and with its record written as the sweep reads the list.
    await withFiles([id], async () => {
      kept.set(id, new Blob(['abc']));
      expect(await files.sweep()).toBe(0);
    });
    const { ids } = store;
    store.ids = async () => {
      const all = await ids();
      await withFiles([id], save);
      return all;
    };
    expect(await files.sweep()).toBe(0);
    store.ids = ids;
    expect([...kept.keys()]).toEqual([id]);

    await expect(
      withFiles(['never'], async () => {
        kept.set('never', new Blob(['abc']));
        throw new Error('Not saved');
      }),
    ).rejects.toThrow('Not saved');
    expect(await files.sweep()).toBe(1);
    expect([...kept.keys()]).toEqual([id]);
  });
});

describe('usage', () => {
  it("reads the server's numbers, or null where the server has no attachments", async () => {
    expect(await setup().files.usage()).toEqual({ used: 240, quota: 1000 });
    expect(await setup({ usage: async () => json(404, { error: 'not_found' }) }).files.usage()).toBeNull();
  });
});
