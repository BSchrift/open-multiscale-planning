import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestPlatform } from '../../platform/testing';
import { fixedClock } from '../../core/clock';
import { transact } from '../../core/records';
import { forgetHeldFiles, forgetUnsaved, holdUnsaved, unsavedOf, useHeldFiles } from './heldFiles';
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
});
