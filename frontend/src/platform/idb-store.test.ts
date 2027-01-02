import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileStore } from './types';

// IndexedDB as far as the stores here use it, with the process WebKit keeps it in, which a test can end as iOS does while
// the app sleeps. What was kept stays, every page and frame open then is refused from there on, and a new frame isn't.
let kept: Map<string, unknown>;
let connections: Connection[];
let frames: Frame[];
/** Ends a transaction in place of its commit. */
let failing: ('closed' | 'full')[];
/** While true, no frame gets a connection either. */
let broken: boolean;

const lost = () => new DOMException('Connection to Indexed Database server lost. Refresh the page to try again', 'UnknownError');

class Connection {
  constructor(readonly origin: Origin) {
    connections.push(this);
  }
  transaction() {
    if (this.origin.dead) throw new DOMException("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.", 'InvalidStateError');
    const tx = { error: null as DOMException | null, oncomplete: () => {}, onabort: () => {}, objectStore: () => table };
    const fail = failing.shift();
    const ask = (act: () => unknown) => {
      const request = { result: undefined as unknown };
      queueMicrotask(() => {
        // A frame that has gone hears nothing more.
        if (this.origin.removed) return;
        if (fail === 'full') tx.error = new DOMException('Full', 'QuotaExceededError');
        if (fail || this.origin.dead) return tx.onabort();
        request.result = act();
        tx.oncomplete();
      });
      return request;
    };
    const table = {
      get: (id: string) => ask(() => kept.get(id)),
      put: (value: unknown, id: string) => ask(() => kept.set(id, value)),
      delete: (id: string) => ask(() => kept.delete(id)),
      getAllKeys: () => ask(() => [...kept.keys()]),
      clear: () => ask(() => kept.clear()),
    };
    return tx;
  }
}

class Origin {
  dead = false;
  removed = false;
  indexedDB = {
    open: () => {
      const request = { result: undefined as unknown, error: null as DOMException | null, onsuccess: () => {}, onerror: () => {} };
      queueMicrotask(() => {
        if (this.dead || broken) return (request.error = lost()), request.onerror();
        request.result = new Connection(this);
        request.onsuccess();
      });
      return request;
    },
  };
}
class Frame {
  hidden = false;
  contentWindow = new Origin();
  remove() {
    this.contentWindow.removed = true;
  }
}

let page: Origin;
const shown = () => frames.filter((f) => !f.contentWindow.removed);
/** The process that holds the storage ends. */
const end = () => [page, ...frames.map((f) => f.contentWindow)].forEach((o) => (o.dead = true));

let files: FileStore;
let tokens: typeof import('./web-file');
beforeEach(async () => {
  kept = new Map();
  connections = [];
  frames = [];
  failing = [];
  broken = false;
  page = new Origin();
  vi.stubGlobal('indexedDB', page.indexedDB);
  vi.stubGlobal('document', { createElement: () => frames[frames.push(new Frame()) - 1], body: { append() {} } });
  vi.resetModules();
  files = (await import('./attachment-files')).indexedDbFiles;
  tokens = await import('./web-file');
});
afterEach(() => vi.unstubAllGlobals());

const photo = new Blob(['abc'], { type: 'image/jpeg' });

describe("the page's stores, once iOS has ended the process that holds them", () => {
  for (const [how, close] of [
    ['while nothing was asked', end],
    ['under a transaction', () => void failing.push('closed')],
  ] as const) {
    it(`keep, read, list, remove and clear files, each time it ends (${how})`, async () => {
      await files.put('a', photo);
      close();
      await files.put('b', photo);
      expect([...kept.keys()]).toEqual(['a', 'b']);
      close();
      const back = (await files.get('a'))!;
      expect([back.type, await back.text()]).toEqual(['image/jpeg', 'abc']);
      close();
      expect(await files.ids()).toEqual(['a', 'b']);
      close();
      await files.remove('a');
      expect([...kept.keys()]).toEqual(['b']);
      close();
      await files.clear();
      expect(kept.size).toBe(0);
      // Each in a new hidden frame, and only the last one stays.
      expect(frames).toHaveLength(5);
      expect(frames.every((f) => f.hidden)).toBe(true);
      expect(shown()).toEqual([frames[4]]);
    });
  }

  it('still have the sign-in kept before, and keep a new one', async () => {
    await tokens.put('token:auth.session', 'before');
    end();
    expect(await tokens.get('token:auth.session')).toBe('before');
    end();
    await tokens.put('token:auth.session', 'after');
    end();
    await tokens.remove('token:auth.session');
    expect(await tokens.get('token:auth.session')).toBeUndefined();
  });

  it('open once for everything asked at the same time', async () => {
    await files.put('a', photo);
    end();
    await Promise.all([files.put('b', photo), files.get('a'), files.ids()]);
    expect(connections).toHaveLength(2);
    expect(frames).toHaveLength(1);
  });

  it('let a frame go only once nothing waits on it', async () => {
    end();
    await files.ids();
    expect(shown()).toEqual([frames[0]]);
    // The first fails and moves on to a new frame while the second is still waiting on this one.
    failing.push('full');
    await Promise.all([files.put('a', photo), files.ids()]);
    expect(shown()).toEqual([frames[1]]);
  });

  it('try once more, then say why, and work again once the store does', async () => {
    await files.put('a', photo);
    end();
    broken = true;
    await expect(files.ids()).rejects.toThrow('Connection to Indexed Database server lost');
    await expect(files.get('a')).rejects.toThrow('Connection to Indexed Database server lost');
    expect(shown()).toHaveLength(1);
    broken = false;
    expect(await files.ids()).toEqual(['a']);
    failing.push('full', 'full');
    await expect(files.put('b', photo)).rejects.toThrow('Full');
    failing.push('closed', 'closed');
    await expect(files.ids()).rejects.toThrow('The store closed');
  });
});

describe('the files kept on this device', () => {
  it('are kept as bytes, and read back from an app that kept a Blob', async () => {
    await files.put('a', photo);
    expect(kept.get('a')).toEqual({ bytes: await photo.arrayBuffer(), type: 'image/jpeg' });
    kept.set('old', photo);
    expect(await files.get('old')).toBe(photo);
    expect(await files.get('none')).toBeNull();
  });
});
