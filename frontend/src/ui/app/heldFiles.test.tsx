import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { anyText, fc, fuzz, jsonValue } from '../../test/fuzz';
import type { NewAttachment } from '../components/attachments/Attachments';
import { createTestPlatform } from '../../platform/testing';
import { fixedClock } from '../../core/clock';
import { noteId, saveAsNote, toTask } from '../../core/memos';
import { applyPlanChange } from '../../core/plan';
import { transact } from '../../core/records';
import type { Writer } from '../../core/records';
import { followUnsaved, forgetHeldFiles, forgetUnsaved, fromCapture, holdInCapture, holdUnsaved, loadHeldFiles, tryUnsaved, unsavedOf, useHeldFiles } from './heldFiles';
import { forgetScreenState } from './screenState';
import { AppProvider } from './store';
import { ToastProvider } from '../components/Toast';

const KEY = 'multiscale.unsavedFiles';
const clock = fixedClock('2027-01-01T18:00:00Z');
const file = (name: string) => ({ kind: 'photo' as const, name, bytes: new ArrayBuffer(3), size: 3, type: 'image/jpeg', sha256: `${name}=` });
const hold = (subject: string, name: string) => holdUnsaved(subject, file(name), `Couldn't save ${name}.`);
const kept = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown;
const asksToStay = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

beforeEach(() => {
  forgetHeldFiles();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  forgetHeldFiles();
});

describe('the names of files not saved', () => {
  it('are written one at a time, leaving any another page wrote since', () => {
    hold('t1', 'Hinge.jpg');
    localStorage.setItem(KEY, JSON.stringify({ t1: [{ name: 'Hinge.jpg', sha256: 'Hinge.jpg=' }], t9: [{ name: 'Gate.jpg', sha256: 'g' }] }));
    forgetUnsaved('t2', 'never held');
    forgetUnsaved('t1', 'Hinge.jpg=');
    expect(kept()).toEqual({ t9: [{ name: 'Gate.jpg', sha256: 'g' }] });
  });

  it('go with the account, from the page too', () => {
    hold('t1', 'Hinge.jpg');
    expect(asksToStay()).toBe(true);
    forgetScreenState();
    expect(unsavedOf('t1')).toEqual([]);
    expect(asksToStay()).toBe(false);
    hold('t2', 'Gate.jpg');
    expect(kept()).toEqual({ t2: [{ name: 'Gate.jpg', sha256: 'Gate.jpg=' }] });
  });

  it('go once their task is deleted, are back with Undo, and go for good with a record that has gone', async () => {
    const platform = await createTestPlatform();
    const { db } = platform;
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 't1');
      await w.create('memo', { body: 'The hinge' }, 'm1');
    });
    const Held = () => (useHeldFiles(), null);
    render(
      <AppProvider platform={platform} clock={clock}>
        <ToastProvider>
          <Held />
        </ToastProvider>
      </AppProvider>,
    );
    act(() => (hold('t1', 'Hinge.jpg'), hold('m1', 'Note.jpg'), hold('gone', 'Old.jpg')));
    await waitFor(() => expect(kept()).toEqual({ t1: [expect.anything()], m1: [expect.anything()] }));
    expect(unsavedOf('gone')).toEqual([]);
    const set = (deleted_at: string | null) => act(() => transact(db, clock, async (w) => (await w.set('task', 't1', { deleted_at }), await w.set('memo', 'm1', { deleted_at }))));
    await set('2027-01-01T18:00:00Z');
    await waitFor(() => expect(kept()).toBeNull());
    expect(asksToStay()).toBe(false);
    await set(null);
    await waitFor(() => expect(kept()).toEqual({ t1: [expect.anything()], m1: [expect.anything()] }));
    expect(unsavedOf('t1')).toHaveLength(1);
    expect(asksToStay()).toBe(true);
  });

  /** The shell's part, over a database with a task and a note. */
  async function shell() {
    const platform = await createTestPlatform();
    const { db } = platform;
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 't1');
      await w.create('memo', { title: 'The hinge', saved_on: '2027-01-01' }, 'm1');
    });
    const Held = () => (useHeldFiles(), null);
    render(
      <AppProvider platform={platform} clock={clock}>
        <ToastProvider>
          <Held />
        </ToastProvider>
      </AppProvider>,
    );
    return db;
  }
  const names = (subject: string) => unsavedOf(subject).map((u) => u.name);

  it('go with a task saved as a note, and back with Undo, and again with redo', async () => {
    const db = await shell();
    act(() => hold('t1', 'Hinge.jpg'));
    const note = noteId('t1');
    const reverse = await act(() => transact(db, clock, (w) => saveAsNote(w, 't1', clock)));
    await waitFor(() => expect(names(note)).toEqual(['Hinge.jpg']));
    expect(names('t1')).toEqual([]);
    expect(kept()).toEqual({ [note]: [expect.objectContaining({ name: 'Hinge.jpg' })] });
    expect(asksToStay()).toBe(true);
    const redo = await act(() => transact(db, clock, (w) => applyPlanChange(w, reverse)));
    await waitFor(() => expect(names('t1')).toEqual(['Hinge.jpg']));
    expect(names(note)).toEqual([]);
    await act(() => transact(db, clock, (w) => applyPlanChange(w, redo)));
    await waitFor(() => expect(names(note)).toEqual(['Hinge.jpg']));
  });

  it('are found however often a note and a task become each other, and however far Undo goes back', async () => {
    const db = await shell();
    const change = <T,>(run: (w: Writer) => Promise<T>) => act(() => transact(db, clock, run));
    const makeTask = (note: string) =>
      change(async (w) => {
        const done = await toTask(w, note, { title: 'The hinge', body: null }, clock);
        followUnsaved(note, done.taskId);
        return done;
      });
    // A note made a task, then saved as a note again.
    act(() => hold('m1', 'Hinge.jpg'));
    const first = await makeTask('m1');
    await waitFor(() => expect(names(first.taskId)).toEqual(['Hinge.jpg']));
    await change((w) => saveAsNote(w, first.taskId, clock));
    await waitFor(() => expect(names(noteId(first.taskId))).toEqual(['Hinge.jpg']));
    // A task saved as a note, made a task, then Undo twice.
    act(() => hold('t1', 'Gate.jpg'));
    const saved = await change((w) => saveAsNote(w, 't1', clock));
    await waitFor(() => expect(names(noteId('t1'))).toEqual(['Gate.jpg']));
    const again = await makeTask(noteId('t1'));
    await waitFor(() => expect(names(again.taskId)).toEqual(['Gate.jpg']));
    await change((w) => applyPlanChange(w, again.reverse));
    await waitFor(() => expect(names(noteId('t1'))).toEqual(['Gate.jpg']));
    await change((w) => applyPlanChange(w, saved));
    await waitFor(() => expect(names('t1')).toEqual(['Gate.jpg']));
  });

  it('on a note that was a task, go back to it with Undo, and may be tried again wherever they go', async () => {
    const db = await shell();
    const saved = await act(() => transact(db, clock, (w) => saveAsNote(w, 't1', clock)));
    act(() => (hold(noteId('t1'), 'Hinge.jpg'), tryUnsaved(noteId('t1'), 'Hinge.jpg=')));
    expect(unsavedOf(noteId('t1'))[0]!.trying).toBe(true);
    await act(() => transact(db, clock, (w) => applyPlanChange(w, saved)));
    await waitFor(() => expect(names('t1')).toEqual(['Hinge.jpg']));
    expect(unsavedOf('t1')[0]!.trying).toBeFalsy();
  });

  it('go with a note made a task again, and back with Undo', async () => {
    const db = await shell();
    act(() => hold('m1', 'Hinge.jpg'));
    const made = await act(() =>
      transact(db, clock, async (w) => {
        const done = await toTask(w, 'm1', { title: 'The hinge', body: null }, clock);
        followUnsaved('m1', done.taskId);
        return done;
      }),
    );
    await waitFor(() => expect(names(made.taskId)).toEqual(['Hinge.jpg']));
    expect(names('m1')).toEqual([]);
    await act(() => transact(db, clock, (w) => applyPlanChange(w, made.reverse)));
    await waitFor(() => expect(names('m1')).toEqual(['Hinge.jpg']));
    expect(names(made.taskId)).toEqual([]);
  });
});

describe("the files in Capture's draft", () => {
  it('come back as they were while the page holds them, and by name once it has loaded again', () => {
    const files: NewAttachment[] = [file('Hinge.jpg'), { kind: 'link', name: 'Hinges', url: 'https://example.com' }, { ...file('Kept.jpg'), bytes: 'a1' }];
    const kept = JSON.parse(JSON.stringify(holdInCapture(files))) as unknown;
    expect(fromCapture(kept)).toEqual({ files, missing: [] });
    loadHeldFiles();
    const { files: left, missing } = fromCapture(kept);
    expect(left).toEqual(files.slice(1));
    expect(missing.map((f) => f.name)).toEqual(['Hinge.jpg']);
  });

  it('are read from whatever is stored there, and leave out what is in another form', () => {
    const odd = fc.record({ kind: fc.oneof(fc.constantFrom('photo', 'file', 'link'), jsonValue), name: fc.oneof(anyText(), jsonValue), url: jsonValue, size: fc.oneof(fc.nat(), jsonValue), type: fc.oneof(anyText(), jsonValue), sha256: fc.oneof(anyText(), jsonValue), bytes: jsonValue }, { requiredKeys: [] });
    fuzz(fc.oneof(jsonValue, fc.array(fc.oneof(odd, jsonValue), { maxLength: 6 })), (kept) => {
      const { files, missing } = fromCapture(kept);
      for (const f of files) expect(f.kind === 'link' ? typeof f.url : typeof f.bytes).toBe('string');
      for (const f of [...files, ...missing]) expect(typeof f.name).toBe('string');
      // Kept again, it's the same again.
      const again = fromCapture(JSON.parse(JSON.stringify([...holdInCapture(files), ...missing])));
      expect([again.files, again.missing]).toEqual([files, missing]);
    });
  });
});
