// Fires reminders from main-process timers, since macOS has nothing like iOS's scheduled notifications for us.

import type { Reminder } from '../src/core/types';

/** setTimeout fires at once beyond this, and a reminder can be 28 days out. */
const MAX_DELAY_MS = 2 ** 31 - 1;
/** Older than this on waking and it's no longer useful: the app asks about missed blocks itself. */
const LATE_LIMIT_MS = 5 * 60_000;
/**
 * The page closes a notification once its block is answered, moved or deleted, and looks back this far, but a reload
 * forgets which it showed. One still showing this long after its time is closed here.
 */
const SHOWING_LIMIT_MS = 24 * 60 * 60_000;

export interface ShownReminder {
  close(): void;
}

export function createReminderTimers(show: (reminder: Reminder) => ShownReminder) {
  const pending = new Map<string, { reminder: Reminder; timer: ReturnType<typeof setTimeout> }>();
  // Also keeps each notification alive: a collected one stops reporting clicks.
  const showing = new Map<string, { at: number; until?: number; closer?: ReturnType<typeof setTimeout>; shown: ShownReminder }>();
  // A heads-up says what's about to happen, so from its start or end on it's stale, and the reminder then takes its place.
  const over = (reminder: Reminder) => !!reminder.until && Date.parse(reminder.until) <= Date.now();

  const close = (id: string) => {
    const entry = showing.get(id);
    clearTimeout(entry?.closer);
    entry?.shown.close();
    showing.delete(id);
  };
  const closeOver = () => {
    for (const [id, { until }] of showing) if (until !== undefined && until <= Date.now()) close(id);
  };

  const fire = (reminder: Reminder) => {
    pending.delete(reminder.id);
    // One shown again, such as a check-in after Ask again, replaces the earlier one, which nothing could close after.
    close(reminder.id);
    if (over(reminder)) return;
    try {
      const until = reminder.until ? Date.parse(reminder.until) : undefined;
      const closer = until === undefined ? undefined : setTimeout(() => close(reminder.id), until - Date.now());
      showing.set(reminder.id, { at: Date.parse(reminder.at), until, closer, shown: show(reminder) });
    } catch (err) {
      console.error('Showing a reminder failed', err);
    }
  };

  const arm = (reminder: Reminder) => {
    // A reminder replaces any earlier one for its id, even one that won't show, so no timer is left to fire it.
    clearTimeout(pending.get(reminder.id)?.timer);
    const delay = Date.parse(reminder.at) - Date.now();
    if (delay < -LATE_LIMIT_MS || !Number.isFinite(delay) || over(reminder)) return void pending.delete(reminder.id);
    const timer = setTimeout(() => (delay > MAX_DELAY_MS ? arm(reminder) : fire(reminder)), Math.min(Math.max(delay, 0), MAX_DELAY_MS));
    pending.set(reminder.id, { reminder, timer });
  };

  const clear = () => {
    for (const { timer } of pending.values()) clearTimeout(timer);
    const reminders = [...pending.values()].map((p) => p.reminder);
    pending.clear();
    return reminders;
  };

  return {
    replaceAll(reminders: readonly Reminder[]) {
      if (!Array.isArray(reminders)) return;
      clear();
      for (const r of reminders as unknown[]) if (typeof r === 'object' && r !== null && typeof (r as Reminder).id === 'string') arm(r as Reminder);
      for (const [id, { at }] of showing) if (at <= Date.now() - SHOWING_LIMIT_MS) close(id);
    },
    cancel(ids: readonly string[]) {
      for (const id of ids) {
        const entry = pending.get(id);
        if (entry) clearTimeout(entry.timer);
        pending.delete(id);
        close(id);
      }
    },
    /** Stops every pending reminder and closes every one showing, as when the account's copy is erased. */
    removeAll() {
      clear();
      for (const id of [...showing.keys()]) close(id);
    },
    scheduled: () => [...pending.values()].map((p) => p.reminder),
    /** Timers stop while the machine sleeps, so call this on waking. */
    rearm() {
      closeOver();
      clear().forEach(arm);
    },
  };
}
