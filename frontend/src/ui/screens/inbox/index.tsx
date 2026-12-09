// The Inbox: everything captured, in added order, waiting for a home. Its main action is Process, which opens the
// cards over the page; a single row opens them on that item.

import { useRef } from 'react';
import { inboxTasks } from '../../../core/queries';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import { InboxClear } from '../../components/inbox/InboxClear';
import { InboxList } from '../../components/inbox/InboxList';
import { useHeadingAfterProcess } from '../../components/inbox/useHeadingAfterProcess';
import './inbox.css';
import { Button } from '../../components/ds/Button';

export default function Screen(props: ScreenProps) {
  const nav = useNav();
  const rows = useQuery((sql) => inboxTasks(sql), []).data;
  const heading = useRef<HTMLHeadingElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  useHeadingAfterProcess(heading, rows?.length === 0, start);
  if (!rows) return null;
  const phone = props.layout === 'phone';
  const process = (item?: string) => nav.openOverlay('process', item ? { item } : {});
  const startLabel = `Process ${rows.length} ${rows.length === 1 ? 'item' : 'items'}`;

  if (phone) {
    return (
      <div className={rows.length ? 'stack inboxdocked' : 'stack inboxempty'}>
        <h1 ref={heading} tabIndex={-1}>
          Inbox
        </h1>
        {rows.length === 0 && <InboxClear />}
        <InboxList rows={rows} phone onOpen={process} />
        {rows.length > 0 && (
          <button ref={start} className="tray go" type="button" onClick={() => process()}>
            {startLabel}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={rows.length ? 'wrap stack8' : 'wrap stack8 inboxempty'}>
      <h1 ref={heading} tabIndex={-1}>
        Inbox
      </h1>
      <p className="quiet inboxintro">Things you've captured. Give each one a home, now or when you plan.</p>
      {rows.length === 0 ? (
        <InboxClear />
      ) : (
        <Button ref={start} variant="primary" className="pxstart" type="button" onClick={() => process()}>
          {startLabel}
        </Button>
      )}
      <InboxList rows={rows} phone={false} onOpen={process} />
    </div>
  );
}
