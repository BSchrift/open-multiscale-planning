// A quit while the page is partway through a save waits for the save to finish. Closing the database with a transaction
// open rolls it back, which would lose the change just made, or the sync being saved, though the page went on to finish
// it. A page that never finishes is rolled back after a while, as before, so the app still quits.

/** How long a quit waits for a save the page is partway through. */
export const QUIT_SAVE_WAIT_MS = 5_000;

interface Quitting {
  on(event: 'before-quit', listener: (event: { preventDefault(): void }) => void): unknown;
  quit(): void;
}

interface Connection {
  readonly inTransaction: boolean;
  exec(sql: string): unknown;
}

/** Holds the app's quit while the database has a transaction open. Call what it returns once a statement has run. */
export function quitAfterSave(app: Quitting, db: Connection, wait = QUIT_SAVE_WAIT_MS): () => void {
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const saved = () => {
    if (waiting === undefined || db.inTransaction) return;
    clearTimeout(waiting);
    waiting = undefined;
    app.quit();
  };
  app.on('before-quit', (event) => {
    if (waiting === undefined && !db.inTransaction) return;
    event.preventDefault();
    waiting ??= setTimeout(() => {
      if (db.inTransaction) db.exec('ROLLBACK');
      saved();
    }, wait);
  });
  return saved;
}
