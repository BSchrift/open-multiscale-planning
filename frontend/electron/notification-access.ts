// Whether macOS lets this app notify. Electron can't ask macOS, so it's what the last notification came to: shown, or
// refused. macOS asks the person itself the first time an app shows one, so Turn on shows one.

import { readFileSync, writeFileSync } from 'node:fs';

type State = NotificationPermission;

export function notificationAccess(deps: {
  /** Where the last answer is kept. */
  file: string;
  /** Whether this Mac has run the app before: an app from before this kept no answer, and may well notify already. */
  ranBefore: boolean;
  /** Tells the page. */
  changed(state: State): void;
}) {
  let state: State = deps.ranBefore ? 'granted' : 'default';
  try {
    const kept = JSON.parse(readFileSync(deps.file, 'utf8')) as unknown;
    if (kept === 'granted' || kept === 'denied') state = kept;
  } catch {
    // None kept yet.
  }
  const set = (next: State) => {
    if (next === state) return;
    state = next;
    writeFileSync(deps.file, JSON.stringify(next));
    deps.changed(next);
  };
  return {
    state: () => state,
    /** Follows a notification about to show, whether a reminder or Turn on's own. */
    watch(notification: { on(event: 'show' | 'failed', listener: () => void): unknown }) {
      notification.on('show', () => set('granted'));
      notification.on('failed', () => set('denied'));
    },
  };
}

/** System Settings › Notifications. */
export const NOTIFICATION_SETTINGS = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension';
