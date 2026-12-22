// What an empty Inbox shows: the quiet clear check and "Inbox clear", and nothing else. Centred in the visible page on
// the Inbox screen, where the Inbox clear card lands on its check as Process ends; inline in a flow's Inbox step, which
// reads down from the left.

import { DoneCheck } from '../ds/DoneCheck';
import './inbox.css';

/** The centred check, for the Inbox clear card to land on (toast.check). */
export const INBOX_CHECK = '.inboxclear.centred .doneck';

export function InboxClear(props: { inline?: boolean }) {
  return (
    <div className={props.inline ? 'inboxclear inline' : 'inboxclear centred'}>
      <DoneCheck quiet />
      <h2>Inbox clear</h2>
    </div>
  );
}
