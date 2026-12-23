import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanChange } from '../../core/plan';
import { getRecord } from '../../core/records';
import type { Writer } from '../../core/records';
import { renderInApp } from '../app/testing';
import type { Say } from './Toast';
import { useUndoable } from './useUndoable';

afterEach(cleanup);

const seed = (w: Writer) => w.create('task', { kind: 'one_off', title: 'Old' }, 't');
const rename = async (w: Writer): Promise<PlanChange> => ({ writes: [{ type: 'task', id: 't', fields: await w.set('task', 't', { title: 'New' }) }] });
const failing = async (): Promise<PlanChange> => {
  throw new Error('no disk');
};

function Rename(props: {
  change?: (w: Writer) => Promise<PlanChange>;
  message?: string | ((reverse: PlanChange) => string);
  focusUndo?: boolean;
  say?: Say;
  onDone(reverse: PlanChange | undefined): void;
}) {
  const { withUndo, pending } = useUndoable(props.say);
  const step = { name: 'Rename', subject: { type: 'task' as const, id: 't' } };
  return (
    <button type="button" disabled={pending} onClick={async () => props.onDone(await withUndo(props.change ?? rename, props.message ?? 'Renamed it.', step, { focusUndo: props.focusUndo }))}>
      Rename
    </button>
  );
}

describe('useUndoable', () => {
  it('saves the change, says it with Undo from the undo history, and resolves to its reverse', async () => {
    const onDone = vi.fn();
    const t = await renderInApp(<Rename onDone={onDone} />, { seed });
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('Renamed it.')).toBeVisible();
    expect(onDone).toHaveBeenCalledWith({ writes: [{ type: 'task', id: 't', fields: { title: 'Old' } }] });
    expect(t.history.next().undo).toBe('Rename');
    expect((await t.write((w) => getRecord(w.sql, 'task', 't')))?.title).toBe('New');
    // Undo is not given focus unless asked.
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await t.write((w) => getRecord(w.sql, 'task', 't')))?.title).toBe('Old'));
    expect(t.history.next().redo).toBe('Rename');
  });

  it('makes its message from the reverse, and moves focus to Undo when asked', async () => {
    await renderInApp(<Rename message={(r) => `Renamed it. It was ${String(r.writes[0]!.fields.title)}.`} focusUndo onDone={() => undefined} />, { seed });
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('Renamed it. It was Old.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
  });

  it("sends its message to say instead of the app's toast", async () => {
    const say = vi.fn();
    await renderInApp(<Rename say={say} onDone={() => undefined} />, { seed });
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(say).toHaveBeenCalledTimes(1));
    expect(say).toHaveBeenCalledWith('Renamed it.', {
      focusUndo: undefined,
      step: { name: 'Rename', subject: { type: 'task', id: 't' }, reverse: { writes: [{ type: 'task', id: 't', fields: { title: 'Old' } }] }, wrote: expect.any(Array) },
    });
    expect(screen.queryByText('Renamed it.')).toBeNull();
  });

  it('says nothing of a change that failed, and resolves to undefined', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onDone = vi.fn();
    const t = await renderInApp(<Rename change={failing} onDone={onDone} />, { seed });
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(undefined));
    expect(await screen.findByText("Couldn't save that. Try again.")).toBeVisible();
    expect(screen.queryByText('Renamed it.')).toBeNull();
    expect(t.history.next().undo).toBeNull();
    vi.restoreAllMocks();
  });
});
