import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reminder } from '../core/types';
import type { ReminderResponse } from './types';
import { webNotifications } from './web-notifications';

const NOW = Date.parse('2026-11-02T19:00:00Z');
const MINUTE = 60_000;
const iso = (offset: number) => new Date(NOW + offset).toISOString();

/** The browser's Notification, recording what the page shows. */
class Stand {
  static permission: NotificationPermission = 'granted';
  static requestPermission = vi.fn(async (): Promise<NotificationPermission> => (Stand.permission = 'granted'));
  static made: Stand[] = [];
  onclick: (() => void) | null = null;
  closed = false;
  constructor(
    readonly title: string,
    readonly options: { body: string; tag: string },
  ) {
    Stand.made.push(this);
  }
  close() {
    this.closed = true;
  }
}

const headsUp = (id: string, at: number, until: number): Reminder => ({
  id,
  kind: 'before_start',
  block_id: `block-${id}`,
  at: iso(at),
  until: iso(until),
  title: 'Write chapter one',
  body: 'Starts at 2pm',
  actions: [],
});

describe('notifications in a browser tab', () => {
  let visible: () => void;
  let permissionChanged: () => void;
  const focus = vi.fn();
  const setup = () =>
    webNotifications({
      Notification: Stand,
      onVisible: (listener) => void (visible = listener),
      onPermissionChange: (listener) => void (permissionChanged = listener),
      focus,
    });

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    Stand.permission = 'granted';
    Stand.made = [];
    Stand.requestPermission.mockClear();
    focus.mockClear();
  });
  afterEach(() => void vi.useRealTimers());

  it('shows a heads-up at the next 30-second check, tagged with its reminder so a second copy replaces it', async () => {
    const n = setup();
    await n.replaceAll([headsUp('h', 5 * MINUTE, 10 * MINUTE)]);
    vi.advanceTimersByTime(5 * MINUTE - 1);
    expect(Stand.made).toEqual([]);
    vi.advanceTimersByTime(30_000);
    expect(Stand.made.map((s) => [s.title, s.options])).toEqual([['Write chapter one', { body: 'Starts at 2pm', tag: 'h' }]]);
    expect(await n.scheduled()).toEqual([]);
  });

  it('closes one showing once the start or end it came before comes', async () => {
    const n = setup();
    await n.replaceAll([headsUp('h', 30_000, 5 * MINUTE)]);
    vi.advanceTimersByTime(30_000);
    expect(Stand.made[0]!.closed).toBe(false);
    vi.advanceTimersByTime(5 * MINUTE);
    expect(Stand.made[0]!.closed).toBe(true);
  });

  it('coming back into view after the Mac slept, shows what just came due and drops one past its moment', async () => {
    const n = setup();
    await n.replaceAll([headsUp('past', MINUTE, 3 * MINUTE), headsUp('due', 4 * MINUTE, 9 * MINUTE)]);
    // Timers stop while the machine sleeps.
    vi.setSystemTime(NOW + 5 * MINUTE);
    visible();
    expect(Stand.made.map((s) => s.options.tag)).toEqual(['due']);
    expect(await n.scheduled()).toEqual([]);
  });

  it('shows nothing until this site may, and asks the browser only from Turn on', async () => {
    Stand.permission = 'default';
    const n = setup();
    expect(await n.requestPermission()).toBe(false);
    expect(Stand.requestPermission).not.toHaveBeenCalled();
    await n.replaceAll([headsUp('h', 30_000, 5 * MINUTE)]);
    vi.advanceTimersByTime(30_000);
    expect(Stand.made).toEqual([]);

    const changed = vi.fn();
    n.permission!.onChange(changed);
    expect(n.permission!.state()).toBe('default');
    await n.permission!.ask();
    expect(Stand.requestPermission).toHaveBeenCalledTimes(1);
    expect(n.permission!.state()).toBe('granted');
    expect(changed).toHaveBeenCalled();
    // As when it's changed in the browser's own site settings.
    changed.mockClear();
    permissionChanged();
    expect(changed).toHaveBeenCalled();
  });

  it('clicked, brings the tab forward, closes, and tells the page which it was', async () => {
    const n = setup();
    const responses: ReminderResponse[] = [];
    n.onResponse((r) => responses.push(r));
    await n.replaceAll([headsUp('h', 30_000, 5 * MINUTE)]);
    vi.advanceTimersByTime(30_000);
    Stand.made[0]!.onclick!();
    expect(focus).toHaveBeenCalled();
    expect(Stand.made[0]!.closed).toBe(true);
    expect(responses).toEqual([{ reminder_id: 'h', block_id: 'block-h', action_id: null }]);
  });

  it('cancel drops what is to come and closes one showing', async () => {
    const n = setup();
    await n.replaceAll([headsUp('a', 30_000, 5 * MINUTE), headsUp('b', 2 * MINUTE, 6 * MINUTE)]);
    vi.advanceTimersByTime(30_000);
    await n.cancel(['a', 'b']);
    expect(Stand.made[0]!.closed).toBe(true);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(Stand.made).toHaveLength(1);
  });

  it('clear, at an erase, drops everything to come and closes what is showing', async () => {
    const n = setup();
    await n.replaceAll([headsUp('a', 30_000, 5 * MINUTE), headsUp('b', 2 * MINUTE, 6 * MINUTE)]);
    vi.advanceTimersByTime(30_000);
    await n.clear();
    expect(Stand.made[0]!.closed).toBe(true);
    expect(await n.scheduled()).toEqual([]);
    vi.advanceTimersByTime(10 * MINUTE);
    expect(Stand.made).toHaveLength(1);
  });

  it('shows the start, check-in and end reminders too, with no buttons, and drops one more than 5 minutes late', async () => {
    const n = setup();
    const at = (id: string, kind: Reminder['kind'], offset: number, title: string): Reminder => ({
      id,
      kind,
      block_id: 'b',
      at: iso(offset),
      title,
      body: 'Write chapter one',
      actions: [{ id: 'x', title: 'A button' }],
    });
    await n.replaceAll([at('s', 'block_start', 30_000, 'Write chapter one'), at('c', 'check_in', 2 * MINUTE, 'Have you started?'), at('e', 'block_end', 4 * MINUTE, 'Block ended')]);
    vi.advanceTimersByTime(30_000);
    expect(Stand.made.map((s) => [s.title, s.options])).toEqual([['Write chapter one', { body: 'Write chapter one', tag: 's' }]]);
    // Asleep from then until well past the check-in, and just past the end.
    vi.setSystemTime(NOW + 8 * MINUTE);
    visible();
    expect(Stand.made.map((s) => s.options.tag)).toEqual(['s', 'e']);
  });
});
