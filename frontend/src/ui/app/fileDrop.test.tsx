// Files let go anywhere over the window: what they're added to, what's refused, and what's left alone.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../core/db';
import { listRecords, updateSettings } from '../../core/records';
import type { Writer } from '../../core/records';
import { noFiles } from '../../core/sync-testing';
import type { AppSync } from '../../core/syncRunner';
import { FileDrop } from './FileDrop';
import { forgetHeldFiles } from './heldFiles';
import { NewNote, NotePopup } from '../screens/notes/NotePopup';
import type { Settings } from '../../core/types';
import { fakeSync, renderApp, renderInApp } from './testing';

vi.mock('../components/attachments/photo', () => ({
  shrinkPhoto: async (file: Blob) => new Blob([await file.arrayBuffer()], { type: 'image/jpeg' }),
  sha256Base64: async (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))),
  photoName: (file: File) => file.name.replace(/\.[^.]*$/, '.jpg'),
}));

const sync = (signedIn = true) => ({ ...fakeSync(), files: { ...noFiles(), usage: async () => (signedIn ? { used: 0, quota: 1e9 } : null) } }) as unknown as AppSync;
const PDF = () => new File(['%PDF-1.4 lease'], 'Lease.pdf', { type: 'application/pdf' });
/** By its bytes, as the app tells one. */
const PHOTO = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], 'Hinge.png', { type: 'image/png' });
const ZIP = () => new File(['PK'], 'Plans.zip', { type: 'application/zip' });

interface Carried {
  files?: File[];
  types?: string[];
  html?: string;
}
/** A drag event over an element, as a browser sends one. Answers what the page said of it. */
function drag(type: 'dragenter' | 'dragover' | 'dragleave' | 'drop' | 'dragstart' | 'dragend', on: Element, { files = [], types, html = '' }: Carried = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { files, types: types ?? (files.length ? ['Files'] : ['text/plain']), dropEffect: 'copy', getData: (t: string) => (t === 'text/html' ? html : '') };
  Object.assign(event, { dataTransfer, relatedTarget: null });
  act(() => void fireEvent(on, event));
  return { refused: dataTransfer.dropEffect === 'none', taken: event.defaultPrevented };
}
/** Carried over the window and let go on an element. */
function drop(on: Element, carried: Carried) {
  drag('dragenter', on, carried);
  const over = drag('dragover', on, carried);
  return { over, drop: drag('drop', on, carried) };
}
const said = () => screen.queryByText(/^Add to this (note|task)$/);

async function app(options: { signedIn?: boolean; more?: (w: Writer) => Promise<unknown> } = {}) {
  return renderApp({
    layout: 'desktop',
    sync: sync(),
    initial: { area: 'notes', params: {} },
    seed: async (w) => {
      await updateSettings(w, { setup_done_at: '2026-01-01T00:00:00.000Z' });
      await w.create('memo', { title: 'The hinge', body: 'Brass, 75 mm', saved_on: '2026-11-02' }, 'm1');
      await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 't1');
      if (options.signedIn !== false) await setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z');
      await options.more?.(w);
    },
  });
}
/** Its description, being written. */
async function text(popup: HTMLElement) {
  if (!popup.querySelector('textarea')) await userEvent.click(within(popup).getByText('Brass, 75 mm'));
  return popup.querySelector('textarea')!;
}
async function note() {
  await userEvent.click(await screen.findByRole('button', { name: /The hinge/ }));
  const popup = await screen.findByRole('dialog', { name: 'Note: The hinge' });
  await within(popup).findByRole('button', { name: 'Add file' });
  return popup;
}
const attached = async (t: Awaited<ReturnType<typeof app>>) => (await listRecords(t.db, 'attachment')).map(({ name, kind, memo_id, task_id }) => [name, kind, memo_id ?? task_id]);

beforeEach(() => forgetHeldFiles());
afterEach(() => {
  cleanup();
  forgetHeldFiles();
  vi.restoreAllMocks();
});

describe('with a note open', () => {
  it('a file let go on its text, on the popup or on the page behind is added to it, several at once too, and said once', async () => {
    const t = await app();
    const popup = await note();
    expect(drop(await text(popup), { files: [PDF(), PHOTO()] }).drop.taken).toBe(true);
    await waitFor(async () => expect(await attached(t)).toEqual([['Lease.pdf', 'file', 'm1'], ['Hinge.jpg', 'photo', 'm1']]));
    expect(await within(popup).findByText('Added Lease.pdf and Hinge.jpg.')).toHaveAttribute('aria-live', 'polite');
    drop(popup, { files: [new File(['%PDF-1.4 edge'], 'Edge.pdf')] });
    await waitFor(async () => expect(await attached(t)).toHaveLength(3));
    drop(document.body, { files: [new File(['%PDF-1.4 page'], 'Page.pdf')] });
    await waitFor(async () => expect((await attached(t)).at(-1)).toEqual(['Page.pdf', 'file', 'm1']));
    expect(t.platform.files.kept.size).toBe(4);
    // Its text is as it was.
    expect(await text(popup)).toHaveValue('Brass, 75 mm');
  });

  it('says what letting go adds to while a file is over the window, and no longer once it leaves or is let go', async () => {
    await app();
    const popup = await note();
    expect(said()).toBeNull();
    expect(drag('dragover', document.body, { files: [PDF()] })).toEqual({ refused: false, taken: true });
    expect(said()).toHaveTextContent('Add to this note');
    drag('dragleave', document.body, { files: [PDF()] });
    await waitFor(() => expect(said()).toBeNull());
    drag('dragover', popup, { files: [PDF()] });
    expect(said()).toBeVisible();
    drag('drop', popup, { files: [PDF()] });
    expect(said()).toBeNull();
  });

  it('says why not, by name where there are several, in the words Add file uses', async () => {
    const t = await app();
    const popup = await note();
    drop(popup, { files: [ZIP()] });
    expect(await within(popup).findByText("This type of file can't be added.")).toHaveAttribute('role', 'alert');
    drop(popup, { files: [ZIP(), PDF()] });
    expect(await within(popup).findByText("Plans.zip: This type of file can't be added.")).toBeVisible();
    await waitFor(async () => expect(await attached(t)).toEqual([['Lease.pdf', 'file', 'm1']]));
  });

  it('takes as many as it may have, and names the rest', async () => {
    const t = await app({ more: async (w) => { for (let i = 0; i < 9; i++) await w.create('attachment', { memo_id: 'm1', kind: 'link', name: `Link ${i}`, url: 'https://example.com' }); } });
    const popup = await note();
    drop(popup, { files: [PDF(), PHOTO()] });
    await waitFor(async () => expect(await attached(t)).toHaveLength(10));
    expect(await within(popup).findByText('Hinge.png: A note can have up to 10 attachments.')).toBeVisible();
    // With no room, nothing says letting go adds it.
    expect(drag('dragover', popup, { files: [PHOTO()] })).toEqual({ refused: true, taken: true });
    expect(said()).toBeNull();
  });

  it('takes no more than it may have from two lots let go one after the other', async () => {
    const t = await app();
    const popup = await note();
    const lot = (name: string) => Array.from({ length: 6 }, (_, i) => new File([`%PDF-1.4 ${name} ${i}`], `${name} ${i}.pdf`));
    drop(popup, { files: lot('Page') });
    drop(popup, { files: lot('Plan') });
    await waitFor(async () => expect(await attached(t)).toHaveLength(10));
    await waitFor(() => expect(within(popup).getAllByRole('button', { name: /^Remove / })).toHaveLength(10));
    expect(within(popup).getByRole('alert')).toHaveTextContent('A note can have up to 10 attachments.');
    expect(await attached(t)).toHaveLength(10);
  });

  it('one that cannot be saved is held for Try again, as from Add file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = await app();
    const popup = await note();
    t.platform.files.put = () => Promise.reject(new Error('The store closed'));
    drop(popup, { files: [PDF()] });
    expect(await within(popup).findByRole('button', { name: 'Try again to save Lease.pdf' })).toBeVisible();
    expect(await attached(t)).toEqual([]);
  });

  it('text dragged is left to its field, a link too, and a picture that came as a link says why not', async () => {
    const t = await app();
    const popup = await note();
    const field = await text(popup);
    for (const types of [['text/plain'], ['text/plain', 'text/html'], ['text/uri-list', 'text/html']]) expect(drop(field, { types }).drop.taken).toBe(false);
    expect(said()).toBeNull();
    const web = ['text/uri-list', 'text/html'];
    expect(drop(popup, { types: web, html: '<a href="https://example.com">Hinges</a>' }).drop.taken).toBe(true);
    expect(within(popup).queryByRole('alert')).toBeNull();
    drop(popup, { types: web, html: '<img src="https://example.com/hinge.jpg">' });
    expect(await within(popup).findByText("That photo couldn't be read. Try another.")).toBeVisible();
    // On the text too, where its address would be typed.
    expect(drop(field, { types: web, html: '<img src="https://example.com/hinge.jpg">' }).drop.taken).toBe(true);
    expect(await attached(t)).toEqual([]);
  });

  it('over it, something open with no room for files refuses them, and the note behind gets none', async () => {
    const Two = () => {
      const [second, setSecond] = useState(false);
      return (
        <>
          <NotePopup id="m1" close={vi.fn()} />
          <button onClick={() => setSecond(true)}>Another</button>
          {second && <NewNote home={{ key: 'own', label: 'Notes', type: 'On its own', home: null }} settings={{} as Settings} close={vi.fn()} />}
          <FileDrop />
        </>
      );
    };
    const t = await renderInApp(
      <Two />,
      { sync: sync(), seed: async (w) => { await setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z'); await w.create('memo', { title: 'The hinge', body: null, saved_on: '2026-11-02' }, 'm1'); } },
    );
    await screen.findByRole('button', { name: 'Add file' });
    fireEvent.click(screen.getByText('Another'));
    await waitFor(() => expect(drag('dragover', document.body, { files: [PDF()] }).refused).toBe(false));
    drop(document.body, { files: Array.from({ length: 10 }, (_, i) => new File([`%PDF-1.4 ${i}`], `Page ${i}.pdf`)) });
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Remove Page/ })).toHaveLength(10));
    expect(drag('dragover', document.body, { files: [PDF()] }).refused).toBe(true);
    drop(document.body, { files: [PDF()] });
    expect(await attached(t)).toEqual([]);
  });

  it('what is dragged from the page itself adds nothing, such as a picture already there', async () => {
    const t = await app();
    const popup = await note();
    drag('dragstart', popup);
    expect(drop(popup, { files: [PHOTO()] }).over).toEqual({ refused: true, taken: true });
    expect(said()).toBeNull();
    // Its end isn't said where what was dragged has gone, but the pointer moves again.
    drag('dragstart', popup);
    fireEvent.pointerMove(popup);
    drop(popup, { files: [PHOTO()] });
    await waitFor(async () => expect(await attached(t)).toHaveLength(1));
  });
});

it('with nothing open to add to, or nobody signed in, a file is refused and never opened', async () => {
  const t = await app();
  await screen.findByRole('button', { name: /The hinge/ });
  expect(drop(document.body, { files: [PDF()] })).toEqual({ over: { refused: true, taken: true }, drop: { refused: false, taken: true } });
  expect(said()).toBeNull();
  expect(await attached(t)).toEqual([]);
  cleanup();
  await app({ signedIn: false });
  await userEvent.click(await screen.findByRole('button', { name: /The hinge/ }));
  await screen.findByRole('dialog', { name: 'Note: The hinge' });
  expect(drag('dragover', document.body, { files: [PDF()] })).toEqual({ refused: true, taken: true });
});

describe('everywhere else with attachments', () => {
  it("a task's popup, and Capture with its details folded, which open on it", async () => {
    const t = await app();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.click(within(nav).getByRole('button', { name: /^Capture/ }));
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    await userEvent.type(within(capture).getByRole('combobox', { name: /^Capture to/ }), 'Call the bank');
    drag('dragover', document.body, { files: [PDF()] });
    expect(said()).toHaveTextContent('Add to this task');
    drop(document.body, { files: [PDF(), PHOTO()] });
    expect(await within(capture).findByRole('button', { name: 'Remove Lease.pdf' })).toBeVisible();
    expect(await within(capture).findByRole('button', { name: 'Remove Hinge.jpg' })).toBeVisible();
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(async () => expect(await attached(t)).toHaveLength(2));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());

    await userEvent.click(within(nav).getByRole('button', { name: /^Inbox/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Fix the gate' }));
    const popup = await screen.findByRole('dialog', { name: 'Fix the gate' });
    await within(popup).findByRole('button', { name: 'Add file' });
    // Its first, which gives it its list: what's said of another stays.
    drop(document.body, { files: [new File(['%PDF-1.4 gate'], 'Gate.pdf'), new File(['PK'], 'Plans.zip')] });
    await waitFor(async () => expect(await attached(t)).toContainEqual(['Gate.pdf', 'file', 't1']));
    expect(await within(popup).findByRole('button', { name: 'Remove Gate.pdf' })).toBeVisible();
    expect(within(popup).getByText("Plans.zip: This type of file can't be added.")).toBeVisible();
  });

  it("Process's card, which opens its attachments", async () => {
    const t = await app();
    await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: /^Inbox/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Process 1 item' }));
    await screen.findByRole('heading', { name: 'Fix the gate', level: 1 });
    await waitFor(() => expect(drag('dragover', document.body, { files: [PDF()] }).refused).toBe(false));
    expect(said()).toHaveTextContent('Add to this task');
    drop(document.body, { files: [PDF()] });
    await waitFor(async () => expect(await attached(t)).toEqual([['Lease.pdf', 'file', 't1']]));
    expect(await screen.findByRole('dialog', { name: 'Attachments' })).toBeVisible();
  });

  it('a new note, whose file goes in as it is saved, and is asked about before it is closed over', async () => {
    const t = await renderInApp(
      <>
        <NewNote home={{ key: 'own', label: 'Notes', type: 'On its own', home: null }} settings={{} as Settings} close={vi.fn()} />
        <FileDrop />
      </>,
      { sync: sync(), seed: (w) => setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z') },
    );
    const popup = await screen.findByRole('dialog', { name: 'Add note' });
    expect(within(popup).queryByRole('region', { name: 'Attachments' })).toBeNull();
    await waitFor(() => expect(drag('dragover', document.body, { files: [PDF()] }).refused).toBe(false));
    expect(said()).toHaveTextContent('Add to this note');
    drop(document.body, { files: [PDF()] });
    expect(await within(popup).findByRole('button', { name: 'Remove Lease.pdf' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Add note' })).toBeVisible();
    await userEvent.type(within(popup).getByRole('textbox', { name: 'Name' }), 'The latch');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await attached(t)).toEqual([['Lease.pdf', 'file', expect.any(String)]]));
    const [made] = (await listRecords(t.db, 'memo')).filter((m) => m.title === 'The latch');
    expect((await attached(t))[0]![2]).toBe(made!.id);
    expect(t.platform.files.kept.size).toBe(1);
    await act(async () => void (await t.history.undo()));
    expect((await listRecords(t.db, 'attachment')).every((a) => a.deleted_at)).toBe(true);
  });
});
