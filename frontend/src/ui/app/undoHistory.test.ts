import { describe, expect, it, vi } from 'vitest';
import { fixedClock, formatClock } from '../../core/clock';
import { applyPlanChange } from '../../core/plan';
import type { RecordWrite } from '../../core/plan';
import { applyRemote, getRecord, transact } from '../../core/records';
import type { Writer } from '../../core/records';
import { readWrote } from '../../core/undo';
import { openTestDb } from '../../platform/node-sqlite';
import { createUndoHistory, undoMessage, UNDO_STEPS, UNDO_SYNC_MS } from './undoHistory';
import type { UndoStep } from './undoHistory';

const NOW = '2026-11-04T12:00:00Z';

async function setup() {
  const clock = fixedClock(NOW);
  const db = await openTestDb();
  await transact(db, clock, async (w) => {
    await w.create('task', { kind: 'project', title: 'Paint the fence', estimate_min: 60 }, 't');
    await w.create('time_block', { task_id: 't', start: '2026-11-05T09:00:00Z', end: '2026-11-05T10:00:00Z', tz: 'UTC' }, 'b');
  });
  const sync = vi.fn(async () => {});
  const history = createUndoHistory({ db, clock, sync });
  /** Makes a change as a screen will, and records it as a step. */
  const change = async (writes: RecordWrite[], step: Partial<UndoStep> = {}) => {
    const { reverse, wrote } = await transact(db, clock, async (w) => {
      const reverse = await applyPlanChange(w, { writes });
      return { reverse, wrote: await readWrote(w.sql, reverse) };
    });
    return history.push({ name: 'Edit', words: 'Changed Paint the fence.', subject: { type: 'task', id: 't' }, reverse, wrote, ...step });
  };
  const estimate = (minutes: number, step: Partial<UndoStep> = {}) =>
    change([{ type: 'task', id: 't', fields: { estimate_min: minutes } }], { name: 'Estimate', words: `Set Paint the fence to ${minutes} min.`, ...step });
  const rename = (title: string) => change([{ type: 'task', id: 't', fields: { title } }], { name: 'Rename', words: `Renamed to ${title}.` });
  const task = () => getRecord(db, 'task', 't');
  const remote = (fields: Record<string, unknown>) =>
    applyRemote(db, [{ type: 'task', id: 't', fields: Object.fromEntries(Object.entries(fields).map(([f, v]) => [f, { v, c: formatClock({ wall: clock.now() + 60_000, counter: 0, device: 'phone' }) }])) }]);
  return { clock, db, sync, history, change, estimate, rename, task, remote };
}

describe('the undo history', () => {
  it('undoes the newest change first, then the one before, and redoes them in turn', async () => {
    const { history, estimate, rename, task } = await setup();
    await estimate(30);
    await rename('Paint the gate');

    expect(undoMessage(await history.undo())).toBe('Undid: Renamed to Paint the gate.');
    expect((await task())?.title).toBe('Paint the fence');
    expect((await task())?.estimate_min).toBe(30);
    expect(undoMessage(await history.undo())).toBe('Undid: Set Paint the fence to 30 min.');
    expect((await task())?.estimate_min).toBe(60);
    expect(undoMessage(await history.undo())).toBe('Nothing to undo.');

    expect(undoMessage(await history.redo())).toBe('Redid: Set Paint the fence to 30 min.');
    expect((await task())?.estimate_min).toBe(30);
    expect(undoMessage(await history.redo())).toBe('Redid: Renamed to Paint the gate.');
    expect((await task())?.title).toBe('Paint the gate');
    expect(undoMessage(await history.redo())).toBe('Nothing to redo.');
    expect(undoMessage(await history.undo())).toBe('Undid: Renamed to Paint the gate.');
  });

  it('undoes one step that is asked for by itself, wherever it is, and never another in its place', async () => {
    const { history, estimate, rename, task } = await setup();
    const first = await estimate(30);
    await rename('Paint the gate');

    expect(undoMessage(await history.undo({ showing: true, step: first }))).toBe('Undid: Set Paint the fence to 30 min.');
    expect(await task()).toMatchObject({ title: 'Paint the gate', estimate_min: 60 });
    // Gone from the history, so asking again leaves the newer change alone.
    expect(undoMessage(await history.undo({ step: first }))).toBe('Nothing to undo.');
    expect(await task()).toMatchObject({ title: 'Paint the gate' });
    expect(undoMessage(await history.undo())).toBe('Undid: Renamed to Paint the gate.');
  });

  it('empties the redo list on a new change', async () => {
    const { history, estimate, rename } = await setup();
    await estimate(30);
    await history.undo();
    await rename('Paint the gate');
    expect(undoMessage(await history.redo())).toBe('Nothing to redo.');
  });

  it(`keeps the last ${UNDO_STEPS} changes`, async () => {
    const { history, estimate, task, clock } = await setup();
    for (let i = 1; i <= UNDO_STEPS + 1; i++) {
      await estimate(i);
      clock.set(clock.now() + 1);
    }
    for (let i = 0; i < UNDO_STEPS; i++) expect((await history.undo()).kind).toBe('done');
    expect(undoMessage(await history.undo())).toBe('Nothing to undo.');
    expect((await task())?.estimate_min).toBe(1);
  });

  it('merges quick changes from one control into one step', async () => {
    const { history, estimate, task, clock } = await setup();
    await estimate(45, { control: 'estimate:t' });
    clock.set(clock.now() + 300);
    await estimate(30, { control: 'estimate:t' });
    clock.set(clock.now() + 300);
    await estimate(15, { control: 'estimate:t' });

    expect(undoMessage(await history.undo())).toBe('Undid: Set Paint the fence to 15 min.');
    expect((await task())?.estimate_min).toBe(60);
    expect(undoMessage(await history.undo())).toBe('Nothing to undo.');
    expect(undoMessage(await history.redo())).toBe('Redid: Set Paint the fence to 15 min.');
    expect((await task())?.estimate_min).toBe(15);
  });

  it('keeps changes from one control apart after a pause, and changes from two controls apart', async () => {
    const { history, estimate, task, clock } = await setup();
    await estimate(45, { control: 'estimate:t' });
    clock.set(clock.now() + 2000);
    await estimate(30, { control: 'estimate:t' });
    await estimate(15, { control: 'estimate:other' });

    await history.undo();
    expect((await task())?.estimate_min).toBe(30);
    await history.undo();
    expect((await task())?.estimate_min).toBe(45);
  });

  it('merges a change that continues the last from the same control, however long since', async () => {
    const { history, estimate, task, clock } = await setup();
    await estimate(45, { control: 'estimate:t' });
    clock.set(clock.now() + 60_000);
    await estimate(30, { control: 'estimate:t', continues: true });
    await history.undo();
    expect((await task())?.estimate_min).toBe(60);
  });

  it('refuses a step changed since, with the subject’s name now, drops it, and goes on to the one before', async () => {
    const { history, estimate, rename, task, remote } = await setup();
    await estimate(30);
    await rename('Paint the shed');
    await remote({ title: 'Paint the gate' });
    expect(undoMessage(await history.undo())).toBe("Can't undo: Paint the gate changed since.");
    expect((await task())?.title).toBe('Paint the gate');
    expect(history.next()).toEqual({ undo: 'Estimate', redo: null });

    expect(undoMessage(await history.undo())).toBe('Undid: Set Paint the fence to 30 min.');
    expect((await task())?.estimate_min).toBe(60);
  });

  it('says “it” for a subject that has gone, as one retention removed', async () => {
    const { history, estimate, db } = await setup();
    await estimate(30);
    await db.run("DELETE FROM records WHERE id = 't'");
    expect(undoMessage(await history.undo())).toBe("Can't undo: it changed since.");
  });

  it('names a block by its task when refusing a step done to the block', async () => {
    const { history, change, db, clock } = await setup();
    await change([{ type: 'time_block', id: 'b', fields: { start: '2026-11-06T09:00:00Z', end: '2026-11-06T10:00:00Z' } }], { name: 'Move', subject: { type: 'time_block', id: 'b' } });
    await transact(db, clock, (w) => w.set('time_block', 'b', { start: '2026-11-07T09:00:00Z', end: '2026-11-07T10:00:00Z' }));
    expect(undoMessage(await history.undo())).toBe("Can't undo: Paint the fence changed since.");
  });

  it('refuses a step that would put a block back into time that has gone by', async () => {
    const { history, change, clock } = await setup();
    await change([{ type: 'time_block', id: 'b', fields: { start: '2026-11-06T09:00:00Z', end: '2026-11-06T10:00:00Z' } }], { name: 'Move', words: 'Moved Paint the fence to Friday.' });
    clock.set('2026-11-05T09:30:00Z');
    expect(undoMessage(await history.undo())).toBe("Can't undo: that time has gone by.");
  });

  it('syncs before checking a step older than its toast, and checks without waiting when offline', async () => {
    const { history, estimate, task, clock, sync, remote } = await setup();
    await estimate(30);
    clock.set(clock.now() + 1000);
    await history.undo();
    expect(sync).not.toHaveBeenCalled();
    expect((await task())?.estimate_min).toBe(60);

    await estimate(30);
    clock.set(clock.now() + 60_000);
    sync.mockImplementationOnce(async () => void (await remote({ estimate_min: 90 })));
    expect(undoMessage(await history.undo())).toBe("Can't undo: Paint the fence changed since.");
    expect(sync).toHaveBeenCalledTimes(1);

    await estimate(30);
    clock.set(clock.now() + 60_000);
    sync.mockRejectedValueOnce(new Error('offline'));
    expect(undoMessage(await history.undo())).toBe('Undid: Set Paint the fence to 30 min.');
  });

  it('waits only a moment for a sync that hangs, then checks against what is here, and so does the next', async () => {
    const { history, estimate, rename, task, clock, sync } = await setup();
    const first = await estimate(30);
    await rename('Paint the gate');
    clock.set(clock.now() + 60_000);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      sync.mockImplementation(() => new Promise<void>(() => {}));
      const [one, next] = [history.undo({ step: first }), history.undo()];
      await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
      vi.advanceTimersByTime(UNDO_SYNC_MS);
      expect(undoMessage(await one)).toBe('Undid: Set Paint the fence to 30 min.');
      await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(2));
      vi.advanceTimersByTime(UNDO_SYNC_MS);
      expect(undoMessage(await next)).toBe('Undid: Renamed to Paint the gate.');
    } finally {
      vi.useRealTimers();
    }
    expect(await task()).toMatchObject({ title: 'Paint the fence', estimate_min: 60 });
  });

  it('leaves no redo from an undo still waiting for its sync when a new change comes', async () => {
    const { history, estimate, rename, clock, sync } = await setup();
    await estimate(30);
    clock.set(clock.now() + 60_000);
    let synced = () => {};
    sync.mockImplementationOnce(() => new Promise<void>((resolve) => (synced = resolve)));
    const undone = history.undo();
    await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
    await rename('Paint the gate');
    synced();
    expect((await undone).kind).toBe('done');
    expect(history.next()).toEqual({ undo: 'Rename', redo: null });
  });

  it('undoes at once from a toast still showing, however long the mouse or focus has held it', async () => {
    const { history, estimate, task, clock, sync } = await setup();
    await estimate(30);
    clock.set(clock.now() + 60_000);
    expect((await history.undo({ showing: true })).kind).toBe('done');
    expect(sync).not.toHaveBeenCalled();
    expect((await task())?.estimate_min).toBe(60);
  });

  it('puts a redo through the same checks', async () => {
    const { history, estimate, db, clock } = await setup();
    await estimate(30);
    await history.undo();
    await transact(db, clock, (w) => w.set('task', 't', { estimate_min: 90 }));
    expect(undoMessage(await history.redo())).toBe("Can't redo: Paint the fence changed since.");
    expect(undoMessage(await history.redo())).toBe('Nothing to redo.');
  });

  it('runs a step’s own undo, then redoes it from the reverse that returned', async () => {
    const { history, change, task } = await setup();
    const apply = vi.fn((w: Writer) => applyPlanChange(w, { writes: [{ type: 'task', id: 't', fields: { done_at: null, title: 'Paint the fence' } }] }));
    await change([{ type: 'task', id: 't', fields: { done_at: NOW, title: 'Painted' } }], { name: 'Mark done', words: 'Marked Paint the fence done.', apply });

    expect(undoMessage(await history.undo())).toBe('Undid: Marked Paint the fence done.');
    expect(apply).toHaveBeenCalledTimes(1);
    expect((await task())?.done_at).toBeNull();
    await history.redo();
    expect((await task())?.done_at).toBe(NOW);
    expect((await task())?.title).toBe('Painted');
  });

  it('puts the screen back after an undo, while that screen is open', async () => {
    const { history, estimate } = await setup();
    const after = vi.fn();
    await estimate(30, { after });
    await history.undo();
    expect(after).toHaveBeenCalledTimes(1);
  });

  it('takes presses in turn, so a redo pressed during an undo redoes it', async () => {
    const { history, estimate, task } = await setup();
    await estimate(30);
    await estimate(15);
    const presses = await Promise.all([history.undo(), history.undo(), history.redo()]);
    expect(presses.map(undoMessage)).toEqual(['Undid: Set Paint the fence to 15 min.', 'Undid: Set Paint the fence to 30 min.', 'Redid: Set Paint the fence to 30 min.']);
    expect((await task())?.estimate_min).toBe(30);
  });

  it('says when an undo or a redo fails to save, and keeps the step to try again', async () => {
    const { db, history, estimate, rename, task } = await setup();
    const first = await estimate(30);
    await rename('Paint the gate');
    const full = () => vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));

    full();
    expect(undoMessage(await history.undo({ step: first }))).toBe("Couldn't undo. Try again.");
    full();
    expect(undoMessage(await history.undo())).toBe("Couldn't undo. Try again.");
    expect(await task()).toMatchObject({ title: 'Paint the gate', estimate_min: 30 });
    // Each where it was, newest first.
    expect(undoMessage(await history.undo())).toBe('Undid: Renamed to Paint the gate.');
    full();
    expect(undoMessage(await history.redo())).toBe("Couldn't redo. Try again.");
    expect(undoMessage(await history.redo())).toBe('Redid: Renamed to Paint the gate.');
    expect(undoMessage(await history.undo())).toBe('Undid: Renamed to Paint the gate.');
    expect(undoMessage(await history.undo())).toBe('Undid: Set Paint the fence to 30 min.');
    expect(undoMessage(await history.undo())).toBe('Nothing to undo.');
  });

  it('puts a step that failed back under a change made while it waited', async () => {
    const { db, clock, sync, history, estimate, rename } = await setup();
    await estimate(30);
    clock.set(clock.now() + 60_000);
    // Older than its toast, so it waits for a sync, and a change comes meanwhile.
    let synced = () => {};
    sync.mockImplementationOnce(() => new Promise<void>((resolve) => (synced = resolve)));
    const waiting = history.undo();
    await rename('Paint the gate');
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));
    synced();
    expect(undoMessage(await waiting)).toBe("Couldn't undo. Try again.");
    expect(undoMessage(await history.undo())).toBe('Undid: Renamed to Paint the gate.');
    expect(undoMessage(await history.undo())).toBe('Undid: Set Paint the fence to 30 min.');
  });

  it('puts nothing back once the history has been emptied, as on switching account while an undo waits', async () => {
    const { db, clock, sync, history, estimate } = await setup();
    await estimate(30);
    clock.set(clock.now() + 60_000);
    let synced = () => {};
    sync.mockImplementationOnce(() => new Promise<void>((resolve) => (synced = resolve)));
    const waiting = history.undo();
    await vi.waitFor(() => expect(sync).toHaveBeenCalled());
    history.clear();
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));
    synced();
    await waiting;
    expect(undoMessage(await history.undo())).toBe('Nothing to undo.');
  });

  it('leaves out a change with nothing to undo', async () => {
    const { history } = await setup();
    history.push({ name: 'Mark done', words: 'Marked Paint the fence done.', subject: { type: 'task', id: 't' }, reverse: { writes: [] }, wrote: [] });
    expect(history.next()).toEqual({ undo: null, redo: null });
  });

  it('names the next undo and redo for the menus, tells them of each change, and empties on clear', async () => {
    const { history, estimate, rename } = await setup();
    const told = vi.fn();
    const stop = history.subscribe(told);
    await estimate(30);
    await rename('Paint the gate');
    expect(history.next()).toEqual({ undo: 'Rename', redo: null });
    await history.undo();
    expect(history.next()).toEqual({ undo: 'Estimate', redo: 'Rename' });
    expect(told).toHaveBeenCalledTimes(3);

    history.clear();
    expect(history.next()).toEqual({ undo: null, redo: null });
    expect(told).toHaveBeenCalledTimes(4);
    stop();
    await estimate(15);
    expect(told).toHaveBeenCalledTimes(4);
  });
});
