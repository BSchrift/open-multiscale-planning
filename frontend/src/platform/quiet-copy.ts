// When the OPFS worker (opfs.worker.ts) copies the database to IndexedDB: once QUIET_MS has passed with no change.
// Apart from the worker so its tests can run it on a clock they control. Playwright's clock reaches only the page, not
// this worker, and a browser test can't control how long the app takes between a first sync's pages under load, so
// whether a copy comes between them is for these tests to show.

/** How long the database goes without a change before the copy: longer than a first sync's pages on a slow link. */
export const QUIET_MS = 2000;

export interface QuietCopy {
  /** After each statement. One that changed something starts the wait again. */
  changed(): void;
  /** Copies now if a change is left uncopied, after any copy under way, as the database closes. */
  flush(): Promise<void>;
}

export function quietCopy(db: { changes(): number; inTransaction(): boolean; copy(): Promise<void> }): QuietCopy {
  let copied = db.changes();
  // The changes the copy waiting to start is timed from. Only a new change starts the wait again: a page that goes on
  // reading, as one busy drawing and loading screens does, would otherwise hold the copy back for as long as it reads.
  let waitingFor = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let copying = Promise.resolve();

  async function copy() {
    // Never inside a transaction, when the file can hold pages that aren't committed.
    if (db.inTransaction()) return changed();
    copied = db.changes();
    await db.copy();
  }

  function changed() {
    const now = db.changes();
    if (now === copied || now === waitingFor) return;
    waitingFor = now;
    clearTimeout(timer);
    timer = setTimeout(() => {
      waitingFor = -1;
      copying = copying.then(copy);
    }, QUIET_MS);
  }

  return {
    changed,
    async flush() {
      clearTimeout(timer);
      waitingFor = -1;
      await copying;
      if (db.changes() !== copied) await copy();
    },
  };
}
