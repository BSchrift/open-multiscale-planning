import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUIT_SAVE_WAIT_MS, quitAfterSave } from './quitAfterSave';

/** An app whose quit runs its before-quit listeners first, as Electron's does, counting the quits that went ahead. */
function fakeApp() {
  const events = new EventEmitter();
  const app = {
    quits: 0,
    on: (event: 'before-quit', listener: (event: { preventDefault(): void }) => void) => events.on(event, listener),
    quit() {
      let held = false;
      events.emit('before-quit', { preventDefault: () => void (held = true) });
      if (!held) app.quits++;
    },
  };
  return app;
}

/** A connection whose statements open and end a transaction, as SQLite's do. */
function fakeDb() {
  const db = {
    inTransaction: false,
    exec: vi.fn((sql: string) => void (db.inTransaction = sql.startsWith('BEGIN'))),
  };
  return db;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('quitAfterSave', () => {
  it('quits at once with no save under way', () => {
    const app = fakeApp();
    quitAfterSave(app, fakeDb());
    app.quit();
    expect(app.quits).toBe(1);
  });

  it('holds a quit while the page is partway through a save, and quits once the save has finished', () => {
    const app = fakeApp();
    const db = fakeDb();
    const saved = quitAfterSave(app, db);
    db.exec('BEGIN IMMEDIATE');
    app.quit();
    // Asked again while it waits, as by a second Cmd-Q, it goes on waiting.
    app.quit();
    expect(app.quits).toBe(0);
    saved();
    expect(app.quits).toBe(0);
    db.exec('COMMIT');
    saved();
    expect(app.quits).toBe(1);
    expect(db.exec).not.toHaveBeenCalledWith('ROLLBACK');
  });

  it("rolls back a save the page doesn't finish, and quits anyway", () => {
    vi.useFakeTimers();
    const app = fakeApp();
    const db = fakeDb();
    quitAfterSave(app, db);
    db.exec('BEGIN IMMEDIATE');
    app.quit();
    vi.advanceTimersByTime(QUIT_SAVE_WAIT_MS - 1);
    expect(app.quits).toBe(0);
    vi.advanceTimersByTime(1);
    expect(db.exec).toHaveBeenLastCalledWith('ROLLBACK');
    expect(app.quits).toBe(1);
  });
});
