// Select mode's actions: Add to…, whose place picker has One offs at its top, and Delete…, which asks first, since it
// deletes many at once; one item deletes at once, with Undo. Each action is one transaction with one Undo in the toast. At the large text sizes the list shows them
// apart (part): Add to… pinned over the rows, Delete… after them, as a form's Delete goes last.

import { useRef, useState } from 'react';
import { sendInboxItems } from '../../../core/inbox';
import type { PlanChange } from '../../../core/plan';
import type { InboxRow } from '../../../core/queries';
import type { Writer } from '../../../core/records';
import { deleteTasks } from '../../../core/tasks';
import { useApp } from '../../app/store';
import { useFocusLanding } from '../useFocusLanding';
import { useUndoable } from '../useUndoable';
import { Button } from '../ds/Button';
import { ConfirmQuestion } from '../ds/Parts';
import { AddTo } from './AddTo';

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

export function SelectBar(props: { selected: readonly InboxRow[]; total: number; phone: boolean; onDone(gone: readonly string[]): void; part?: 'add' | 'delete' }) {
  const { selected, phone, part } = props;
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
  const add = (place: { id: string | null; name: string }) => void apply((w, ids) => sendInboxItems(w, ids, place.id), `Added ${items(n)} to ${place.name}.`, 'Add');
  const remove = () => void apply((w, ids) => deleteTasks(w, ids, clock), `Deleted ${items(n)}.`, 'Delete');
  // The question takes the button's place with focus on its Cancel, and Cancel puts focus back on Delete….
  const ask = (on: boolean) => {
    setAsking(on);
    if (!on) land(() => bar.current?.querySelector<HTMLElement>('[data-delete]'));
  };

  if (asking) {
    return (
      <div ref={bar} className="inboxacts">
        <ConfirmQuestion
          question={`Delete ${items(n)}?`}
          line={n === 1 ? 'It goes from the Inbox.' : 'They go from the Inbox.'}
          yes="Yes, delete"
          verb="destructive"
          busy={pending}
          onYes={remove}
          onCancel={() => ask(false)}
        />
      </div>
    );
  }
  return (
    <div ref={bar} className="inboxacts">
      {part !== 'delete' && <AddTo disabled={n === 0 || pending} phone={phone} onAdd={add} />}
      {part !== 'add' && (
        <Button variant="destructive" size={phone ? 'default' : 'compact'} type="button" data-delete disabled={n === 0} onClick={() => ask(true)}>
          Delete…
        </Button>
      )}
    </div>
  );
}
