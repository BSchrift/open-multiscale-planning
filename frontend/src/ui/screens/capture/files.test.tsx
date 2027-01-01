// What happens to photos and files picked in Capture, whatever closes it. They go with the words they were picked with.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { noFiles } from '../../../core/sync-testing';
import type { AppSync } from '../../../core/syncRunner';
import { forgetHeldFiles, loadHeldFiles } from '../../app/heldFiles';
import type { Layout, RouteParams } from '../../app/registry';
import { fakeSync, renderApp, renderScreen } from '../../app/testing';

// A photo takes a while to shrink, until the test says: by its name, what lets each go on.
const slow = vi.hoisted(() => new Map<string, () => void>());
vi.mock('../../components/attachments/photo', () => ({
  shrinkPhoto: async (file: File) => {
    if (slow.has(file.name)) await new Promise<void>((done) => slow.set(file.name, done));
    return new Blob([await file.arrayBuffer()], { type: 'image/jpeg' });
  },
  sha256Base64: async (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))),
  photoName: (file: File) => file.name.replace(/\.[^.]*$/, '.jpg'),
}));

const sync = () => ({ ...fakeSync(), files: { ...noFiles(), usage: async () => ({ used: 0, quota: 1e9 }) } }) as unknown as AppSync;
const seed = async (w: Writer) => void (await setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z'));
const sheet = () => screen.getByRole('dialog', { name: 'Capture' });
const field = () => sheet().querySelector<HTMLInputElement>('input.tagfillsfield')!;
const press = (name: string | RegExp) => userEvent.click(within(sheet()).getByRole('button', { name }));
/** In sight, with nothing pressed. */
const shows = (name: string) => {
  const row = within(sheet()).queryByRole('button', { name: `Remove ${name}` });
  return !!row && !row.closest('[inert], [hidden], [aria-hidden="true"]');
};
async function pick(name: string) {
  if (!within(sheet()).queryByRole('button', { name: 'Hide details' })) await press(/details$/);
  const input = await waitFor(() => within(sheet()).getByLabelText('Add photo', { selector: 'input' }));
  fireEvent.change(input, { target: { files: [new File([name], name.replace('.jpg', '.png'), { type: 'image/png' })] } });
  await waitFor(() => expect(shows(name)).toBe(true));
}
/** Picked, and still being read. What it answers lets it finish. */
async function pickSlowly(name: string) {
  if (!within(sheet()).queryByRole('button', { name: 'Hide details' })) await press(/details$/);
  slow.set(name, () => {});
  const waiting = slow.get(name);
  const input = await waitFor(() => within(sheet()).getByLabelText('Add photo', { selector: 'input' }));
  fireEvent.change(input, { target: { files: [new File([name], name, { type: 'image/png' })] } });
  await waitFor(() => expect(slow.get(name)).not.toBe(waiting));
  return () => act(async () => slow.get(name)!());
}
const esc = () => userEvent.keyboard('{Escape}');
const asksToStay = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

beforeEach(() => {
  slow.clear();
  localStorage.clear();
  forgetHeldFiles();
});
afterEach(() => {
  cleanup();
  forgetHeldFiles();
  vi.restoreAllMocks();
});

describe.each(['desktop', 'phone'] as const)('a photo picked in Capture, on %s', (layout: Layout) => {
  const open = async (params: RouteParams = {}) => {
    cleanup();
    const close = vi.fn();
    const t = await renderScreen('capture', { layout, close, params, sync: sync(), presentation: 'overlay', seed });
    await screen.findByRole('dialog', { name: 'Capture' });
    return { ...t, close };
  };
  const save = async (t: Awaited<ReturnType<typeof open>>) => {
    await press('Save to Inbox');
    await waitFor(async () => expect(await listRecords(t.db, 'task')).toHaveLength(1));
    return (await listRecords(t.db, 'attachment')).map((a) => a.name);
  };

  it('with nothing typed is in sight as Capture opens again, never hidden under the next words', async () => {
    await open();
    await pick('Hinge.jpg');
    await esc();
    await open();
    await waitFor(() => expect(shows('Hinge.jpg')).toBe(true));
  });

  it('stays with its words while the one line window’s are saved without it, and a second one with its own', async () => {
    await open();
    await userEvent.type(field(), 'Fix the gate');
    await pick('Hinge.jpg');
    await esc();

    // The Mac's one line window opens Capture on other words, whose photo is another's.
    await open({ from: 'outside', id: 'w1', words: 'Buy milk' });
    expect(shows('Hinge.jpg')).toBe(false);
    await pick('Shop.jpg');
    await esc();
    await open();
    expect(field()).toHaveValue('Buy milk');
    await waitFor(() => expect(shows('Shop.jpg')).toBe(true));
    expect(shows('Hinge.jpg')).toBe(false);
    expect(await save(await open())).toEqual(['Shop.jpg']);

    await open();
    expect(field()).toHaveValue('Fix the gate');
    await waitFor(() => expect(shows('Hinge.jpg')).toBe(true));
    expect(shows('Shop.jpg')).toBe(false);
    expect(await save(await open())).toEqual(['Hinge.jpg']);
    await open();
    expect(field()).toHaveValue('');
    expect(shows('Hinge.jpg')).toBe(false);
  });

  it('is asked about before the page closes, and its name is said once the page has loaded again, until it is picked again, dismissed or let go', async () => {
    await open();
    await userEvent.type(field(), 'Fix the gate');
    await pick('Hinge.jpg');
    await pick('Latch.jpg');
    await esc();
    expect(asksToStay()).toBe(true);
    // Loaded again, the page has none of what it held in memory.
    loadHeldFiles();
    await open();
    expect(field()).toHaveValue('Fix the gate');
    const said = () => within(sheet()).queryAllByRole('alert').map((e) => e.textContent);
    await waitFor(() => expect(said()).toEqual(["Couldn't save Hinge.jpg. Add it again. Dismiss", "Couldn't save Latch.jpg. Add it again. Dismiss"]));
    expect(asksToStay()).toBe(false);
    await pick('Hinge.jpg');
    expect(said()).toEqual(["Couldn't save Latch.jpg. Add it again. Dismiss"]);
    // Still said after closing it over that.
    await esc();
    await open();
    await waitFor(() => expect(said()).toHaveLength(1));
    await press('Dismiss Latch.jpg');
    expect(said()).toEqual([]);
    await press('Cancel');
    await open();
    expect(shows('Hinge.jpg')).toBe(false);
    expect(asksToStay()).toBe(false);
    expect(localStorage.getItem('multiscale.captureDraft')).not.toMatch(/jpg/);
  });

  it('never keeps Cancel from closing, though the store that should keep it does not answer, and then saves nothing', async () => {
    const t = await open();
    await userEvent.type(field(), 'Fix the gate');
    await pick('Hinge.jpg');
    let answer = () => {};
    t.platform.files.put = () => new Promise((resolve) => (answer = resolve));
    await press('Save to Inbox');
    await press('Cancel');
    expect(t.close).toHaveBeenCalled();
    await act(async () => answer());
    expect(await listRecords(t.db, 'task')).toEqual([]);
    await open();
    expect(field()).toHaveValue('');
    expect(shows('Hinge.jpg')).toBe(false);
  });

  it('still being read as Capture is closed, is waited for, said, and there when it opens again', async () => {
    const t = await open();
    await userEvent.type(field(), 'Fix the gate');
    const finish = await pickSlowly('Hinge.png');
    await esc();
    expect(t.close).not.toHaveBeenCalled();
    expect(await screen.findByText('Still adding Hinge.png.')).toBeVisible();
    await finish();
    await waitFor(() => expect(t.close).toHaveBeenCalledOnce());
    await open();
    await waitFor(() => expect(shows('Hinge.jpg')).toBe(true));
  });

  it('still being read as Save is pressed, goes in with the task, and no other can be picked meanwhile', async () => {
    const t = await open();
    await userEvent.type(field(), 'Fix the gate');
    const finish = await pickSlowly('Hinge.png');
    await press('Save to Inbox');
    expect(await listRecords(t.db, 'task')).toEqual([]);
    for (const name of ['Add photo', 'Add file']) expect(within(sheet()).getByRole('button', { name })).toBeDisabled();
    await finish();
    await waitFor(async () => expect((await listRecords(t.db, 'attachment')).map((a) => a.name)).toEqual(['Hinge.jpg']));
    expect(await listRecords(t.db, 'task')).toHaveLength(1);
  });

  it('still being read as Cancel is pressed, is let go of with the rest', async () => {
    const t = await open();
    const finish = await pickSlowly('Hinge.png');
    await press('Cancel');
    expect(t.close).toHaveBeenCalled();
    await finish();
    await open();
    expect(shows('Hinge.jpg')).toBe(false);
  });

  it('beside another, whichever is read first, leaves both', async () => {
    await open();
    const first = await pickSlowly('Hinge.png');
    const second = await pickSlowly('Latch.png');
    await second();
    await first();
    await waitFor(() => expect(['Hinge.jpg', 'Latch.jpg'].map(shows)).toEqual([true, true]));
  });

  it('being kept as Capture is closed, is said to be', async () => {
    const t = await open();
    await userEvent.type(field(), 'Fix the gate');
    await pick('Hinge.jpg');
    t.platform.files.put = () => new Promise(() => {});
    await press('Save to Inbox');
    await esc();
    expect(await screen.findByText('Still saving Hinge.jpg.')).toBeVisible();
    expect(t.close).not.toHaveBeenCalled();
  });
});

it('a photo still being read as Undo takes Capture’s place is said to be lost, never gone without a word', async () => {
  let skew = 0;
  const real = performance.now.bind(performance);
  vi.spyOn(performance, 'now').mockImplementation(() => real() + (skew += 600));
  const t = await renderApp({ layout: 'desktop', sync: sync(), seed });
  const openCapture = async () => {
    await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: /^Capture/ }));
    await screen.findByRole('dialog', { name: 'Capture' });
  };
  await openCapture();
  await userEvent.type(field(), 'Repaint the hallway');
  await press(/^Make it a…/);
  await userEvent.click(within(screen.getByRole('menu')).getByText('Goal'));
  await press('Add goal');
  await screen.findByRole('button', { name: 'Undo' });
  await openCapture();
  await userEvent.type(field(), 'Call the bank');
  const finish = await pickSlowly('Letter.png');
  await act(async () => void (await t.history.undo()));
  await waitFor(() => expect(field()).toHaveValue('Repaint the hallway'));
  await finish();
  expect(await screen.findByText("Couldn't save Letter.png. Add it again.")).toBeVisible();
});

it('Undo opens Capture with the photo its words had, and what was put aside for it comes back with its own', async () => {
  let skew = 0;
  const real = performance.now.bind(performance);
  // A press within half a second of a list opening does nothing.
  vi.spyOn(performance, 'now').mockImplementation(() => real() + (skew += 600));
  const t = await renderApp({ layout: 'desktop', sync: sync(), seed });
  const openCapture = async () => {
    await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: /^Capture/ }));
    await screen.findByRole('dialog', { name: 'Capture' });
  };
  await openCapture();
  await userEvent.type(field(), 'Repaint the hallway');
  await pick('Hall.jpg');
  await press(/^Make it a…/);
  await userEvent.click(within(screen.getByRole('menu')).getByText('Goal'));
  await press('Add goal');
  await screen.findByRole('button', { name: 'Undo' });
  await openCapture();
  await userEvent.type(field(), 'Call the bank');
  await pick('Letter.jpg');
  await esc();
  await act(async () => void (await t.history.undo()));
  await waitFor(() => expect(field()).toHaveValue('Repaint the hallway'));
  await press('Back');
  await waitFor(() => expect(shows('Hall.jpg')).toBe(true));
  expect(shows('Letter.jpg')).toBe(false);
  // Closed over, both levels are kept.
  await esc();
  await openCapture();
  expect(field()).toHaveValue('Repaint the hallway');
  await waitFor(() => expect(shows('Hall.jpg')).toBe(true));
  await press('Cancel');
  await openCapture();
  expect(field()).toHaveValue('Call the bank');
  await waitFor(() => expect(shows('Letter.jpg')).toBe(true));
  expect(shows('Hall.jpg')).toBe(false);
});
