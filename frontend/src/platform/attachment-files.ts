// Attachments' bytes kept on this device, in IndexedDB, which the page has on the web, in the Mac app and on iPhone: a
// photo added here until it has uploaded, and any file once it has downloaded, so each is fetched once per device. A
// file goes when its attachment's record leaves the device (Files.sweep in core/files.ts), and all of them when another
// account signs in here.

import { idbStore } from './idb-store';
import type { FileStore } from './types';

const files = idbStore('multiscale-attachments', 'files');

/**
 * As files are kept: their bytes, not a Blob, whose own bytes WebKit holds outside the page, where they can go before it's
 * written. Safari's private windows refuse a Blob too. Apps from before kept one.
 */
interface Bytes {
  bytes: ArrayBuffer;
  type: string;
}

export const indexedDbFiles: FileStore = {
  get: async (id) => {
    const kept = await files.run<Blob | Bytes | undefined>('readonly', (table) => table.get(id));
    // Not by instanceof: a Blob from another frame's indexedDB isn't this page's Blob.
    return !kept ? null : 'arrayBuffer' in kept ? kept : new Blob([kept.bytes], { type: kept.type });
  },
  put: async (id, file) => {
    const kept: Bytes = { bytes: await file.arrayBuffer(), type: file.type };
    await files.run('readwrite', (table) => table.put(kept, id));
  },
  remove: async (id) => void (await files.run('readwrite', (table) => table.delete(id))),
  ids: async () => (await files.run('readonly', (table) => table.getAllKeys())).map(String),
  clear: async () => void (await files.run('readwrite', (table) => table.clear())),
};
