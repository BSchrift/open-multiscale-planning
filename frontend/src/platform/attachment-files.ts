// Attachments' bytes kept on this device, in IndexedDB, which the page has on the web, in the Mac app and on iPhone: a
// photo added here until it has uploaded, and any file once it has downloaded, so each is fetched once per device. A
// file goes when its attachment's record leaves the device (Files.sweep in core/files.ts), and all of them when another
// account signs in here.

import type { FileStore } from './types';

const DB = 'multiscale-attachments';
const STORE = 'files';

let opened: Promise<IDBDatabase> | null = null;
const open = () =>
  (opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opened = null;
      reject(request.error);
    };
  }));

async function run<T>(mode: IDBTransactionMode, act: (files: IDBObjectStore) => IDBRequest): Promise<T> {
  const tx = (await open()).transaction(STORE, mode);
  const request = act(tx.objectStore(STORE));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** A file as Safari's private windows keep one: they refuse a Blob, and take its bytes. */
interface Bytes {
  bytes: ArrayBuffer;
  type: string;
}

export const indexedDbFiles: FileStore = {
  get: async (id) => {
    const kept = await run<Blob | Bytes | undefined>('readonly', (files) => files.get(id));
    return !kept ? null : kept instanceof Blob ? kept : new Blob([kept.bytes], { type: kept.type });
  },
  put: async (id, file) => {
    try {
      await run('readwrite', (files) => files.put(file, id));
    } catch {
      const kept: Bytes = { bytes: await file.arrayBuffer(), type: file.type };
      await run('readwrite', (files) => files.put(kept, id));
    }
  },
  remove: async (id) => void (await run('readwrite', (files) => files.delete(id))),
  ids: async () => (await run<IDBValidKey[]>('readonly', (files) => files.getAllKeys())).map(String),
  clear: async () => void (await run('readwrite', (files) => files.clear())),
};
