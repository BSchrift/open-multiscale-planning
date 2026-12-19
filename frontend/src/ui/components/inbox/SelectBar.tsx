// Select mode's actions, in the bar pinned to the list's foot: the count, then an ActionBar of Delete…, which asks first
// as every Delete… does, and Add to…, whose place picker has One offs at its top. Each action is one transaction with
// one Undo in the toast. At the large text sizes the list draws Delete… after the rows instead (part), so it's never
// pinned.

import { useRef, useState } from 'react';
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
  // The question takes the buttons' place with focus on its Cancel, and Cancel puts focus back on Delete….
  const ask = (on: boolean) => {
    setAsking(on);
    if (!on) land(() => bar.current?.querySelector<HTMLElement>('[data-delete]'));
  };

  if (asking) {
    return (
      <div ref={bar} className="inboxacts">
        <ConfirmQuestion question={`Delete ${items(n)}?`} line={n === 1 ? 'It goes from the Inbox.' : 'They go from the Inbox.'} yes="Yes, delete" destructive onYes={remove} onCancel={() => ask(false)} />
      </div>
    );
  }
  const del = (
    <Button variant="destructive" size={phone ? 'default' : 'compact'} type="button" data-delete disabled={n === 0} onClick={() => ask(true)}>
      Delete…
    </Button>
  );
  if (part === 'delete') return <div ref={bar}>{del}</div>;
  return (
    <div ref={bar} className="inboxacts">
      <span className="inboxcount" role="status">
        {n} selected
      </span>
      <ActionBar secondary={part === 'add' ? undefined : del} primary={<AddTo disabled={n === 0 || pending} phone={phone} onAdd={add} />} />
    </div>
  );
}
