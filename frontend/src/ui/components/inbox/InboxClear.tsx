// What an empty Inbox says: a small quiet clear check and "Inbox clear", where the list would start, on the Inbox screen
// and in a flow's Inbox step.

import { DoneCheck } from '../ds/DoneCheck';
import './inbox.css';

export function InboxClear() {
  return (
    <div className="inboxclear">
      <DoneCheck quiet data-tour="inbox-list" />
      <p data-tour="inbox-list">Inbox clear</p>
    </div>
  );
}
