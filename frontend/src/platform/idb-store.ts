// A table of an IndexedDB database, asked so that it still answers after the browser has closed it. WebKit keeps every
// page's storage in a process of its own, which iOS ends while the app sleeps. From then on the page's connections fail
// ("The database connection is closing"), and so does opening another ("Connection to Indexed Database server lost.
// Refresh the page to try again"), until the page reloads. A new frame's indexedDB works, and finds everything kept.

export interface IdbStore {
  /** What act's request found, once its transaction has committed. act can run twice, the second leaving what one would. */
  run<T>(mode: IDBTransactionMode, act: (table: IDBObjectStore) => IDBRequest<T>): Promise<T>;
}

interface Connection {
  db: Promise<IDBDatabase>;
  /** The frame whose indexedDB it came from, if not the page's own. It ends when the frame goes. */
  frame: HTMLIFrameElement | null;
  /** How many wait on it. */
  uses: number;
}

export function idbStore(name: string, table: string): IdbStore {
  let opened: Connection | null = null;

  /** From this page's own indexedDB at first, and after that a new frame's. A worker has only its own. */
  function connect(again: boolean): Connection {
    const frame = again && typeof document !== 'undefined' ? document.createElement('iframe') : null;
    if (frame) {
      frame.hidden = true;
      document.body.append(frame);
    }
    const db = new Promise<IDBDatabase>((resolve, reject) => {
      const request = ((frame?.contentWindow as typeof globalThis | null | undefined)?.indexedDB ?? indexedDB).open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(table);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return { db, frame, uses: 0 };
  }

  /** Lets a replaced connection's frame go, once nothing waits on it: what did would never hear. */
  const drop = (connection: Connection) => {
    if (connection !== opened && connection.uses === 0) connection.frame?.remove();
  };

  async function once<T>(connection: Connection, mode: IDBTransactionMode, act: (table: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    connection.uses++;
    try {
      const tx = (await connection.db).transaction(table, mode);
      const request = act(tx.objectStore(table));
      return await new Promise<T>((resolve, reject) => {
        tx.oncomplete = () => resolve(request.result);
        // One the closing store ended has no error of its own.
        tx.onabort = () => reject(tx.error ?? new DOMException('The store closed', 'AbortError'));
      });
    } finally {
      connection.uses--;
      drop(connection);
    }
  }

  return {
    async run(mode, act) {
      const connection = (opened ??= connect(false));
      try {
        return await once(connection, mode, act);
      } catch {
        // Once more on a new connection, which something else asked at the same time may have opened already.
        if (opened === connection) opened = connect(true);
        drop(connection);
        return once(opened, mode, act);
      }
    },
  };
}
