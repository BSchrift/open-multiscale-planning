import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { useOverlay } from '../../app/nav';

/**
 * Once Process closes with the Inbox emptied, focus goes to the page's heading: the Process button it would go back to
 * has gone with the last item. The list may catch up a moment after Process has closed, taking that button with it, so
 * it waits for that. And when the list comes back with focus lost, as Undo on the last item's toast takes the toast and
 * its button away, focus goes to the Process button, `start`. Given onEmptied, that's called instead of focusing the heading,
 * as planning moves on to its next step.
 */
export function useHeadingAfterProcess(heading: RefObject<HTMLElement | null>, empty: boolean, start?: RefObject<HTMLElement | null>, onEmptied?: () => void) {
  const overlay = useOverlay();
  const emptied = useRef(onEmptied);
  emptied.current = onEmptied;
  const processing = useRef(false);
  const pending = useRef(false);
  const wasEmpty = useRef(empty);
  useEffect(() => {
    // Focus that went back to something still there stays.
    const lost = () => {
      const active = document.activeElement;
      return !active || active === document.body || !active.isConnected;
    };
    const refilled = wasEmpty.current && !empty;
    wasEmpty.current = empty;
    if (refilled && !overlay && lost()) start?.current?.focus();
    if (overlay?.area === 'process') {
      processing.current = true;
      return;
    }
    if (processing.current && !overlay) {
      processing.current = false;
      pending.current = true;
    }
    if (!pending.current || !empty) return;
    pending.current = false;
    if (emptied.current) emptied.current();
    else if (lost()) heading.current?.focus();
  }, [overlay, empty, heading, start]);
}
