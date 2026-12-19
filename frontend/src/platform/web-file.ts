// The browser build's IndexedDB store, which the page and the OPFS worker (opfs.worker.ts) both open. It holds sign-in,
// and the database file of a browser without OPFS, which a bundle from before OPFS kept too.

export const STORE = 'files';
/** The whole database file. */
export const FILE = 'multiscale.sqlite';

export function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('multiscale-dev', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function get<T>(key: string): Promise<T | undefined> {
  const files = (await openStore()).transaction(STORE).objectStore(STORE);
  return new Promise((resolve, reject) => {
    const request = files.get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
}

/** Writes every value in one transaction, and resolves once it has committed. */
export async function put(values: Record<string, unknown>): Promise<void> {
  const tx = (await openStore()).transaction(STORE, 'readwrite');
  for (const [key, value] of Object.entries(values)) tx.objectStore(STORE).put(value, key);
  return committed(tx);
}

/** Resolves once the key's removal has committed. */
export async function remove(key: string): Promise<void> {
  const tx = (await openStore()).transaction(STORE, 'readwrite');
  tx.objectStore(STORE).delete(key);
  return committed(tx);
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
