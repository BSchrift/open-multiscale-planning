import { beforeEach, describe, expect, it, vi } from 'vitest';
import { perf } from '../core/perf';
import type { Reminder } from '../core/types';

// Stands in for the native side. Each test acts as iOS through `fire`.
const native = vi.hoisted(() => {
  const handlers = new Map<string, (data: never) => void>();
  return {
    handlers,
    fire: (event: string, data?: unknown) => handlers.get(event)?.(data as never),
    pending: [] as unknown[],
    // What was pending after each call to the notifications plugin, as if the app were suspended right there.
    timeline: [] as number[][],
    sql: [] as { method: string; sql: string; values?: unknown[]; transaction?: boolean }[],
    keychain: new Map<string, string>(),
    connectionExists: false,
    shareEnabled: false,
    shared: [] as { id: string; text: string }[],
    databases: [] as string[],
    appearances: [] as unknown[],
    sharedFiles: [] as unknown[],
    openedFiles: [] as unknown[],
    // undefined: an app built before widgets, with no plugin to answer.
    widgetsEnabled: undefined as boolean | undefined,
    widgetCalls: [] as unknown[][],
    widgetQueue: [] as { id: string; text: string }[],
    // false: an app built before the duration wheel, with no plugin to answer.
    durationWheel: true,
    durationCalls: [] as unknown[],
    closeDuration: () => undefined as void,
  };
});

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async (event: string, handler: (data: never) => void) => {
      native.handlers.set(event, handler);
      return { remove: vi.fn() };
    }),
    getInfo: vi.fn(async () => ({ id: 'app.example', name: 'Multiscale', version: '1.0', build: '1793979385' })),
  },
}));
vi.mock('@capacitor/browser', () => ({ Browser: { open: vi.fn(async () => undefined), close: vi.fn(async () => undefined) } }));
vi.mock('@capacitor/haptics', () => ({ Haptics: { impact: vi.fn(async () => undefined) }, ImpactStyle: { Light: 'LIGHT' } }));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    addListener: vi.fn(async (event: string, handler: (data: never) => void) => {
      native.handlers.set(event, handler);
      return { remove: vi.fn() };
    }),
    requestPermissions: vi.fn(async () => ({ display: 'granted' })),
    checkPermissions: vi.fn(async () => ({ display: 'granted' })),
    // As iOS keeps them: scheduling an id that's pending replaces it in place, and cancelling removes by id.
    registerActionTypes: vi.fn(async () => void native.timeline.push(pendingIds())),
    schedule: vi.fn(async ({ notifications }: { notifications: { id: number }[] }) => {
      for (const n of notifications) native.pending = [...(native.pending as { id: number }[]).filter((p) => p.id !== n.id), n];
      native.timeline.push(pendingIds());
      return { notifications: notifications.map(({ id }) => ({ id })) };
    }),
    cancel: vi.fn(async ({ notifications }: { notifications: { id: number }[] }) => {
      const gone = new Set(notifications.map(({ id }) => id));
      native.pending = (native.pending as { id: number }[]).filter((p) => !gone.has(p.id));
      native.timeline.push(pendingIds());
    }),
    removeDeliveredNotificationsById: vi.fn(async () => undefined),
    removeAllDeliveredNotifications: vi.fn(async () => undefined),
    getPending: vi.fn(async () => {
      native.timeline.push(pendingIds());
      return { notifications: native.pending };
    }),
  },
}));
function pendingIds(): number[] {
  return (native.pending as { id: number }[]).map((n) => n.id);
}
vi.mock('@aparajita/capacitor-secure-storage', () => ({
  KeychainAccess: { afterFirstUnlockThisDeviceOnly: 3 },
  SecureStorage: {
    setDefaultKeychainAccess: vi.fn(async () => undefined),
    getItem: vi.fn(async (key: string) => native.keychain.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => void native.keychain.set(key, value)),
    removeItem: vi.fn(async (key: string) => void native.keychain.delete(key)),
  },
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isPluginAvailable: (name: string) => name !== 'MultiscaleDurationPicker' || native.durationWheel },
  registerPlugin: (name: string) =>
    name === 'MultiscaleDurationPicker'
      ? {
          open: (options: unknown) =>
            new Promise<void>((resolve) => {
              native.durationCalls.push(options);
              native.closeDuration = resolve;
            }),
          addListener: async (event: string, handler: (data: never) => void) => {
            native.handlers.set(`duration:${event}`, handler);
            return { remove: vi.fn(async () => void native.handlers.delete(`duration:${event}`)) };
          },
        }
      : name === 'MultiscaleAppearance'
      ? { set: async (options: unknown) => void native.appearances.push(options) }
      : name === 'MultiscaleDiagnostics'
        ? { shareFile: async (options: unknown) => void native.sharedFiles.push(options) }
      : name === 'MultiscaleFiles'
        ? { open: async (options: unknown) => void native.openedFiles.push(options) }
      : name === 'MultiscaleWidgets'
        ? {
            status: async () => {
              if (native.widgetsEnabled === undefined) throw new Error('"MultiscaleWidgets" plugin is not implemented on ios');
              return { enabled: native.widgetsEnabled };
            },
            write: async (options: unknown) => void native.widgetCalls.push(['write', options]),
            clear: async () => void native.widgetCalls.push(['clear']),
            actions: async () => ({ items: [...native.widgetQueue] }),
            remove: async ({ ids }: { ids: string[] }) => void (native.widgetQueue = native.widgetQueue.filter((item) => !ids.includes(item.id))),
            refreshed: async (options: unknown) => void native.widgetCalls.push(['refreshed', options]),
            addListener: async (event: string, handler: (data: never) => void) => {
              native.handlers.set(`widgets:${event}`, handler);
              return { remove: vi.fn() };
            },
          }
        : {
          status: async () => ({ enabled: native.shareEnabled }),
          peek: async () => ({ items: [...native.shared] }),
          remove: async ({ ids }: { ids: string[] }) => void (native.shared = native.shared.filter((item) => !ids.includes(item.id))),
          },
}));
vi.mock('@capacitor-community/sqlite', () => {
  const connection = {
    open: vi.fn(async () => undefined),
    isDBOpen: vi.fn(async () => ({ result: false })),
    execute: vi.fn(async (sql: string, transaction: boolean) => {
      native.sql.push({ method: 'execute', sql, transaction });
      // As SQLite answers when no transaction is open.
      if (sql === 'ROLLBACK') throw new Error('cannot rollback - no transaction is active');
      return {};
    }),
    run: vi.fn(async (sql: string, values: unknown[], transaction: boolean) => {
      native.sql.push({ method: 'run', sql, values, transaction });
      return {};
    }),
    query: vi.fn(async (sql: string, values: unknown[]) => {
      native.sql.push({ method: 'query', sql, values });
      return /sqlite_master/.test(sql) ? { values: [] } : { values: [{ value: 'stored' }] };
    }),
  };
  return {
    CapacitorSQLite: {},
    SQLiteConnection: class {
      checkConnectionsConsistency = async () => ({ result: native.connectionExists });
      isConnection = async () => ({ result: native.connectionExists });
      retrieveConnection = vi.fn(async () => connection);
      createConnection = vi.fn(async (name: string) => {
        native.databases.push(name);
        return connection;
      });
      closeConnection = vi.fn(async () => undefined);
    },
  };
});

const { App } = await import('@capacitor/app');
const { Browser } = await import('@capacitor/browser');
const { Haptics } = await import('@capacitor/haptics');
const { LocalNotifications } = await import('@capacitor/local-notifications');
const { capacitorSqlDriver, createCapacitorPlatform } = await import('./capacitor');

const reminder = (overrides: Partial<Reminder> = {}): Reminder => ({
  id: 'b1:end',
  kind: 'block_end',
  block_id: 'b1',
  at: '2030-01-01T10:00:00Z',
  title: 'Write the report',
  body: 'How did it go?',
  actions: [
    { id: 'done', title: 'Done' },
    { id: 'partly', title: 'Partly', opens_app: true },
  ],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  native.handlers.clear();
  native.pending = [];
  native.timeline = [];
  native.sql = [];
  native.keychain.clear();
  native.connectionExists = false;
  native.shareEnabled = false;
  native.shared = [];
  native.databases = [];
  native.appearances = [];
  native.sharedFiles = [];
  native.widgetsEnabled = undefined;
  native.widgetCalls = [];
  native.widgetQueue = [];
});

describe('database driver', () => {
  it('opens the plugin unencrypted and leaves transactions to the Db layer', async () => {
    const driver = await capacitorSqlDriver('check');
    await driver.exec('BEGIN IMMEDIATE');
    await driver.run('INSERT INTO meta VALUES (?, ?)', ['a', null]);
    expect(await driver.all('SELECT value FROM meta', [])).toEqual([{ value: 'stored' }]);
    expect(native.sql).toEqual([
      { method: 'execute', sql: 'BEGIN IMMEDIATE', transaction: false },
      { method: 'run', sql: 'INSERT INTO meta VALUES (?, ?)', values: ['a', null], transaction: false },
      { method: 'query', sql: 'SELECT value FROM meta', values: [] },
    ]);
  });

  it('runs migrations when the platform opens', async () => {
    await createCapacitorPlatform();
    expect(native.sql.some((s) => /CREATE TABLE records/.test(s.sql))).toBe(true);
  });

  it('gives each environment its own database, so a staging and a prod build on one phone never share data', async () => {
    await createCapacitorPlatform('prod');
    await createCapacitorPlatform('staging');
    await createCapacitorPlatform('local');
    expect(native.databases).toEqual(['multiscale', 'multiscale-staging', 'multiscale-local']);
  });

  it('reuses the native connection after the web view reloads, ending any transaction the old page left open', async () => {
    native.connectionExists = true;
    const driver = await capacitorSqlDriver('check');
    expect(await driver.all('SELECT value FROM meta', [])).toEqual([{ value: 'stored' }]);
    expect(native.sql[0]).toEqual({ method: 'execute', sql: 'ROLLBACK', transaction: false });
  });
});

describe('notifications', () => {
  it('schedules each reminder with its time, its actions and a way back to the reminder', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);

    const types = vi.mocked(LocalNotifications.registerActionTypes).mock.calls[0]![0].types;
    expect(types).toHaveLength(1);
    expect(types[0]!.actions).toEqual([
      { id: 'done', title: 'Done', foreground: false },
      { id: 'partly', title: 'Partly', foreground: true },
    ]);
    const scheduled = vi.mocked(LocalNotifications.schedule).mock.calls[0]![0].notifications[0]!;
    expect(scheduled).toMatchObject({ title: 'Write the report', body: 'How did it go?', actionTypeId: types[0]!.id });
    expect(scheduled.schedule?.at).toEqual(new Date('2030-01-01T10:00:00Z'));
    expect(Number.isInteger(scheduled.id)).toBe(true);
    expect(Math.abs(scheduled.id)).toBeLessThan(2 ** 31);
    expect(scheduled.extra).toEqual({ reminder: reminder() });
  });

  it('gives a reminder the same native id every time, and different reminders different ones', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder(), reminder({ id: 'b1:start' })]);
    await notifications.replaceAll([reminder()]);
    const calls = vi.mocked(LocalNotifications.schedule).mock.calls;
    const [first, second] = calls[0]![0].notifications;
    expect(first!.id).not.toBe(second!.id);
    expect(calls[1]![0].notifications[0]!.id).toBe(first!.id);
  });

  it('shares one action type between reminders with the same buttons', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder(), reminder({ id: 'b2:end', block_id: 'b2' })]);
    expect(vi.mocked(LocalNotifications.registerActionTypes).mock.calls[0]![0].types).toHaveLength(1);
  });

  it('replaces what was pending', async () => {
    native.pending = [{ id: 7 }, { id: 8 }];
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);
    expect(LocalNotifications.cancel).toHaveBeenCalledWith({ notifications: [{ id: 7 }, { id: 8 }] });
  });

  it('never leaves a reminder that stays unscheduled while it replaces the list, and cancels only what it drops', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder(), reminder({ id: 'b2:end', block_id: 'b2' })]);
    const [staying, dropped] = pendingIds();
    native.timeline = [];
    await notifications.replaceAll([reminder({ at: '2030-01-01T11:00:00Z' }), reminder({ id: 'b3:end', block_id: 'b3' })]);
    // At every step, as if the app were suspended there, the reminder in both lists is still scheduled.
    expect(native.timeline.length).toBeGreaterThan(0);
    for (const step of native.timeline) expect(step).toContain(staying);
    expect(LocalNotifications.cancel).toHaveBeenLastCalledWith({ notifications: [{ id: dropped }] });
    expect(pendingIds()).toHaveLength(2);
    expect(pendingIds()).not.toContain(dropped);
    const moved = (native.pending as { id: number; schedule: { at: Date } }[]).find((n) => n.id === staying)!;
    expect(moved.schedule.at).toEqual(new Date('2030-01-01T11:00:00Z'));
  });

  it('leaves what was scheduled when scheduling the new list fails', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);
    const [staying] = pendingIds();
    vi.mocked(LocalNotifications.schedule).mockRejectedValueOnce(new Error('Notification is missing a title.'));
    await expect(notifications.replaceAll([reminder({ at: '2030-01-01T11:00:00Z' }), reminder({ id: 'b3:end', block_id: 'b3' })])).rejects.toThrow();
    expect(pendingIds()).toEqual([staying]);
  });

  it('changes nothing scheduling the same list again', async () => {
    const { notifications } = await createCapacitorPlatform();
    const list = [reminder(), reminder({ id: 'b2:end', block_id: 'b2' })];
    await notifications.replaceAll(list);
    const before = [...native.pending];
    await notifications.replaceAll(list);
    expect(LocalNotifications.cancel).not.toHaveBeenCalled();
    expect(native.pending).toEqual(before);
  });

  it('keeps the buttons of a pending reminder until the new list replaces it', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);
    const old = vi.mocked(LocalNotifications.registerActionTypes).mock.calls[0]![0].types[0]!.id;
    await notifications.replaceAll([reminder({ actions: [{ id: 'not_done', title: 'Not done' }] })]);
    const types = vi.mocked(LocalNotifications.registerActionTypes).mock.calls[1]![0].types.map((t) => t.id);
    expect(types).toHaveLength(2);
    expect(types).toContain(old);
  });

  it('moves a pending reminder whose buttons changed, as an update that adds one does, to the new buttons in place', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);
    const [id] = pendingIds();
    await notifications.replaceAll([reminder({ actions: [...reminder().actions, { id: 'task_finished', title: 'Mark done' }] })]);
    const added = vi.mocked(LocalNotifications.registerActionTypes).mock.calls[1]![0].types.find((t) => t.actions?.some((a) => a.id === 'task_finished'))!;
    expect(native.pending).toEqual([expect.objectContaining({ id, actionTypeId: added.id })]);
  });

  it('skips a reminder already due, because iOS rejects the whole batch for one past date', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder({ at: '2001-01-01T00:00:00Z' }), reminder({ id: 'b1:start' })]);
    expect(vi.mocked(LocalNotifications.schedule).mock.calls[0]![0].notifications).toHaveLength(1);
  });

  it('schedules only the soonest 64 coming reminders, since iOS keeps no more', async () => {
    const { notifications } = await createCapacitorPlatform();
    const list = Array.from({ length: 70 }, (_, i) => reminder({ id: `b${i}:end`, block_id: `b${i}`, at: new Date(Date.parse('2030-01-01T10:00:00Z') + i * 60_000).toISOString() }));
    await notifications.replaceAll([reminder({ id: 'past:end', at: '2001-01-01T00:00:00Z' }), ...list]);
    const scheduled = vi.mocked(LocalNotifications.schedule).mock.calls[0]![0].notifications;
    expect(scheduled.map((n) => (n.extra as { reminder: Reminder }).reminder.id)).toEqual(list.slice(0, 64).map((r) => r.id));
  });

  it('past 64, heads-ups are the first to go, latest first', async () => {
    const { notifications } = await createCapacitorPlatform();
    const minute = (i: number) => new Date(Date.parse('2030-01-01T10:00:00Z') + i * 60_000).toISOString();
    const list = Array.from({ length: 66 }, (_, i) =>
      i % 2 ? reminder({ id: `h${i}`, kind: 'before_start', at: minute(i), until: minute(i + 5), actions: [] }) : reminder({ id: `r${i}`, at: minute(i) }),
    );
    await notifications.replaceAll(list);
    const scheduled = vi.mocked(LocalNotifications.schedule).mock.calls[0]![0].notifications;
    const ids = scheduled.map((n) => (n.extra as { reminder: Reminder }).reminder.id);
    expect(ids).toHaveLength(64);
    expect(ids).not.toContain('h63');
    expect(ids).not.toContain('h65');
    expect(ids).toContain('r64');
  });

  it('does not call schedule with an empty list', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([]);
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
  });

  it('schedules nothing until permission is granted, so it never prompts on its own', async () => {
    vi.mocked(LocalNotifications.checkPermissions).mockResolvedValueOnce({ display: 'prompt' });
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);
    expect(LocalNotifications.schedule).not.toHaveBeenCalled();
  });

  it('cancels pending and delivered copies by the same id', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);
    const id = vi.mocked(LocalNotifications.schedule).mock.calls[0]![0].notifications[0]!.id;
    await notifications.cancel(['b1:end']);
    expect(LocalNotifications.cancel).toHaveBeenCalledWith({ notifications: [{ id }] });
    expect(LocalNotifications.removeDeliveredNotificationsById).toHaveBeenCalledWith({ ids: [id] });
  });

  it('clear cancels everything pending and removes every delivered one', async () => {
    const { notifications } = await createCapacitorPlatform();
    await notifications.replaceAll([reminder()]);
    await notifications.clear();
    expect(native.pending).toEqual([]);
    expect(LocalNotifications.removeAllDeliveredNotifications).toHaveBeenCalled();
  });

  it('clear waits for a list still being set, so none of it outlives an erase', async () => {
    const { notifications } = await createCapacitorPlatform();
    const setting = notifications.replaceAll([reminder()]);
    await notifications.clear();
    await setting;
    expect(native.pending).toEqual([]);
    // Nor does one that fails stop the next.
    vi.mocked(LocalNotifications.schedule).mockRejectedValueOnce(new Error('Notification is missing a title.'));
    const failing = notifications.replaceAll([reminder()]).catch(() => 'failed');
    await notifications.clear();
    expect(await failing).toBe('failed');
    await notifications.replaceAll([reminder()]);
    expect(pendingIds()).toHaveLength(1);
  });

  it('reads back what is pending', async () => {
    native.pending = [{ id: 1, extra: { reminder: reminder() } }];
    const { notifications } = await createCapacitorPlatform();
    expect(await notifications.scheduled()).toEqual([reminder()]);
  });

  it('reports the permission result', async () => {
    const { notifications } = await createCapacitorPlatform();
    expect(await notifications.requestPermission()).toBe(true);
    vi.mocked(LocalNotifications.requestPermissions).mockResolvedValueOnce({ display: 'denied' });
    expect(await notifications.requestPermission()).toBe(false);
  });

  it('turns an action or a tap into a response, and ignores a dismissal', async () => {
    const { notifications } = await createCapacitorPlatform();
    const seen: unknown[] = [];
    notifications.onResponse((r) => seen.push(r));
    const notification = { extra: { reminder: reminder() } };
    native.fire('localNotificationActionPerformed', { actionId: 'done', notification });
    native.fire('localNotificationActionPerformed', { actionId: 'tap', notification });
    native.fire('localNotificationActionPerformed', { actionId: 'dismiss', notification });
    expect(seen).toEqual([
      { reminder_id: 'b1:end', block_id: 'b1', action_id: 'done' },
      { reminder_id: 'b1:end', block_id: 'b1', action_id: null },
    ]);
  });

  it('holds a response from a cold launch until the app subscribes', async () => {
    const { notifications } = await createCapacitorPlatform();
    native.fire('localNotificationActionPerformed', { actionId: 'done', notification: { extra: { reminder: reminder() } } });
    const seen: unknown[] = [];
    notifications.onResponse((r) => seen.push(r));
    expect(seen).toHaveLength(1);
  });

  it('ignores a notification it did not schedule', async () => {
    const { notifications } = await createCapacitorPlatform();
    const seen: unknown[] = [];
    notifications.onResponse((r) => seen.push(r));
    native.fire('localNotificationActionPerformed', { actionId: 'tap', notification: { extra: null } });
    expect(seen).toEqual([]);
  });
});

describe('tokens', () => {
  it('stores in the keychain, readable after first unlock and never leaving this device', async () => {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    const { tokens } = await createCapacitorPlatform();
    expect(SecureStorage.setDefaultKeychainAccess).toHaveBeenCalledWith(3);
    expect(await tokens.get('session')).toBeNull();
    await tokens.set('session', 'value');
    expect(await tokens.get('session')).toBe('value');
    await tokens.remove('session');
    expect(await tokens.get('session')).toBeNull();
  });
});

describe('sign-in and deep links', () => {
  it('returns through the custom URL scheme', async () => {
    const platform = await createCapacitorPlatform();
    expect(platform.kind).toBe('ios');
    expect(platform.signInRedirectUri).toBe('multiscale://auth/callback');
    await platform.openExternal('https://auth.example.com/oauth2/authorize');
    expect(Browser.open).toHaveBeenCalledWith({ url: 'https://auth.example.com/oauth2/authorize' });
  });

  it('closes the browser and passes on the link when one arrives', async () => {
    const platform = await createCapacitorPlatform();
    const links: string[] = [];
    platform.onDeepLink((url) => links.push(url));
    native.fire('appUrlOpen', { url: 'multiscale://auth/callback?code=x&state=y' });
    expect(links).toEqual(['multiscale://auth/callback?code=x&state=y']);
    expect(Browser.close).toHaveBeenCalled();
  });

  it('holds a link from a cold launch until the app subscribes', async () => {
    const platform = await createCapacitorPlatform();
    native.fire('appUrlOpen', { url: 'multiscale://auth/callback?code=x' });
    const links: string[] = [];
    platform.onDeepLink((url) => links.push(url));
    expect(links).toHaveLength(1);
  });

  it('stops delivering after unsubscribe', async () => {
    const platform = await createCapacitorPlatform();
    const links: string[] = [];
    platform.onDeepLink((url) => links.push(url))();
    native.fire('appUrlOpen', { url: 'multiscale://auth/callback' });
    expect(links).toEqual([]);
  });

  it('opens Capture from the capture link, without treating it as a sign-in link', async () => {
    const platform = await createCapacitorPlatform();
    const links: string[] = [];
    let captures = 0;
    platform.onDeepLink((url) => links.push(url));
    native.fire('appUrlOpen', { url: 'multiscale://capture' });
    platform.hotkey!.onCapture(() => captures++);
    expect(captures).toBe(1);
    expect(links).toEqual([]);
  });

  it("times Capture from the Control Center button's press, and only one just made", async () => {
    const platform = await createCapacitorPlatform();
    let captures = 0;
    platform.hotkey!.onCapture(() => captures++);
    const now = Math.round(performance.timeOrigin + performance.now());
    for (const at of ['', `?at=${now - 3_600_000}`, `?at=${now + 3_600_000}`]) {
      native.fire('appUrlOpen', { url: `multiscale://capture${at}` });
      expect(perf.pending('capture.control')).toBeUndefined();
    }
    native.fire('appUrlOpen', { url: `multiscale://capture?at=${now - 900}` });
    expect(perf.pending('capture.control')).toBeCloseTo(now - 900 - performance.timeOrigin, 0);
    expect(captures).toBe(4);
    perf.reset();
  });
});

describe('the widgets’ links', () => {
  it('open a screen of the app, apart from sign-in and Capture, and wait for the app to listen', async () => {
    const platform = await createCapacitorPlatform();
    const links: string[] = [];
    platform.onDeepLink((url) => links.push(url));
    native.fire('appUrlOpen', { url: 'multiscale://today?block=spec' });
    native.fire('appUrlOpen', { url: 'multiscale://inbox' });
    const opened: unknown[] = [];
    platform.onAppLink!((link) => opened.push(link));
    expect(opened).toEqual([{ screen: 'today', block: 'spec' }, { screen: 'inbox' }]);
    expect(links).toEqual([]);
  });
});

describe('widgets', () => {
  it('are absent in an app built before them, and in a build without the App Group', async () => {
    expect((await createCapacitorPlatform()).widgets).toBeUndefined();
    native.widgetsEnabled = false;
    expect((await createCapacitorPlatform()).widgets).toBeUndefined();
  });

  it('write the snapshot, read and remove the queue, and clear', async () => {
    native.widgetsEnabled = true;
    native.widgetQueue = [{ id: '1-a.json', text: '{}' }, { id: '2-b.json', text: '{}' }];
    const { widgets } = await createCapacitorPlatform();
    await widgets!.write('{"v":1}');
    expect(await widgets!.actions()).toEqual(native.widgetQueue);
    await widgets!.remove(['1-a.json']);
    expect(await widgets!.actions()).toEqual([{ id: '2-b.json', text: '{}' }]);
    await widgets!.clear();
    expect(native.widgetCalls).toEqual([['write', { json: '{"v":1}' }], ['clear']]);
  });

  it('answer iOS’s refresh once the listener has written, waiting for one if the page has none yet', async () => {
    native.widgetsEnabled = true;
    const { widgets } = await createCapacitorPlatform();
    native.fire('widgets:refresh');
    expect(native.widgetCalls).toEqual([]);
    let finish!: () => void;
    widgets!.onRefresh(() => new Promise<void>((resolve) => (finish = resolve)));
    await Promise.resolve();
    expect(native.widgetCalls).toEqual([]);
    finish();
    await vi.waitFor(() => expect(native.widgetCalls).toEqual([['refreshed', { ok: true }]]));
    widgets!.onRefresh(async () => {
      throw new Error('offline');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    native.fire('widgets:refresh');
    await vi.waitFor(() => expect(native.widgetCalls.at(-1)).toEqual(['refreshed', { ok: false }]));
  });
});

describe('lifecycle', () => {
  it('reports foreground and background', async () => {
    const { lifecycle } = await createCapacitorPlatform();
    const seen: string[] = [];
    lifecycle.onForeground(() => seen.push('foreground'));
    lifecycle.onBackground(() => seen.push('background'));
    native.fire('resume');
    native.fire('pause');
    expect(seen).toEqual(['foreground', 'background']);
    expect(App.addListener).toHaveBeenCalledWith('resume', expect.any(Function));
  });
});

describe('share import', () => {
  it('is absent until the extensions are turned on', async () => {
    expect((await createCapacitorPlatform()).shareImport).toBeUndefined();
  });

  it('reads what the share extension queued, which stays until removed', async () => {
    native.shareEnabled = true;
    native.shared = [{ id: '1-a.txt', text: 'Paint the fence' }, { id: '2-b.txt', text: 'Write the report' }];
    const { shareImport } = await createCapacitorPlatform();
    expect(await shareImport!.peek()).toEqual(native.shared);
    await shareImport!.remove(['1-a.txt']);
    expect(await shareImport!.peek()).toEqual([{ id: '2-b.txt', text: 'Write the report' }]);
  });
});

describe('appearance', () => {
  it('passes the chosen appearance and colours to the app, for the status bar, keyboard and duration wheel', async () => {
    const platform = await createCapacitorPlatform();
    await platform.setAppearance!('dark', 'brown');
    await platform.setAppearance!('system', 'blue');
    expect(native.appearances).toEqual([
      { appearance: 'dark', colors: 'brown' },
      { appearance: 'system', colors: 'blue' },
    ]);
  });
});

describe('haptics', () => {
  it('taps once, lightly, through the Taptic Engine, which the browser’s vibrate never reaches on an iPhone', async () => {
    const platform = await createCapacitorPlatform();
    await platform.haptic!();
    expect(Haptics.impact).toHaveBeenCalledOnce();
    expect(Haptics.impact).toHaveBeenCalledWith({ style: 'LIGHT' });
  });

  it('never fails what the tap goes with, even when the phone refuses it', async () => {
    vi.mocked(Haptics.impact).mockRejectedValueOnce(new Error('not available'));
    const platform = await createCapacitorPlatform();
    await expect(platform.haptic!()).resolves.toBeUndefined();
  });
});

describe('the duration wheel', () => {
  it('opens at the value, passes on each stop of the wheel, and ends when the popover closes', async () => {
    native.durationWheel = true;
    const { pickDuration } = await createCapacitorPlatform();
    const changes: number[] = [];
    const anchor = { x: 280, y: 400, width: 76, height: 44 };
    const done = pickDuration!({ minutes: 300, max: 5995, anchor }, (minutes) => changes.push(minutes));
    await vi.waitFor(() => expect(native.durationCalls).toEqual([{ minutes: 300, max: 5995, anchor }]));
    native.fire('duration:change', { minutes: 305 });
    native.fire('duration:change', { minutes: 320 });
    native.closeDuration();
    await done;
    expect(changes).toEqual([305, 320]);
    // Closed, the wheel no longer reaches the slider.
    native.fire('duration:change', { minutes: 0 });
    expect(changes).toEqual([305, 320]);
  });

  it('is not offered by an app installed before it, so its time sliders keep the typed field', async () => {
    native.durationWheel = false;
    expect((await createCapacitorPlatform()).pickDuration).toBeUndefined();
    native.durationWheel = true;
  });
});

it("reads the iPhone app's own version and build, and nothing else about it", async () => {
  const platform = await createCapacitorPlatform();
  expect(await platform.appVersion!()).toEqual({ version: '1.0', build: '1793979385' });
});

describe('saving a file', () => {
  it('offers it in the share sheet, by name, and says which database the app runs on', async () => {
    const platform = await createCapacitorPlatform();
    await platform.saveFile!('multiscale-diagnostics-2026-11-16.json', '{"file":"multiscale-diagnostic-log"}');
    expect(native.sharedFiles).toEqual([{ name: 'multiscale-diagnostics-2026-11-16.json', text: '{"file":"multiscale-diagnostic-log"}' }]);
    expect(platform.database).toBe('@capacitor-community/sqlite');
  });

  it('shows an attachment in Quick Look, by name, with its bytes as the bridge carries them', async () => {
    const platform = await createCapacitorPlatform();
    await platform.openFile!('Lease.pdf', new Blob([Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0xff, 0])], { type: 'application/pdf' }));
    expect(native.openedFiles).toEqual([{ name: 'Lease.pdf', data: 'JVBERv8A' }]);
  });
});
