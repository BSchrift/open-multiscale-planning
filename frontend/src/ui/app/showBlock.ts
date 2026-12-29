// A widget's link to a block on Today, or a tap on a block's notification, asks Today to bring it into view. Its own module, so Today's code doesn't carry the widgets', which only the iPhone loads (widgets.ts).

import { useSyncExternalStore } from 'react';

/** ask: with the block's question open, which on the phone's day is on the block itself, raised. */
type ShowRequest = { id: string; ask: boolean };
let blockRequest: ShowRequest | null = null;
const blockListeners = new Set<() => void>();

export function requestShowBlock(blockId: string | null, ask = false): void {
  blockRequest = blockId ? { id: blockId, ask } : null;
  for (const notify of blockListeners) notify();
}

/** The block a widget or a notification asked Today to show, if any. Clear it with requestShowBlock(null) once shown. */
export function useShowBlockRequest(): ShowRequest | null {
  return useSyncExternalStore(
    (notify) => {
      blockListeners.add(notify);
      return () => void blockListeners.delete(notify);
    },
    () => blockRequest,
  );
}
