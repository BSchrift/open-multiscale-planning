// Select mode's actions, in the bar pinned to the list's foot: the count, then an ActionBar of Delete…, which asks first
// as every Delete… does, and Add to…, whose place list has One offs at its top. Each action is one transaction with one
// Undo in the toast.

import { useRef, useState } from 'react';
import { fileToBacklog } from '../../../core/backlog';
import { sendInboxItems } from '../../../core/inbox';
import type { PlanChange } from '../../../core/plan';
import type { InboxRow } from '../../../core/queries';
import type { Writer } from '../../../core/records';
import { deleteTasks } from '../../../core/tasks';
import { useApp } from '../../app/store';
import { useFocusLanding } from '../useFocusLanding';
import { useUndoable } from '../useUndoable';
import { ActionBar } from '../ds/Bars';
import { Button } from '../ds/Button';
import { ConfirmQuestion } from '../ds/Questions';
import { AddTo } from './AddTo';
import type { AddPlace } from './AddTo';

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

export function SelectBar(props: { selected: readonly InboxRow[]; total: number; onDone(gone: readonly string[]): void }) {
  const { selected } = props;
  const { clock } = useApp();
  const land = useFocusLanding();
  // Each action comes back with what it wrote, for the undo history.
  const { pending, withUndo } = useUndoable();
  const [asking, setAsking] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const n = selected.length;

  const apply = async (fn: (w: Writer, ids: readonly string[]) => Promise<PlanChange>, message: string, name: string) => {
    if (pending || n === 0) return;
    const ids = selected.map((i) => i.id);
    // Named by the first item, as a refusal names one.
    const subject = { type: 'task' as const, id: ids[0]! };
    // With nothing left in the list, Undo is the one place left for focus.
    const done = await withUndo((w) => fn(w, ids), message, { name, subject }, { focusUndo: ids.length === props.total });
    if (done) props.onDone(ids);
  };
  const add = (place: AddPlace) =>
    void apply((w, ids) => (place.goal ? fileToBacklog(w, place.goal, ids, clock) : sendInboxItems(w, ids, place.project ?? null)), `Added ${items(n)} to ${place.name}.`, 'Add');
  const remove = () => void apply((w, ids) => deleteTasks(w, ids, clock), `Deleted ${items(n)}.`, 'Delete');
  // The question takes the bar with focus on its Cancel, and Cancel puts focus back on Delete….
  const ask = (on: boolean) => {
    setAsking(on);
    if (!on) land(() => bar.current?.querySelector<HTMLElement>('[data-delete]'));
  };

  return (
    <div ref={bar} className="inboxacts">
      {asking ? (
        <ConfirmQuestion question={`Delete ${items(n)}?`} line={n === 1 ? 'It goes from the Inbox.' : 'They go from the Inbox.'} yes="Yes, delete" onYes={remove} onCancel={() => ask(false)} />
      ) : (
        <>
          <span className="inboxcount" role="status">
            {n} selected
          </span>
          <ActionBar
            secondary={
              <Button variant="destructive" type="button" data-delete disabled={n === 0} onClick={() => ask(true)}>
                Delete…
              </Button>
            }
            primary={<AddTo disabled={n === 0 || pending} onAdd={add} />}
          />
        </>
      )}
    </div>
  );
}
