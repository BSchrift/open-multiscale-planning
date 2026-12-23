// Notifications from the open tab, through the browser's Notification API, since a page can't schedule one for later.
// The tab checks every 30 seconds, and as it comes back into view, rather than trusting one long timer, which stops
// while a Mac sleeps. A closed tab, or one the browser has unloaded to save memory, sends nothing. Only one tab runs the
// app (web.ts holds the database for it), so one fires; each notification is tagged with its reminder, so a copy from a
// reloaded page replaces the first rather than stacking under it.

import type { Reminder } from '../core/types';
import type { NotificationAccess, Notifications, ReminderResponse } from './types';

const CHECK_MS = 30_000;
/** Older than this and it's no longer useful, as on the Mac (electron/reminder-timers.ts). */
const LATE_LIMIT_MS = 5 * 60_000;

/** The parts of the browser's Notification used here. */
export interface NotificationApi {
  readonly permission: NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  new (title: string, options: { body: string; tag: string }): { onclick: ((event: Event) => void) | null; close(): void };
}

export function webNotifications(env: {
  Notification: NotificationApi;
  /** Calls listener as the tab comes back into view. */
  onVisible(listener: () => void): void;
  /** Calls listener when the browser's own site settings may have changed this site's permission. */
  onPermissionChange(listener: () => void): void;
  /** Brings the tab forward. */
  focus(): void;
}): Notifications {
  const responses = new Set<(response: ReminderResponse) => void>();
  const permissionListeners = new Set<() => void>();
  const permissionChanged = () => permissionListeners.forEach((listener) => listener());
  let pending: Reminder[] = [];
  const showing = new Map<string, { until?: number; shown: InstanceType<NotificationApi> }>();

  const close = (id: string) => {
    showing.get(id)?.shown.close();
    showing.delete(id);
  };

  const show = (reminder: Reminder, until: number | undefined) => {
    close(reminder.id);
    try {
      const shown = new env.Notification(reminder.title, { body: reminder.body ?? '', tag: reminder.id });
      shown.onclick = () => {
        env.focus();
        close(reminder.id);
        const response: ReminderResponse = { reminder_id: reminder.id, block_id: reminder.block_id, action_id: null };
        responses.forEach((listener) => listener(response));
      };
      showing.set(reminder.id, { until, shown });
    } catch (err) {
      console.error('Showing a reminder failed', err);
    }
  };

  const check = () => {
    const now = Date.now();
    // A heads-up goes once the start or end it came before has come, as on the Mac.
    for (const [id, { until }] of showing) if (until !== undefined && until <= now) close(id);
    const due = pending.filter((r) => Date.parse(r.at) <= now);
    if (due.length === 0) return;
    pending = pending.filter((r) => Date.parse(r.at) > now);
    if (env.Notification.permission !== 'granted') return;
    for (const reminder of due) {
      const until = reminder.until ? Date.parse(reminder.until) : undefined;
      if (now - Date.parse(reminder.at) > LATE_LIMIT_MS || (until !== undefined && until <= now)) continue;
      show(reminder, until);
    }
  };
  setInterval(check, CHECK_MS);
  env.onVisible(check);
  env.onPermissionChange(permissionChanged);

  const permission: NotificationAccess = {
    state: () => env.Notification.permission,
    async ask() {
      await env.Notification.requestPermission();
      permissionChanged();
    },
    onChange(listener) {
      permissionListeners.add(listener);
      return () => void permissionListeners.delete(listener);
    },
  };

  return {
    // Never asks: a browser allows that only from a click, which Settings' Turn on makes.
    requestPermission: async () => env.Notification.permission === 'granted',
    async replaceAll(reminders) {
      // A page's notifications can't carry the reminders' buttons, so a click opens the app, which asks there.
      pending = [...reminders];
    },
    async cancel(ids) {
      pending = pending.filter((r) => !ids.includes(r.id));
      ids.forEach(close);
    },
    async clear() {
      pending = [];
      [...showing.keys()].forEach(close);
    },
    scheduled: async () => [...pending],
    onResponse(listener) {
      responses.add(listener);
      return () => void responses.delete(listener);
    },
    permission,
  };
}
