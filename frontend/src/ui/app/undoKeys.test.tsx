import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyPlanChange } from '../../core/plan';
import { getRecord } from '../../core/records';
import { recorded } from '../../core/undo';
import type { Platform } from '../../platform/types';
import { useToast } from '../components/Toast';
import { renderInApp } from './testing';
import { useUndoKeys } from './undoKeys';

afterEach(cleanup);

/** A screen with a change that has Undo, a field, and Cmd+Z listening unless off, as while Process is open. */
function Screen(props: { off?: boolean }) {
  useUndoKeys(!!props.off);
  const toast = useToast();
  return (
    <>
      <input aria-label="Title" />
      <label>
        <input type="checkbox" /> Done
      </label>
      <button onClick={() => toast.show('Moved', { undo: moved })}>move</button>
    </>
  );
}
const moved = vi.fn();

async function setup(options: { off?: boolean; onUndo?: Platform['onUndo']; setUndoItem?: Platform['setUndoItem'] } = {}) {
  const h = await renderInApp(<Screen off={!!options.off} />, {
    seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }, 't'),
    ...(options.onUndo ? { onUndo: options.onUndo } : {}),
    ...(options.setUndoItem ? { setUndoItem: options.setUndoItem } : {}),
  });
  const title = async () => ((await getRecord(h.db, 'task', 't')) as { title: string }).title;
  /** Renames it as a screen does, into the undo history, its toast already gone. */
  const rename = async () => {
    const rec = await h.write(async (w) => recorded(w.sql, await applyPlanChange(w, { writes: [{ type: 'task', id: 't', fields: { title: 'Paint the gate' } }] })));
    act(() => h.history.push({ name: 'Rename', words: 'Renamed to Paint the gate.', subject: { type: 'task', id: 't' }, ...rec }));
  };
  return { ...h, title, rename };
}

/** Lets any undo a press started take its step. */
const settled = () => act(async () => {});
const cmdZ = (target: Element = document.body, init: KeyboardEventInit = { metaKey: true }) => fireEvent.keyDown(target, { key: 'z', ...init });

describe('Cmd+Z', () => {
  it('undoes the newest change after its toast has gone, and says what it undid', async () => {
    const h = await setup();
    await h.rename();
    expect(cmdZ()).toBe(false);
    await waitFor(async () => expect(await h.title()).toBe('Paint the fence'));
    expect(await screen.findByText('Undid: Renamed to Paint the gate.')).toBeInTheDocument();
    cmdZ();
    expect(await screen.findByText('Nothing to undo.')).toBeInTheDocument();
  });

  it('is Ctrl+Z too, off the Mac, and Z with Alt is not', async () => {
    const h = await setup();
    await h.rename();
    expect(cmdZ(document.body, { ctrlKey: true, altKey: true })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: 'z' })).toBe(true);
    await settled();
    expect(h.history.next().undo).toBe('Rename');
    expect(cmdZ(document.body, { ctrlKey: true })).toBe(false);
    await waitFor(async () => expect(await h.title()).toBe('Paint the fence'));
  });

  it('Shift+Cmd+Z redoes what it undid, and says what it redid', async () => {
    const h = await setup();
    await h.rename();
    cmdZ();
    await waitFor(async () => expect(await h.title()).toBe('Paint the fence'));
    expect(cmdZ(document.body, { metaKey: true, shiftKey: true })).toBe(false);
    await waitFor(async () => expect(await h.title()).toBe('Paint the gate'));
    expect(await screen.findByText('Redid: Renamed to Paint the gate.')).toBeInTheDocument();
    cmdZ(document.body, { ctrlKey: true, shiftKey: true });
    expect(await screen.findByText('Nothing to redo.')).toBeInTheDocument();
    // A text field keeps it for its own redo.
    const field = screen.getByLabelText('Title');
    field.focus();
    expect(cmdZ(field, { metaKey: true, shiftKey: true })).toBe(true);
  });

  it("leaves a text field its own undo, but not a checkbox", async () => {
    const h = await setup();
    await h.rename();
    const field = screen.getByLabelText('Title');
    field.focus();
    // Not taken, so the browser undoes the typing.
    expect(cmdZ(field)).toBe(true);
    await settled();
    expect(h.history.next().undo).toBe('Rename');
    const box = screen.getByRole('checkbox');
    box.focus();
    expect(cmdZ(box)).toBe(false);
    await waitFor(async () => expect(await h.title()).toBe('Paint the fence'));
  });

  it("is the toast's Undo while a toast with Undo shows", async () => {
    moved.mockClear();
    const h = await setup();
    await h.rename();
    fireEvent.click(screen.getByText('move'));
    cmdZ();
    expect(moved).toHaveBeenCalledOnce();
    expect(screen.queryByText('Moved')).toBeNull();
    // The rename is still there for the next press.
    await settled();
    expect(h.history.next().undo).toBe('Rename');
  });

  it('does nothing with a menu open, or while Process keeps its own steps', async () => {
    const h = await setup();
    await h.rename();
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);
    expect(cmdZ()).toBe(true);
    await settled();
    expect(h.history.next().undo).toBe('Rename');
    menu.remove();
    cleanup();

    const off = await setup({ off: true });
    await off.rename();
    expect(cmdZ()).toBe(true);
    await settled();
    expect(off.history.next().undo).toBe('Rename');
  });

  it("takes the Mac app's Edit › Undo, except in a text field", async () => {
    let menuUndo: (() => boolean) | undefined;
    const stop = vi.fn();
    const h = await setup({
      onUndo: (listener) => {
        menuUndo = listener;
        return stop;
      },
    });
    await h.rename();
    screen.getByLabelText('Title').focus();
    expect(menuUndo!()).toBe(false);
    act(() => screen.getByLabelText('Title').blur());
    expect(menuUndo!()).toBe(true);
    await waitFor(async () => expect(await h.title()).toBe('Paint the fence'));
    h.unmount();
    expect(stop).toHaveBeenCalled();
  });

  it("names the change the Mac app's Edit › Undo would undo, greys it out with none, and leaves a text field's plain", async () => {
    const item = vi.fn<NonNullable<Platform['setUndoItem']>>();
    const h = await setup({ setUndoItem: item });
    const shows = () => item.mock.lastCall?.[0];
    expect(shows()).toEqual({ label: 'Undo', enabled: false });
    await h.rename();
    expect(shows()).toEqual({ label: 'Undo Rename', enabled: true });
    act(() => h.history.push({ name: 'Remove from this week', words: 'Removed it.', subject: { type: 'task', id: 't' }, reverse: { writes: [{ type: 'task', id: 't', fields: {} }] }, wrote: [] }));
    expect(shows()).toEqual({ label: 'Undo Remove from This Week', enabled: true });

    act(() => screen.getByLabelText('Title').focus());
    expect(shows()).toEqual({ label: 'Undo', enabled: true });
    act(() => screen.getByLabelText('Title').blur());
    expect(shows()).toEqual({ label: 'Undo Remove from This Week', enabled: true });

    // A toast whose Undo isn't in the history: that's what Cmd+Z undoes, so it's named only as Undo.
    fireEvent.click(screen.getByText('move'));
    expect(shows()).toEqual({ label: 'Undo', enabled: true });
    cmdZ();
    await settled();
    expect(shows()).toEqual({ label: 'Undo Remove from This Week', enabled: true });

    cmdZ();
    await waitFor(() => expect(shows()).toEqual({ label: 'Undo Rename', enabled: true }));
    cmdZ();
    await waitFor(() => expect(shows()).toEqual({ label: 'Undo', enabled: false }));
    // Gone, or while Process keeps its own steps, Edit › Undo is a text field's again.
    h.unmount();
    expect(shows()).toEqual({ label: 'Undo', enabled: true });
  });
});
