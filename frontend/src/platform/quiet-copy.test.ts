import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIET_MS, quietCopy } from './quiet-copy';

/** A database whose changes the test counts, and a copy it can see. */
function setup() {
  const db = { changes: 0, inTransaction: false };
  const copy = vi.fn(async () => {});
  const copier = quietCopy({ changes: () => db.changes, inTransaction: () => db.inTransaction, copy });
  return { db, copy, copier };
}

describe('quietCopy', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  it("copies once changes have stopped for the quiet time, not between a first sync's pages", async () => {
    const { db, copy, copier } = setup();
    // Four pages, each applied half a second after the one before, as a slow link brings them.
    for (let page = 0; page < 4; page++) {
      db.changes += 50;
      copier.changed();
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(copy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(QUIET_MS - 500 - 1);
    expect(copy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('copies on time though the page goes on reading', async () => {
    const { db, copy, copier } = setup();
    db.changes++;
    copier.changed();
    // A read every 50ms changes nothing, so it doesn't start the wait again.
    for (let t = 0; t < QUIET_MS; t += 50) {
      copier.changed();
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('waits again while a transaction is open, and copies nothing when nothing has changed', async () => {
    const { db, copy, copier } = setup();
    copier.changed();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(copy).not.toHaveBeenCalled();

    db.changes++;
    copier.changed();
    db.inTransaction = true;
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(copy).not.toHaveBeenCalled();
    db.inTransaction = false;
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('copies what is left at once on flush, and only that', async () => {
    const { db, copy, copier } = setup();
    db.changes++;
    copier.changed();
    await copier.flush();
    expect(copy).toHaveBeenCalledTimes(1);
    // The wait it cut short doesn't copy again.
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(copy).toHaveBeenCalledTimes(1);
    await copier.flush();
    expect(copy).toHaveBeenCalledTimes(1);
  });
});
