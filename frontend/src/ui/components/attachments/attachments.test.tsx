import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { OpenError } from '../../../core/files';
import type { Files, UploadState, Usage } from '../../../core/files';
import { listRecords, transact } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { noFiles } from '../../../core/sync-testing';
import type { AppSync } from '../../../core/syncRunner';
import type { Layout } from '../../app/registry';
import { forgetHeldFiles } from '../../app/heldFiles';
import { renderScreen } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';

vi.mock('./photo', () => ({
  shrinkPhoto: async (file: Blob) => new Blob([await file.arrayBuffer()], { type: 'image/jpeg' }),
  sha256Base64: async (bytes: ArrayBuffer) => btoa(`sha256 of ${bytes.byteLength}`),
  photoName: (file: File) => file.name.replace(/\.[^.]*$/, '.jpg'),
}));

afterEach(() => {
  cleanup();
  forgetHeldFiles();
  vi.restoreAllMocks();
});

const MB = 1024 * 1024;

/** A server with attachments, through a stub sync whose files say what each test needs. */
function server(options: { usage?: Usage | null; states?: Record<string, UploadState>; open?: Files['open'] } = {}) {
  const listeners = new Set<() => void>();
  const states = new Map(Object.entries(options.states ?? {}));
  const files: Files = {
    ...noFiles(),
    usage: async () => (options.usage === undefined ? { used: 240 * MB, quota: 1024 * MB } : options.usage),
    state: (id) => states.get(id) ?? null,
    subscribe: (l) => (listeners.add(l), () => void listeners.delete(l)),
    retry: vi.fn(async (id: string) => {
      states.delete(id);
      listeners.forEach((l) => l());
    }),
    ...(options.open ? { open: options.open } : {}),
  };
  const sync = { files } as unknown as AppSync;
  return { sync, files, setState: (id: string, s: UploadState) => (states.set(id, s), listeners.forEach((l) => l())) };
}

async function seed(w: Writer) {
  await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 't1');
}

/** The task's popup, signed in unless said otherwise. */
async function open(options: HarnessOptions & { signedIn?: boolean; layout?: Layout } = {}) {
  const t = await renderScreen('task', {
    ...options,
    presentation: 'overlay',
    params: { task: 't1' },
    seed: async (w) => {
      await seed(w);
      await options.seed?.(w);
      if (options.signedIn !== false) await setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z');
    },
  });
  const popup = await screen.findByRole('dialog', { name: 'Fix the gate' });
  return { t, popup, section: within(popup).getByRole('region', { name: 'Attachments' }) };
}

const pageAsText = async (w: Writer) => {
  await w.create('attachment', { task_id: 't1', kind: 'file', name: 'page.html', size: 3, type: 'text/plain', sha256: 'x', uploaded_at: '2026-11-02T19:00:00Z' }, 'a1');
};
const pdfFile = (name = 'Lease.pdf') => new File(['%PDF-1.7'], name, { type: 'application/pdf' });
const photoFile = (name = 'Whiteboard.png', size = 3) => new File([new Uint8Array(size)], name, { type: 'image/png' });

describe('attachments in the popup', () => {
  // As Address takes focus, the iPhone settles which fields its keyboard bar's arrows reach, and leaves out one that's
  // covered or off the screen.
  it("Add link shows both of its fields before Address takes focus, so the keyboard's Next reaches the name", async () => {
    const { section } = await open({ signedIn: false });
    const scrolled: [Element, unknown, boolean][] = [];
    Element.prototype.scrollIntoView = function (options) {
      scrolled.push([this, options, document.activeElement?.tagName === 'INPUT']);
    };
    try {
      await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
    expect(scrolled).toEqual([[within(section).getByRole('group', { name: 'Paste a link' }), { block: 'nearest' }, false]]);
    expect(within(section).getByRole('textbox', { name: 'Address' })).toHaveFocus();
  });

  it('adds a link, opens it outside the app, and removes it with Undo', async () => {
    const { t, section } = await open({ signedIn: false });
    // Not signed in, so there's nowhere to keep a photo: only Add link, which opens its fields at once.
    expect(within(section).queryByRole('button', { name: 'Add photo' })).toBeNull();
    expect(within(section).getByRole('button', { name: 'Add link' }).querySelector('svg')).not.toBeNull();
    await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
    const address = within(section).getByRole('textbox', { name: 'Address' });
    expect(address).toHaveFocus();
    await userEvent.type(address, 'javascript:alert(1)');
    await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
    expect(within(section).getByRole('alert')).toHaveTextContent('Enter a web address, starting https:// or http://.');
    await userEvent.clear(address);
    await userEvent.type(address, 'https://docs.example.com/q3');
    await userEvent.type(within(section).getByRole('textbox', { name: 'Name (optional)' }), 'Q3 numbers{Enter}');
    const link = await within(section).findByRole('link', { name: 'Q3 numbers' });
    expect(link).toHaveAttribute('href', 'https://docs.example.com/q3');
    expect(link).toHaveAttribute('target', '_blank');
    expect(within(section).getByText('Link · docs.example.com')).toBeInTheDocument();
    // Enter added the link, and didn't save and close the popup.
    expect(screen.getByRole('dialog', { name: 'Fix the gate' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Add link' })).toHaveFocus();
    const [record] = await listRecords(t.db, 'attachment');
    expect(record).toMatchObject({ task_id: 't1', kind: 'link', name: 'Q3 numbers', url: 'https://docs.example.com/q3' });

    await userEvent.click(within(section).getByRole('button', { name: 'Remove Q3 numbers' }));
    expect(await screen.findByText('Removed Q3 numbers.')).toBeVisible();
    await waitFor(() => expect(within(section).queryByRole('link', { name: 'Q3 numbers' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await within(section).findByRole('link', { name: 'Q3 numbers' })).toBeVisible();
  });

  it('undoes a removal from the history, after its toast has gone', async () => {
    const { t, section } = await open({
      signedIn: false,
      seed: (w) => w.create('attachment', { task_id: 't1', kind: 'link', name: 'Q3 numbers', url: 'https://docs.example.com/q3' }, 'a1').then(() => undefined),
    });
    await userEvent.click(await within(section).findByRole('button', { name: 'Remove Q3 numbers' }));
    expect(await screen.findByText('Removed Q3 numbers.')).toBeVisible();
    expect(t.history.next().undo).toBe('Remove');
    expect((await t.history.undo()).kind).toBe('done');
    expect(await within(section).findByRole('link', { name: 'Q3 numbers' })).toBeVisible();
  });

  it("shows a link that doesn't go to the web as text", async () => {
    const { section } = await open({ signedIn: false, seed: (w) => w.create('attachment', { task_id: 't1', kind: 'link', name: 'Run me', url: 'javascript:alert(1)' }) });
    expect(await within(section).findByText('Run me')).toBeVisible();
    expect(within(section).queryByRole('link')).toBeNull();
    expect(within(section).queryByRole('button', { name: 'Open Run me' })).toBeNull();
  });

  it('names a link by its site when given no name', async () => {
    const { section } = await open({ signedIn: false });
    await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
    await userEvent.type(within(section).getByRole('textbox', { name: 'Address' }), 'https://www.example.com/a');
    await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
    expect(await within(section).findByRole('link', { name: 'example.com' })).toBeVisible();
  });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`adds a photo straight from the system's picker, kept here as a JPEG until it uploads, with the storage used (${layout})`, async () => {
      const { sync } = server();
      const { t, section } = await open({ sync, layout });
      // The storage used sits under the two buttons.
      expect(await within(section).findByText('240 MB of 1 GB used.')).toBeVisible();
      const add = within(section).getByRole('button', { name: 'Add photo' });
      expect(add.querySelector('svg')).not.toBeNull();
      // One button for the system's picker, which on iPhone offers the camera and the library itself.
      const picker = within(section).getByLabelText('Add photo', { selector: 'input' }) as HTMLInputElement;
      expect(picker).not.toHaveAttribute('capture');
      const clicked = vi.spyOn(picker, 'click');
      await userEvent.click(add);
      expect(clicked).toHaveBeenCalled();
      fireEvent.change(picker, { target: { files: [photoFile()] } });
      expect(await within(section).findByRole('button', { name: 'Open Whiteboard.jpg' })).toBeVisible();
      expect(within(section).getByText('Waiting to upload')).toBeVisible();
      const [record] = await listRecords(t.db, 'attachment');
      expect(record).toMatchObject({ task_id: 't1', kind: 'photo', name: 'Whiteboard.jpg', size: 3, type: 'image/jpeg', sha256: btoa('sha256 of 3') });
      expect(t.platform.files.kept.get(record!.id)?.type).toBe('image/jpeg');
    });
  }

  it('stops a photo that would pass the quota, and turns photos off when storage is full', async () => {
    const nearly = server({ usage: { used: 1024 * MB - 2, quota: 1024 * MB } });
    let view = await open({ sync: nearly.sync });
    await within(view.section).findByText(/of 1 GB used/);
    fireEvent.change(within(view.section).getByLabelText('Add photo', { selector: 'input' }), { target: { files: [photoFile()] } });
    expect(await within(view.section).findByRole('alert')).toHaveTextContent('Storage full: 1 GB of 1 GB used. Remove attachments to make room.');
    expect(await listRecords(view.t.db, 'attachment')).toEqual([]);
    cleanup();

    const full = server({ usage: { used: 1024 * MB, quota: 1024 * MB } });
    view = await open({ sync: full.sync });
    expect(await within(view.section).findByText(/Storage full: 1 GB of 1 GB used/)).toBeVisible();
    expect(within(view.section).getByRole('button', { name: 'Add photo' })).toBeDisabled();
    // Links take no storage.
    expect(within(view.section).getByRole('button', { name: 'Add link' })).toBeEnabled();
  });

  it("offers only links on a server with no attachments, and on a Mac app from before them", async () => {
    let view = await open({ sync: server({ usage: null }).sync });
    await waitFor(() => expect(within(view.section).getByRole('button', { name: 'Add link' })).toBeVisible());
    expect(within(view.section).queryByRole('button', { name: 'Add photo' })).toBeNull();
    cleanup();
    view = await open({ sync: server().sync, filesBlocked: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(within(view.section).getByRole('button', { name: 'Add link' })).toBeVisible();
    expect(within(view.section).queryByRole('button', { name: 'Add photo' })).toBeNull();
  });

  it('shows each upload’s state on its row: progress, the hourly limit, and storage full with Retry', async () => {
    const photo = async (w: Writer) => w.create('attachment', { task_id: 't1', kind: 'photo', name: 'Gate.jpg', size: 2048, type: 'image/jpeg', sha256: 'x' }, 'a1');
    const s = server({ states: { a1: { kind: 'uploading', sent: 1024 } } });
    const { section } = await open({ sync: s.sync, seed: photo });
    expect(await within(section).findByText('Uploading, 1 KB of 2 KB')).toBeVisible();
    expect(within(section).getByRole('progressbar', { name: 'Uploading Gate.jpg' })).toHaveAttribute('aria-valuenow', '50');
    act(() => s.setState('a1', { kind: 'limit', from: '2026-11-02T21:00:00Z' }));
    expect(within(section).getByText('Waiting to upload, from 3pm')).toBeVisible();
    act(() => s.setState('a1', { kind: 'full' }));
    expect(within(section).getByText('Not uploaded: storage full')).toHaveClass('attachalert');
    await userEvent.click(within(section).getByRole('button', { name: 'Retry uploading Gate.jpg' }));
    expect(s.files.retry).toHaveBeenCalledWith('a1');
    // Past the ten a task may have, as two devices adding at once can make.
    act(() => s.setState('a1', { kind: 'tooMany' }));
    expect(within(section).getByText("Couldn't upload: too many attachments.")).toHaveClass('attachalert');
    await userEvent.click(within(section).getByRole('button', { name: 'Retry uploading Gate.jpg' }));
    expect(s.files.retry).toHaveBeenCalledTimes(2);
  });

  it('says when a photo changed while it uploaded, with nothing to retry', async () => {
    const photo = async (w: Writer) => w.create('attachment', { task_id: 't1', kind: 'photo', name: 'Gate.jpg', size: 2048, type: 'image/jpeg', sha256: 'x' }, 'a1');
    const s = server({ states: { a1: { kind: 'changed' } } });
    const { section } = await open({ sync: s.sync, seed: photo });
    expect(await within(section).findByText("Couldn't upload. Try adding it again.")).toHaveClass('attachalert');
    expect(within(section).queryByRole('button', { name: 'Retry uploading Gate.jpg' })).toBeNull();
    expect(within(section).getByRole('button', { name: 'Remove Gate.jpg' })).toBeVisible();
  });

  it('opens an uploaded photo from the device, and says why it cannot', async () => {
    const photo = async (w: Writer) =>
      w.create('attachment', { task_id: 't1', kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x', uploaded_at: '2026-11-02T19:00:00Z' }, 'a1');
    let calls = 0;
    const s = server({
      open: async () => {
        calls++;
        if (calls === 1) throw new OpenError('limit', '2026-11-02T21:00:00Z');
        if (calls === 2) throw new OpenError('gone');
        return new Blob(['abc'], { type: 'image/jpeg' });
      },
    });
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    const { section } = await open({ sync: s.sync, seed: photo });
    expect(await within(section).findByText('Photo · 1 KB')).toBeVisible();
    const name = within(section).getByRole('button', { name: 'Open Gate.jpg' });
    await userEvent.click(name);
    expect(await within(section).findByText('Too many downloads this hour. Try again at 3pm.')).toBeVisible();
    await userEvent.click(name);
    expect(await within(section).findByText('File no longer available')).toBeVisible();
    await userEvent.click(name);
    const viewer = await screen.findByRole('dialog', { name: 'Gate.jpg' });
    expect(within(viewer).getByRole('img', { name: 'Gate.jpg' })).toHaveAttribute('src', 'blob:photo');
  });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`adds a file from the system's picker, kept here as it is until it uploads (${layout})`, async () => {
      const { t, section } = await open({ sync: server().sync, layout });
      const add = await within(section).findByRole('button', { name: 'Add file' });
      const picker = within(section).getByLabelText('Add file', { selector: 'input' }) as HTMLInputElement;
      // Offered images, an iPhone asks library, camera or files before it shows the files.
      expect(picker.accept.includes('image/')).toBe(layout === 'desktop');
      expect(picker.accept.split(',')).toEqual(expect.arrayContaining(['application/pdf', '.docx', '.csv']));
      const clicked = vi.spyOn(picker, 'click');
      await userEvent.click(add);
      expect(clicked).toHaveBeenCalled();
      fireEvent.change(picker, { target: { files: [pdfFile()] } });
      expect(await within(section).findByRole('button', { name: 'Download Lease.pdf' })).toBeVisible();
      expect(within(section).getByText('Waiting to upload')).toBeVisible();
      const [record] = await listRecords(t.db, 'attachment');
      expect(record).toMatchObject({ task_id: 't1', kind: 'file', name: 'Lease.pdf', size: 8, type: 'application/pdf', sha256: btoa('sha256 of 8') });
      expect(await t.platform.files.kept.get(record!.id)!.text()).toBe('%PDF-1.7');

      await userEvent.click(within(section).getByRole('button', { name: 'Remove Lease.pdf' }));
      expect(await screen.findByText('Removed Lease.pdf.')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await within(section).findByRole('button', { name: 'Download Lease.pdf' })).toBeVisible();
    });
  }

  it('shows a file only once its bytes are kept, and then that it is waiting to upload', async () => {
    const { t, section } = await open({ sync: server().sync });
    await within(section).findByRole('button', { name: 'Add file' });
    let keep = () => {};
    const { put } = t.platform.files;
    const asked = vi.fn();
    t.platform.files.put = (id, file) => (asked(), new Promise((resolve) => (keep = () => void put(id, file).then(resolve))));
    fireEvent.change(within(section).getByLabelText('Add file', { selector: 'input' }), { target: { files: [pdfFile()] } });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    // Nothing that could reach another device without them.
    expect(await listRecords(t.db, 'attachment')).toEqual([]);
    await act(async () => keep());
    expect(await within(section).findByText('Waiting to upload')).toBeVisible();
    const [file] = await listRecords(t.db, 'attachment');
    expect([...t.platform.files.kept.keys()]).toEqual([file!.id]);
  });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`says a photo and a file couldn't be saved, writes nothing, and keeps each for Try again (${layout})`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { t, section } = await open({ sync: server().sync, layout });
      await within(section).findByRole('button', { name: 'Add file' });
      const { put } = t.platform.files;
      const broken = vi.fn(() => Promise.reject(new Error('The file store closed')));
      t.platform.files.put = broken;
      fireEvent.change(within(section).getByLabelText('Add photo', { selector: 'input' }), { target: { files: [photoFile()] } });
      expect(await within(section).findByRole('alert')).toHaveTextContent("Couldn't save Whiteboard.jpg.");
      // Another chosen next doesn't take the first's place.
      fireEvent.change(within(section).getByLabelText('Add file', { selector: 'input' }), { target: { files: [pdfFile()] } });
      await waitFor(() => expect(within(section).getAllByRole('alert')).toHaveLength(2));
      expect(await listRecords(t.db, 'attachment')).toEqual([]);

      // Still broken, it's said again.
      await userEvent.click(within(section).getByRole('button', { name: 'Try again to save Whiteboard.jpg' }));
      await waitFor(() => expect(broken).toHaveBeenCalledTimes(3));
      await waitFor(() => expect(within(section).getAllByRole('alert')).toHaveLength(2));

      t.platform.files.put = put;
      await userEvent.click(within(section).getByRole('button', { name: 'Try again to save Whiteboard.jpg' }));
      expect(await within(section).findByText('Added Whiteboard.jpg.')).toBeInTheDocument();
      expect(within(section).getByRole('button', { name: 'Add link' })).toHaveFocus();
      await userEvent.click(within(section).getByRole('button', { name: 'Try again to save Lease.pdf' }));
      await waitFor(async () => expect(await listRecords(t.db, 'attachment')).toHaveLength(2));
      expect(within(section).queryByRole('alert')).toBeNull();
      const made = await listRecords(t.db, 'attachment');
      expect([...t.platform.files.kept.keys()].sort()).toEqual(made.map((a) => a.id).sort());
    });
  }

  describe("one that couldn't be saved", () => {
    const broken = () => Promise.reject(new Error('The store closed'));
    const choosePhoto = (section: HTMLElement) => fireEvent.change(within(section).getByLabelText('Add photo', { selector: 'input' }), { target: { files: [photoFile()] } });
    /** A task's popup, as it opens, in place of any open before it. What's held is the page's, whichever popup is open. */
    async function show(task = 't1', links = 0) {
      cleanup();
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const t = await renderScreen('task', {
        sync: server().sync,
        presentation: 'overlay',
        params: { task },
        seed: async (w) => {
          await seed(w);
          await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 't2');
          for (let i = 0; i < links; i++) await w.create('attachment', { task_id: 't1', kind: 'link', name: `Link ${i}`, url: 'https://example.com' });
          await setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z');
        },
      });
      const section = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Attachments' });
      if (links < 10) await within(section).findByRole('button', { name: 'Add photo' });
      return { t, section };
    }
    /** Saved at last, so the page holds nothing. */
    async function tryAgain({ t, section }: Awaited<ReturnType<typeof show>>) {
      await userEvent.click(within(section).getByRole('button', { name: 'Try again to save Whiteboard.jpg' }));
      await waitFor(async () => expect(await listRecords(t.db, 'attachment')).toMatchObject([{ task_id: 't1', name: 'Whiteboard.jpg' }]));
      expect(within(section).queryByRole('alert')).toBeNull();
    }

    it('is held for its task once the popup closes, and no other, for Try again when it opens next', async () => {
      const first = await show();
      first.t.platform.files.put = broken;
      choosePhoto(first.section);
      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save Whiteboard.jpg.");
      await show('t2');
      expect(screen.queryByRole('alert')).toBeNull();
      const again = await show();
      expect(within(again.section).getByRole('alert')).toHaveTextContent("Couldn't save Whiteboard.jpg.");
      await tryAgain(again);
      await show();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('is held until it is saved, however long Try again takes, which is pressed once, and said again if it fails', async () => {
      const first = await show();
      const { put } = first.t.platform.files;
      first.t.platform.files.put = broken;
      choosePhoto(first.section);
      const before = await within(first.section).findByRole('alert');
      let settle: { keep(): void; fail(): void };
      const asked = vi.fn();
      first.t.platform.files.put = (id, file) => (asked(), new Promise((resolve, reject) => (settle = { keep: () => void put(id, file).then(resolve), fail: () => reject(new Error('The store closed')) })));
      const again = () => within(first.section).getByRole('button', { name: 'Try again to save Whiteboard.jpg' });
      await userEvent.click(again());
      await waitFor(() => expect(asked).toHaveBeenCalledOnce());
      expect(localStorage.getItem('multiscale.unsavedFiles')).toContain('Whiteboard.jpg');
      expect(again()).toBeDisabled();
      await userEvent.click(again());
      expect(asked).toHaveBeenCalledOnce();
      await act(async () => settle.fail());
      // A new line, so a screen reader says it.
      await waitFor(() => expect(again()).toBeEnabled());
      expect(within(first.section).getByRole('alert')).not.toBe(before);
      await userEvent.click(again());
      await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
      await act(async () => settle.keep());
      await waitFor(() => expect(within(first.section).queryByRole('alert')).toBeNull());
      expect(localStorage.getItem('multiscale.unsavedFiles')).toBeNull();
    });

    it('is held too when the popup closed before it failed', async () => {
      const { t, section } = await show();
      let fail = () => {};
      const asked = vi.fn();
      t.platform.files.put = () => (asked(), new Promise((_, reject) => (fail = () => reject(new Error('The store closed')))));
      choosePhoto(section);
      await waitFor(() => expect(asked).toHaveBeenCalled());
      cleanup();
      await act(async () => fail());
      const again = await show();
      expect(within(again.section).getByRole('alert')).toHaveTextContent("Couldn't save Whiteboard.jpg.");
      await tryAgain(again);
    });

    // As a phone does to a page it ends while the app sleeps: only its name can be left.
    it('is still said to be unsaved once the page has loaded again, until it is added or dismissed', async () => {
      // The page that goes takes what it listened for with it.
      const asking = vi.spyOn(window, 'addEventListener');
      const gone = () => asking.mock.calls.forEach(([name, listener]) => name === 'beforeunload' && window.removeEventListener(name, listener as EventListener));
      const reload = async () => {
        cleanup();
        gone();
        vi.resetModules();
        const [{ renderScreen: render }, { meta }] = [await import('../../app/testing'), { meta: META.lastSyncAt }];
        const t = await render('task', {
          sync: server().sync,
          presentation: 'overlay',
          params: { task: 't1' },
          seed: async (w) => {
            await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 't1');
            await setMeta(w.sql, meta, '2026-11-02T19:00:00Z');
          },
        });
        const section = within(await screen.findByRole('dialog')).getByRole('region', { name: 'Attachments' });
        await within(section).findByRole('button', { name: 'Add photo' });
        return { t, section };
      };
      const first = await reload();
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      first.t.platform.files.put = broken;
      choosePhoto(first.section);
      await within(first.section).findByRole('alert');
      fireEvent.change(within(first.section).getByLabelText('Add file', { selector: 'input' }), { target: { files: [pdfFile()] } });
      await waitFor(() => expect(within(first.section).getAllByRole('alert')).toHaveLength(2));

      const again = await reload();
      expect(within(again.section).getAllByRole('alert').map((e) => e.textContent)).toEqual(["Couldn't save Whiteboard.jpg. Add it again. Dismiss", "Couldn't save Lease.pdf. Add it again. Dismiss"]);
      // Nothing of theirs is here to lose, so the page closes without asking.
      expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
      choosePhoto(again.section);
      await waitFor(() => expect(within(again.section).getAllByRole('alert')).toHaveLength(1));
      await userEvent.click(within(again.section).getByRole('button', { name: 'Dismiss Lease.pdf' }));
      expect(within(again.section).queryByRole('alert')).toBeNull();
      expect(within((await reload()).section).queryByRole('alert')).toBeNull();
      expect(localStorage.getItem('multiscale.unsavedFiles')).toBeNull();
      gone();
    });

    it('asks before the page closes, as with any change not saved', async () => {
      const leaving = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
      const { t, section } = await show();
      t.platform.files.put = broken;
      choosePhoto(section);
      await within(section).findByRole('alert');
      cleanup();
      expect(leaving()).toBe(true);
      await tryAgain(await show());
      cleanup();
      expect(leaving()).toBe(false);
    });

    it('says so when the device is out of space', async () => {
      const first = await show();
      const { put } = first.t.platform.files;
      first.t.platform.files.put = () => Promise.reject(new DOMException('Full', 'QuotaExceededError'));
      choosePhoto(first.section);
      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save Whiteboard.jpg: this device is out of space.");
      first.t.platform.files.put = put;
      await tryAgain(first);
    });

    it('waits while its task has all the attachments it may', async () => {
      const { t, section } = await show();
      t.platform.files.put = broken;
      choosePhoto(section);
      await screen.findByRole('alert');
      await show('t1', 10);
      expect(await screen.findByText('A task can have up to 10 attachments.')).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't save Whiteboard.jpg.");
      expect(screen.queryByRole('button', { name: /^Try again/ })).toBeNull();
      await tryAgain(await show());
    });
  });

  it("says a file isn't uploaded yet while this device's store can't be read", async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { sync, setState } = server();
    const { t, section } = await open({ sync });
    await within(section).findByRole('button', { name: 'Add file' });
    t.platform.files.get = () => Promise.reject(new Error('The store closed'));
    await act(() => transact(t.db, t.clock, (w) => w.create('attachment', { task_id: 't1', kind: 'file', name: 'Lease.pdf', size: 3, type: 'application/pdf', sha256: 'x' }, 'a1')));
    act(() => setState('a1', { kind: 'waiting' }));
    expect(await within(section).findByText('Not uploaded yet')).toBeVisible();
    expect(within(section).queryByText(/lost/)).toBeNull();
    expect(said).toHaveBeenCalledWith('Reading a file kept here failed', expect.any(Error));
  });

  it('adds two files picked close together, whichever is kept first', async () => {
    const { t, section } = await open({ sync: server().sync });
    const input = () => within(section).getByLabelText('Add file', { selector: 'input' });
    await within(section).findByRole('button', { name: 'Add file' });
    const { put } = t.platform.files;
    const keep: (() => void)[] = [];
    t.platform.files.put = (id, file) => new Promise((resolve) => keep.push(() => void put(id, file).then(resolve)));
    fireEvent.change(input(), { target: { files: [pdfFile('First.pdf')] } });
    fireEvent.change(input(), { target: { files: [pdfFile('Second.pdf')] } });
    await waitFor(() => expect(keep).toHaveLength(2));
    await act(async () => keep[1]!());
    await act(async () => keep[0]!());
    await waitFor(async () => expect((await listRecords(t.db, 'attachment')).map((a) => a.name).sort()).toEqual(['First.pdf', 'Second.pdf']));
    expect(t.platform.files.kept.size).toBe(2);
  });

  it('looks whether a file added here is lost as its row shows, and not while the store cannot say', async () => {
    const missing = vi.fn(async () => undefined);
    const s = server();
    Object.assign(s.sync.files, { missing });
    const row = (w: Writer) => w.create('attachment', { task_id: 't1', kind: 'file', name: 'Lease.pdf', size: 3, type: 'application/pdf', sha256: 'x' }, 'a1');
    await open({ sync: s.sync, seed: row });
    await waitFor(() => expect(missing).toHaveBeenCalledWith('a1'));
    missing.mockClear();
    cleanup();
    await open({ sync: s.sync, seed: (w) => w.create('attachment', { task_id: 't1', kind: 'file', name: 'Lease.pdf', size: 3, type: 'application/pdf', sha256: 'x', uploaded_at: '2026-11-02T19:00:00Z' }, 'a1') });
    await screen.findByText(/^PDF/);
    expect(missing).not.toHaveBeenCalled();
    cleanup();
    // The store fails rather than answering that it has none.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const get = vi.fn(() => Promise.reject(new Error('The store closed')));
    await open({ sync: s.sync, seed: row, files: { get } });
    await waitFor(() => expect(get).toHaveBeenCalledWith('a1'));
    expect(await screen.findByText('Not uploaded yet')).toBeVisible();
    expect(missing).not.toHaveBeenCalled();
  });

  it('says a photo and a file are lost, with nothing to retry', async () => {
    const { section } = await open({
      sync: server({ states: { a1: { kind: 'lost' }, a2: { kind: 'lost' } } }).sync,
      seed: async (w) => {
        await w.create('attachment', { task_id: 't1', kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x' }, 'a1');
        await w.create('attachment', { task_id: 't1', kind: 'file', name: 'Lease.pdf', size: 3, type: 'application/pdf', sha256: 'x' }, 'a2');
      },
    });
    expect(await within(section).findByText('Photo lost before it uploaded. Add it again.')).toBeVisible();
    expect(within(section).getByText('File lost before it uploaded. Add it again.')).toBeVisible();
    expect(within(section).queryByRole('button', { name: /^Retry/ })).toBeNull();
  });

  it('adds an image chosen as a file as a photo', async () => {
    const { t, section } = await open({ sync: server().sync });
    await within(section).findByRole('button', { name: 'Add file' });
    const png = new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])], 'Board.png', { type: 'image/png' });
    fireEvent.change(within(section).getByLabelText('Add file', { selector: 'input' }), { target: { files: [png] } });
    expect(await within(section).findByRole('button', { name: 'Open Board.jpg' })).toBeVisible();
    expect((await listRecords(t.db, 'attachment'))[0]).toMatchObject({ kind: 'photo', type: 'image/jpeg' });
  });

  it.each([
    ['a page', new File(['<html><script>alert(1)</script>'], 'page.html', { type: 'text/html' }), "This type of file can't be added."],
    ['a page named as a PDF', new File(['<html><script>alert(1)</script>'], 'page.pdf', { type: 'application/pdf' }), "This type of file can't be added."],
    ['a drawing that can hold a script', new File(['<svg onload="alert(1)">'], 'icon.svg', { type: 'image/svg+xml' }), "This type of file can't be added."],
    ['a file over the limit', new File(['%PDF-', new Uint8Array(14 * MB)], 'Plans.pdf'), 'This file is 14 MB. Files can be up to 10 MB.'],
  ])('refuses %s, and says why', async (_, file, why) => {
    const { t, section } = await open({ sync: server().sync });
    await within(section).findByRole('button', { name: 'Add file' });
    fireEvent.change(within(section).getByLabelText('Add file', { selector: 'input' }), { target: { files: [file] } });
    expect(await within(section).findByRole('alert')).toHaveTextContent(why);
    expect(await listRecords(t.db, 'attachment')).toEqual([]);
  });

  it('says a file’s kind and size, with an icon for its kind, and its name as text', async () => {
    const files: [string, string, string][] = [
      ['Lease.pdf', 'application/pdf', 'file-pdf'],
      ['<b>Letter</b>.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'file-text'],
      ['Costs.csv', 'text/csv', 'file-sheet'],
      // From a newer app, which takes a type this one doesn't know.
      ['Model.step', 'model/step', 'file'],
    ];
    const { section } = await open({
      sync: server().sync,
      seed: async (w) => {
        for (const [name, type] of files) await w.create('attachment', { task_id: 't1', kind: 'file', name, type, size: 2048, sha256: 'x', uploaded_at: '2026-11-02T19:00:00Z' });
      },
    });
    for (const [i, line] of ['PDF · 2 KB', 'Document · 2 KB', 'Spreadsheet · 2 KB', 'File · 2 KB'].entries()) {
      const row = (await within(section).findByRole('button', { name: `Download ${files[i]![0]}` })).closest('li')!;
      expect(within(row).getByText(line)).toBeVisible();
      expect(row.querySelector('.attachicon svg')).toHaveAttribute('data-icon', files[i]![2]);
    }
  });

  it('downloads a file under its own type and ending, never showing it in the page', async () => {
    const s = server({ open: async () => new Blob(['<html>'], { type: 'text/html' }) });
    const made: Blob[] = [];
    const clicked: HTMLAnchorElement[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => (made.push(blob), 'blob:file'));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    const { section } = await open({ sync: s.sync, seed: pageAsText });
    await userEvent.click(await within(section).findByRole('button', { name: 'Download page.html' }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    expect(clicked[0]).toMatchObject({ download: 'page.html.txt', href: 'blob:file' });
    expect(made.map((b) => b.type)).toEqual(['text/plain']);
    expect(screen.queryByRole('dialog', { name: 'page.html' })).toBeNull();
  });

  it("opens a file in the system's viewer on an iPhone, and says why it cannot", async () => {
    let offline = true;
    const s = server({
      open: async () => {
        if (offline) throw new OpenError('offline');
        return new Blob(['<html>'], { type: 'text/html' });
      },
    });
    const openFile = vi.fn(async () => undefined);
    const { section } = await open({ sync: s.sync, seed: pageAsText, layout: 'phone', openFile });
    const name = await within(section).findByRole('button', { name: 'Open page.html' });
    await userEvent.click(name);
    expect(await within(section).findByRole('alert')).toHaveTextContent("page.html: Couldn't open it. Check your connection.");
    offline = false;
    await userEvent.click(name);
    await waitFor(() => expect(openFile).toHaveBeenCalledWith('page.html.txt', expect.objectContaining({ type: 'text/plain' })));
    expect(within(section).queryByText("Couldn't open it. Check your connection.")).toBeNull();
  });

  it('says a file was added, moves to the limit once the tenth is, and says why one that was uploading failed', async () => {
    const nine = async (w: Writer) => {
      for (let i = 0; i < 9; i++) await w.create('attachment', { task_id: 't1', kind: 'link', name: `Link ${i}`, url: `https://example.com/${i}` });
    };
    const s = server();
    const { t, section } = await open({ sync: s.sync, seed: nine });
    await within(section).findByRole('button', { name: 'Remove Link 8' });
    await within(section).findByRole('button', { name: 'Add file' });
    fireEvent.change(within(section).getByLabelText('Add file', { selector: 'input' }), { target: { files: [pdfFile()] } });
    expect(await within(section).findByText('Added Lease.pdf.')).toHaveAttribute('aria-live', 'polite');
    // Its button has gone, so focus goes to why rather than to the page behind.
    await waitFor(() => expect(within(section).getByText('A task can have up to 10 attachments.')).toHaveFocus());
    const [file] = (await listRecords(t.db, 'attachment')).filter((a) => a.kind === 'file');
    act(() => s.setState(file!.id, { kind: 'uploading', sent: 1 }));
    expect(within(section).queryByRole('alert')).toBeNull();
    act(() => s.setState(file!.id, { kind: 'full' }));
    expect(within(section).getByRole('alert')).toHaveTextContent('Lease.pdf: Not uploaded: storage full');
  });

  it('opens a file once however often it is pressed, and says it is opening', async () => {
    let arrive = (_: Blob) => {};
    const openOnce = vi.fn(() => new Promise<Blob>((resolve) => (arrive = resolve)));
    const openFile = vi.fn(async () => undefined);
    const { section } = await open({ sync: server({ open: openOnce }).sync, seed: pageAsText, openFile });
    const name = await within(section).findByRole('button', { name: 'Open page.html' });
    await userEvent.click(name);
    await userEvent.click(name);
    expect(within(section).getByText('Opening…')).toBeVisible();
    arrive(new Blob(['hello']));
    await waitFor(() => expect(openFile).toHaveBeenCalledOnce());
    expect(openOnce).toHaveBeenCalledOnce();
    expect(within(section).queryByText('Opening…')).toBeNull();
  });

  it('takes no more than ten', async () => {
    const ten = async (w: Writer) => {
      for (let i = 0; i < 10; i++) await w.create('attachment', { task_id: 't1', kind: 'link', name: `Link ${i}`, url: `https://example.com/${i}` });
    };
    const { section } = await open({ seed: ten, signedIn: false });
    expect(await within(section).findByText('A task can have up to 10 attachments.')).toBeVisible();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(section).getByText('A task can have up to 10 attachments.').childNodes).toHaveLength(1);
    expect(within(section).queryByRole('button', { name: /^Add (link|photo|file)$/ })).toBeNull();
  });
});

describe('the Now card', () => {
  it('lists the block’s task’s links, each opening outside the app, and says how many photos and files it has', async () => {
    const zone = 'America/Chicago';
    await renderScreen('today', {
      now: '2026-11-02T20:00:00Z',
      zone,
      seed: async (w) => {
        await w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' }, 'week:2026-11-02');
        await w.create('task', { kind: 'one_off', title: 'Write the report' }, 't1');
        await w.create('time_block', { task_id: 't1', start: '2026-11-02T19:00:00Z', end: '2026-11-02T21:00:00Z', tz: zone }, 'b1');
        await w.create('attachment', { task_id: 't1', kind: 'link', name: 'Brief', url: 'https://example.com/brief' });
        await w.create('attachment', { task_id: 't1', kind: 'photo', name: 'Board.jpg', size: 3, type: 'image/jpeg', sha256: 'x' });
        await w.create('attachment', { task_id: 't1', kind: 'file', name: 'Terms.pdf', size: 3, type: 'application/pdf', sha256: 'x' });
        // A removed one doesn't count.
        await w.create('attachment', { task_id: 't1', kind: 'link', name: 'Old', url: 'https://example.com/old', deleted_at: '2026-11-02T19:00:00Z' });
      },
    });
    const now = await screen.findByRole('region', { name: 'Current block' });
    const link = await within(now).findByRole('link', { name: 'Brief' });
    expect(link).toHaveAttribute('href', 'https://example.com/brief');
    expect(link).toHaveAttribute('target', '_blank');
    expect(within(now).queryByRole('link', { name: 'Old' })).toBeNull();
    expect(within(now).getByText('1 photo, 1 file')).toBeVisible();
  });
});

describe("Capture's attachments", () => {
  for (const layout of ['desktop', 'phone'] as const) {
    it(`wait until the task is saved, then go in with it, a photo and a file kept to upload (${layout})`, async () => {
      const { sync } = server();
      const t = await renderScreen('capture', {
        layout,
        sync,
        presentation: 'overlay',
        seed: (w) => setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z'),
      });
      const capture = await screen.findByRole('dialog', { name: 'Capture' });
      await userEvent.type(within(capture).getByRole('combobox', { name: /^Capture to/ }), 'Fix the gate');
      await userEvent.click(within(capture).getByRole('button', { name: 'Add details' }));
      const section = within(capture).getByRole('region', { name: 'Attachments' });
      await within(section).findByRole('button', { name: 'Add photo' });
      fireEvent.change(within(section).getByLabelText('Add photo', { selector: 'input' }), { target: { files: [photoFile('Hinge.png')] } });
      expect(await within(section).findByText('Uploads when you save')).toBeVisible();
      fireEvent.change(within(section).getByLabelText('Add file', { selector: 'input' }), { target: { files: [pdfFile()] } });
      await waitFor(() => expect(within(section).getAllByText('Uploads when you save')).toHaveLength(2));
      expect(within(section).getByRole('button', { name: 'Remove Lease.pdf' })).toBeVisible();
      await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
      await userEvent.type(within(section).getByRole('textbox', { name: 'Address' }), 'https://example.com/hinges');
      await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
      expect(within(section).getByText('Link · example.com')).toBeVisible();
      // Removing one says so, and focus stays in Capture.
      await userEvent.click(within(section).getByRole('button', { name: 'Add link' }));
      await userEvent.type(within(section).getByRole('textbox', { name: 'Address' }), 'https://example.com/wrong{Enter}');
      await userEvent.click(within(section).getAllByRole('button', { name: 'Remove example.com' })[1]!);
      expect(within(section).getByText('Removed example.com.')).toHaveAttribute('aria-live', 'polite');
      expect(within(section).getByRole('button', { name: 'Add link' })).toHaveFocus();
      // Nothing is written before Save.
      expect(await listRecords(t.db, 'attachment')).toEqual([]);
      await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
      await waitFor(async () => expect(await listRecords(t.db, 'attachment')).toHaveLength(3));
      const [task] = await listRecords(t.db, 'task');
      const [photo, file, link] = await listRecords(t.db, 'attachment');
      expect(photo).toMatchObject({ task_id: task!.id, kind: 'photo', name: 'Hinge.jpg', type: 'image/jpeg' });
      expect(link).toMatchObject({ task_id: task!.id, kind: 'link', url: 'https://example.com/hinges' });
      expect(file).toMatchObject({ task_id: task!.id, kind: 'file', name: 'Lease.pdf', type: 'application/pdf' });
      expect([...t.platform.files.kept.keys()].sort()).toEqual([photo!.id, file!.id].sort());
    });

    it(`a photo that can't be kept stays in Capture with the task, which Save then saves once (${layout})`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const t = await renderScreen('capture', {
        layout,
        sync: server().sync,
        presentation: 'overlay',
        seed: (w) => setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z'),
      });
      const capture = await screen.findByRole('dialog', { name: 'Capture' });
      await userEvent.type(within(capture).getByRole('combobox', { name: /^Capture to/ }), 'Fix the gate');
      await userEvent.click(within(capture).getByRole('button', { name: 'Add details' }));
      const section = within(capture).getByRole('region', { name: 'Attachments' });
      await within(section).findByRole('button', { name: 'Add photo' });
      fireEvent.change(within(section).getByLabelText('Add photo', { selector: 'input' }), { target: { files: [photoFile('Hinge.png')] } });
      await within(section).findByText('Uploads when you save');
      const { put } = t.platform.files;
      t.platform.files.put = () => Promise.reject(new Error('The file store closed'));
      const save = within(capture).getByRole('button', { name: 'Save to Inbox' });
      await userEvent.click(save);
      expect(await screen.findByText("Couldn't save Hinge.jpg. Try again.")).toBeVisible();
      expect(await listRecords(t.db, 'task')).toEqual([]);
      expect(await listRecords(t.db, 'attachment')).toEqual([]);
      expect(within(section).getByRole('button', { name: 'Remove Hinge.jpg' })).toBeVisible();

      // Pressed twice while the photo is still being kept, it saves one task.
      let keep = () => {};
      const asked = vi.fn();
      t.platform.files.put = (id, file) => (asked(), new Promise((resolve) => (keep = () => void put(id, file).then(resolve))));
      await userEvent.click(save);
      await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
      fireEvent.click(save);
      await act(async () => keep());
      await waitFor(async () => expect(await listRecords(t.db, 'task')).toHaveLength(1));
      const [photo, ...others] = await listRecords(t.db, 'attachment');
      expect(others).toEqual([]);
      expect([...t.platform.files.kept.keys()]).toEqual([photo!.id]);
      expect(asked).toHaveBeenCalledTimes(1);
    });

    it(`Capture stays open while its file is being kept, and after that fails, for all but Cancel (${layout})`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const close = vi.fn();
      const t = await renderScreen('capture', {
        layout,
        close,
        sync: server().sync,
        presentation: 'overlay',
        seed: (w) => setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z'),
      });
      const capture = await screen.findByRole('dialog', { name: 'Capture' });
      await userEvent.type(within(capture).getByRole('combobox', { name: /^Capture to/ }), 'Fix the gate');
      await userEvent.click(within(capture).getByRole('button', { name: 'Add details' }));
      const section = within(capture).getByRole('region', { name: 'Attachments' });
      await within(section).findByRole('button', { name: 'Add photo' });
      fireEvent.change(within(section).getByLabelText('Add photo', { selector: 'input' }), { target: { files: [photoFile('Hinge.png')] } });
      await within(section).findByText('Uploads when you save');
      const { put } = t.platform.files;
      let settle: { keep(): void; fail(): void };
      const asked = vi.fn();
      t.platform.files.put = (id, file) =>
        (asked(), new Promise((resolve, reject) => (settle = { keep: () => void put(id, file).then(resolve), fail: () => reject(new DOMException('Full', 'QuotaExceededError')) })));
      const save = () => userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
      await save();
      await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
      await userEvent.keyboard('{Escape}');
      if (layout === 'phone') await userEvent.click(within(capture).getByRole('button', { name: 'Close' }));
      expect(close).not.toHaveBeenCalled();
      await act(async () => settle.fail());
      expect(await screen.findByText("Couldn't save Hinge.jpg: this device is out of space. Try again.")).toBeVisible();
      expect(within(section).getByRole('button', { name: 'Remove Hinge.jpg' })).toBeVisible();
      expect(within(capture).getByRole('combobox', { name: /^Capture to/ })).toHaveValue('Fix the gate');
      await save();
      await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
      await act(async () => settle.keep());
      await waitFor(async () => expect(await listRecords(t.db, 'attachment')).toHaveLength(1));
      // Kept, it closes as it always did.
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(close).toHaveBeenCalled());
    });

    it(`a file picked in Capture is there when it opens again after closing, as what was typed is, until Cancel or a save (${layout})`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const show = async () => {
        cleanup();
        const close = vi.fn();
        const t = await renderScreen('capture', { layout, close, sync: server().sync, presentation: 'overlay', seed: (w) => setMeta(w.sql, META.lastSyncAt, '2026-11-02T19:00:00Z') });
        return { t, close, capture: await screen.findByRole('dialog', { name: 'Capture' }) };
      };
      const details = (capture: HTMLElement) => userEvent.click(within(capture).getByRole('button', { name: 'Add details' }));
      const held = (capture: HTMLElement) => within(capture).queryByRole('button', { name: 'Remove Hinge.jpg' });
      const first = await show();
      await userEvent.type(within(first.capture).getByRole('combobox', { name: /^Capture to/ }), 'Fix the gate');
      await details(first.capture);
      const section = within(first.capture).getByRole('region', { name: 'Attachments' });
      await within(section).findByRole('button', { name: 'Add photo' });
      fireEvent.change(within(section).getByLabelText('Add photo', { selector: 'input' }), { target: { files: [photoFile('Hinge.png')] } });
      await within(section).findByText('Uploads when you save');
      first.t.platform.files.put = () => Promise.reject(new Error('The store closed'));
      await userEvent.click(within(first.capture).getByRole('button', { name: 'Save to Inbox' }));
      expect(await screen.findByText("Couldn't save Hinge.jpg. Try again.")).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(first.close).toHaveBeenCalled());

      const second = await show();
      expect(within(second.capture).getByRole('combobox', { name: /^Capture to/ })).toHaveValue('Fix the gate');
      // Folded away or not, it's there, and its save has it.
      if (!held(second.capture)) await details(second.capture);
      expect(held(second.capture)).toBeVisible();
      await userEvent.click(within(second.capture).getByRole('button', { name: 'Cancel' }));
      const third = await show();
      await details(third.capture);
      expect(held(third.capture)).toBeNull();
    });
  }
});
