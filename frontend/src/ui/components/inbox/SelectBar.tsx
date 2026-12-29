// Select mode's actions, under the count: add every ticked Inbox item to a project, make them one offs, or delete
// them, as Process does to one. Each action is one transaction with one Undo in the toast.

import { useRef, useState } from 'react';
import { sendInboxItems } from '../../../core/inbox';
import type { PlanChange } from '../../../core/plan';
import { inboxCount } from '../../../core/queries';
import type { InboxRow } from '../../../core/queries';
import { reached } from '../../../core/reached';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { deleteTasks } from '../../../core/tasks';
import { useApp, useQuery } from '../../app/store';
import { useFocusLanding } from '../useFocusLanding';
import { titleWhen, useProjectWhens } from '../useProjectWhens';
import { useUndoable } from '../useUndoable';

const items = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

export function SelectBar(props: { selected: readonly InboxRow[]; total: number; phone: boolean; onDone(gone: readonly string[]): void }) {
  const { selected, phone } = props;
  const { clock } = useApp();
  const land = useFocusLanding();
  // Each action comes back with what it wrote, for the undo history.
  const { pending, withUndo } = useUndoable();
  // The projects Process can add to: every one still going, paused included.
  const projects = useQuery((sql) => listRecords(sql, 'project'), []).data?.filter((p) => p.state === 'active' || p.state === 'paused') ?? [];
  const whens = useProjectWhens();
  const [to, setTo] = useState('');
  const [asking, setAsking] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  const n = selected.length;
  const project = projects.find((p) => p.id === to);
  const size = phone ? 'btn' : 'btn sm';

  const apply = async (fn: (w: Writer, ids: readonly string[]) => Promise<PlanChange>, message: string, name: string) => {
    if (pending || n === 0) return;
    const ids = selected.map((i) => i.id);
    // Named by the first item, as a refusal names one.
    const subject = { type: 'task' as const, id: ids[0]! };
    // With nothing left in the list, Undo is the one place left for focus.
    let left = 0;
    const act = async (w: Writer) => {
      const undo = await fn(w, ids);
      left = await inboxCount(w.sql);
      return undo;
    };
    const done = await withUndo(act, message, { name, subject }, { focusUndo: ids.length === props.total });
    if (!done) return;
    if (left === 0) reached('app.inbox.emptied');
    props.onDone(ids);
  };
  const add = () => project && void apply((w, ids) => sendInboxItems(w, ids, project.id), `Added ${items(n)} to ${project.title}.`, 'Add');
  const oneOffs = () => void apply((w, ids) => sendInboxItems(w, ids, null), `Made ${n} ${n === 1 ? 'one off' : 'one offs'}.`, 'Make one offs');
  const remove = () => void apply((w, ids) => deleteTasks(w, ids, clock), `Deleted ${items(n)}.`, 'Delete');
  // The question takes the button's place, so focus moves to its safe answer, and back again.
  const ask = (on: boolean) => {
    setAsking(on);
    land(() => bar.current?.querySelector<HTMLElement>(on ? '[data-keep]' : '[data-delete]'));
  };

  if (asking) {
    return (
      <div ref={bar} className="inboxacts" role="alert">
        <span className="strong small">{`Delete ${items(n)}?`}</span>
        <button className={`${size} pri`} type="button" disabled={n === 0 || pending} onClick={remove}>
          Yes, delete
        </button>
        <button className={size} type="button" data-keep onClick={() => ask(false)}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div ref={bar} className="inboxacts">
      {projects.length > 0 && (
        <span className="inboxsend">
          <select className="field" aria-label="Project to add to" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose a project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {titleWhen(p, whens)}
              </option>
            ))}
          </select>
          <button className={size} type="button" disabled={!project || n === 0 || pending} onClick={add}>
            Add
          </button>
        </span>
      )}
      <button className={size} type="button" disabled={n === 0 || pending} onClick={oneOffs}>
        Make one offs
      </button>
      <button className={size} type="button" data-delete disabled={n === 0} onClick={() => ask(true)}>
        Delete…
      </button>
    </div>
  );
}
