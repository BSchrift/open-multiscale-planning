// The browser build's IndexedDB store, which the page and the OPFS worker (opfs.worker.ts) both open. It holds sign-in,
// and the database file of a browser without OPFS, which a bundle from before OPFS kept too.

import { idbStore } from './idb-store';

export const STORE = 'files';
/** The whole database file. */
export const FILE = 'multiscale.sqlite';

const store = idbStore('multiscale-dev', STORE);

export const get = <T>(key: string): Promise<T | undefined> => store.run('readonly', (table) => table.get(key) as IDBRequest<T | undefined>);

/** Resolves once the value has committed. */
export const put = async (key: string, value: unknown): Promise<void> => void (await store.run('readwrite', (table) => table.put(value, key)));

/** Resolves once the key's removal has committed. */
export const remove = (key: string): Promise<void> => store.run('readwrite', (table) => table.delete(key));
