// The iPhone app: Capacitor plugins behind the Platform interface.

import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { ActionPerformed, ActionType } from '@capacitor/local-notifications';
import type { AppEnv } from '../core/appConfig';
import { parseAppLink } from '../core/appLinks';
import type { AppLink } from '../core/appLinks';
import { openDb } from '../core/db';
import type { SqlDriver } from '../core/db';
import type { MetricReports } from '../core/metrickit';
import type { DiagnosticsSnapshot, Power } from '../core/telemetry';
import type { Minutes, Reminder, ReminderAction } from '../core/types';
import { indexedDbFiles } from './attachment-files';
import type { Appearance, Notifications, Platform, ReminderResponse, SecureTokens, Widgets } from './types';

const CAPTURE_LINK = 'multiscale://capture';

/** Implemented in the app target. Reads the App Group folder the share extension writes to. */
const ShareQueue = registerPlugin<{
  status(): Promise<{ enabled: boolean }>;
  peek(): Promise<{ items: { id: string; text: string }[] }>;
  remove(options: { ids: string[] }): Promise<void>;
}>('MultiscaleShareQueue');

/**
 * Implemented in the app target (WidgetsPlugin.swift). Missing from an app built before widgets, which a newer web bundle
 * can run in: status then rejects, and the page carries on without widgets.
 */
const NativeWidgets = registerPlugin<{
  status(): Promise<{ enabled: boolean }>;
  write(options: { json: string }): Promise<void>;
  clear(): Promise<void>;
  actions(): Promise<{ items: { id: string; text: string }[] }>;
  remove(options: { ids: string[] }): Promise<void>;
  refreshed(options: { ok: boolean }): Promise<void>;
  addListener(event: 'refresh', listener: () => void): Promise<PluginListenerHandle>;
}>('MultiscaleWidgets');

/** Implemented in the app target. Sets the window's light or dark, which the status bar and keyboard follow. */
const NativeAppearance = registerPlugin<{ set(options: { appearance: Appearance }): Promise<void> }>('MultiscaleAppearance');
/** Implemented in the app target. Measures the app for telemetry, and shares the diagnostic log. */
const NativeDiagnostics = registerPlugin<{
  snapshot(): Promise<DiagnosticsSnapshot>;
  /** The share sheet, with the text as a file of this name. Resolves once the sheet shows. */
  shareFile(options: { name: string; text: string }): Promise<void>;
  addListener(event: 'memoryWarning', listener: () => void): Promise<PluginListenerHandle>;
}>('MultiscaleDiagnostics');
/** Implemented in the app target. The battery's state, and MetricKit's reports kept until the page takes them. */
const NativeEnergy = registerPlugin<{ sample(): Promise<{ power: Power }>; reports(): Promise<MetricReports> }>('MultiscaleEnergy');
/** Implemented in the app target. Checks and installs a downloaded web bundle, and picks when to switch to it. */
const NativeUpdates = registerPlugin<{
  install(options: { manifest: string; signature: string; files: Record<string, string> }): Promise<void>;
  staged(): Promise<{ build: number | null }>;
  apply(): Promise<void>;
  ready(): Promise<void>;
  rolledBack(): Promise<{ build: number | null }>;
}>('MultiscaleUpdates');

/** Implemented in the app target. The system's hours and minutes wheel in a popover, sending each stop as a change. */
const NativeDurationPicker = registerPlugin<{
  open(options: { minutes: Minutes; max: Minutes; anchor: { x: number; y: number; width: number; height: number } }): Promise<void>;
  addListener(event: 'change', listener: (event: { minutes: Minutes }) => void): Promise<PluginListenerHandle>;
}>('MultiscaleDurationPicker');

/** The bridge carries JSON, so bytes cross it as base64. In slices, since one call can only take so many arguments. */
function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Events can arrive before React mounts, on a cold launch from a link or a notification. They wait for a listener. */
function channel<T>() {
  const listeners = new Set<(value: T) => void>();
  const waiting: T[] = [];
  return {
    emit(value: T) {
      if (listeners.size === 0) waiting.push(value);
      for (const listener of [...listeners]) listener(value);
    },
    on(listener: (value: T) => void) {
      listeners.add(listener);
      for (const value of waiting.splice(0)) listener(value);
      return () => void listeners.delete(listener);
    },
  };
}

export async function capacitorSqlDriver(name: string): Promise<SqlDriver> {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  // The native connection outlives the page, so a web view reload finds it still there.
  const live = (await sqlite.checkConnectionsConsistency()).result && (await sqlite.isConnection(name, false)).result;
  const connection = live
    ? await sqlite.retrieveConnection(name, false)
    : await sqlite.createConnection(name, false, 'no-encryption', 1, false);
  if (!(await connection.isDBOpen()).result) await connection.open();
  // A reload, such as a bundle rolled back, can land while the old page is mid-transaction, and the next BEGIN would
  // then fail. Not isTransactionActive: it only knows the plugin's own transactions. With none open this fails, harmlessly.
  if (live) await connection.execute('ROLLBACK', false).catch(() => undefined);
  return {
    exec: async (sql) => void (await connection.execute(sql, false)),
    all: async (sql, values) => ((await connection.query(sql, values)).values ?? []) as Record<string, unknown>[],
    run: async (sql, values) => void (await connection.run(sql, values, false)),
    close: () => sqlite.closeConnection(name, false),
  };
}

/** The plugin wants a 32-bit integer id; ours are strings. FNV-1a, stable across launches so cancelling finds it. */
function nativeId(reminderId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < reminderId.length; i++) hash = Math.imul(hash ^ reminderId.charCodeAt(i), 0x01000193);
  return hash & 0x7fffffff;
}

const actionTypeId = (actions: readonly ReminderAction[]) => `reminder-${nativeId(JSON.stringify(actions))}`;

/** iOS keeps only the soonest 64 pending notifications per app. */
const PENDING_LIMIT = 64;

/** The soonest that iOS keeps, a list soonest first. Past the limit the latest heads-ups go first, as missing one costs least. */
function withinLimit(reminders: readonly Reminder[]): Reminder[] {
  const over = reminders.length - PENDING_LIMIT;
  const dropped = new Set(over > 0 ? reminders.filter((r) => r.until).slice(-over) : []);
  return reminders.filter((r) => !dropped.has(r)).slice(0, PENDING_LIMIT);
}

/** onForeground: the person may be back from the iPhone's settings. */
async function capacitorNotifications(onForeground: (listener: () => void) => () => void): Promise<Notifications> {
  // Before anything waits, so a tap on a notification that launched the app isn't missed.
  const responses = channel<ReminderResponse>();
  void LocalNotifications.addListener('localNotificationActionPerformed', ({ actionId, notification }: ActionPerformed) => {
    const reminder = (notification.extra as { reminder?: Reminder } | null)?.reminder;
    if (!reminder || actionId === 'dismiss') return;
    responses.emit({ reminder_id: reminder.id, block_id: reminder.block_id, action_id: actionId === 'tap' ? null : actionId });
  });

  const listeners = new Set<() => void>();
  let state: NotificationPermission = 'default';
  const read = async () => {
    try {
      const { display } = await LocalNotifications.checkPermissions();
      const next = display === 'granted' || display === 'denied' ? display : 'default';
      if (next === state) return;
      state = next;
      listeners.forEach((listener) => listener());
    } catch (error) {
      console.error('Reading the notification permission failed', error);
    }
  };
  await read();
  onForeground(() => void read());

  return {
    requestPermission: async () => (await LocalNotifications.requestPermissions()).display === 'granted',
    async replaceAll(reminders) {
      // Scheduling asks for permission by itself when undecided, and the first run decides when that happens.
      if ((await LocalNotifications.checkPermissions()).display !== 'granted') return;
      // One past date makes iOS reject the whole batch, and time passes between planning and getting here.
      const due = withinLimit(reminders.filter((r) => Date.parse(r.at) > Date.now()));
      const wanted = new Set(due.map((r) => nativeId(r.id)));
      // Only what the new list drops is cancelled. The rest stay pending until scheduling the same id replaces them in
      // place, so a reminder still wanted is never missing, even if the app is suspended or a call fails part way.
      // Cancelling first also keeps the old ones from crowding new ones out of iOS's 64.
      const { notifications: pending } = await LocalNotifications.getPending();
      const stale = pending.filter(({ id }) => !wanted.has(id));
      if (stale.length > 0) await LocalNotifications.cancel({ notifications: stale.map(({ id }) => ({ id })) });
      if (due.length === 0) return;

      // iOS keeps only the types registered last, so the pending ones waiting to be replaced keep their buttons too.
      const kept = pending.flatMap((n) => (wanted.has(n.id) ? ((n.extra as { reminder?: Reminder } | null)?.reminder ?? []) : []));
      const types = new Map<string, ActionType>();
      for (const { actions } of [...kept, ...due]) {
        types.set(actionTypeId(actions), {
          id: actionTypeId(actions),
          actions: actions.map(({ id, title, opens_app }) => ({ id, title, foreground: opens_app ?? false })),
        });
      }
      await LocalNotifications.registerActionTypes({ types: [...types.values()] });
      await LocalNotifications.schedule({
        notifications: due.map((reminder) => ({
          id: nativeId(reminder.id),
          title: reminder.title,
          body: reminder.body ?? '',
          actionTypeId: actionTypeId(reminder.actions),
          schedule: { at: new Date(reminder.at) },
          extra: { reminder },
        })),
      });
    },
    async cancel(ids) {
      const native = ids.map(nativeId);
      await LocalNotifications.cancel({ notifications: native.map((id) => ({ id })) });
      await LocalNotifications.removeDeliveredNotificationsById({ ids: native });
    },
    async clear() {
      const { notifications: pending } = await LocalNotifications.getPending();
      if (pending.length > 0) await LocalNotifications.cancel({ notifications: pending.map(({ id }) => ({ id })) });
      await LocalNotifications.removeAllDeliveredNotifications();
    },
    scheduled: async () => (await LocalNotifications.getPending()).notifications.flatMap((n) => (n.extra as { reminder?: Reminder } | null)?.reminder ?? []),
    onResponse: responses.on,
    permission: {
      state: () => state,
      ask: async () => {
        await LocalNotifications.requestPermissions();
        await read();
      },
      onChange(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      openSettings: () => openInSystemBrowser(IPHONE_SETTINGS),
    },
  };
}

function capacitorWidgets(): Widgets {
  // A refresh can wake the app before the page has mounted the listener, so it waits for one.
  let refresh: (() => Promise<void>) | null = null;
  let waiting = false;
  const run = (listener: () => Promise<void>) =>
    void listener().then(
      () => NativeWidgets.refreshed({ ok: true }),
      (error: unknown) => {
        console.error('Refreshing widgets failed', error);
        return NativeWidgets.refreshed({ ok: false });
      },
    );
  void NativeWidgets.addListener('refresh', () => {
    if (refresh) run(refresh);
    else waiting = true;
  });
  return {
    write: (json) => NativeWidgets.write({ json }),
    clear: () => NativeWidgets.clear(),
    actions: async () => (await NativeWidgets.actions()).items,
    remove: (ids) => NativeWidgets.remove({ ids }),
    onRefresh(listener) {
      refresh = listener;
      if (waiting) {
        waiting = false;
        run(listener);
      }
      return () => {
        if (refresh === listener) refresh = null;
      };
    },
  };
}

async function keychainTokens(): Promise<SecureTokens> {
  // After first unlock, so a notification action on a locked phone can still sync. This device only, so tokens
  // never travel in a backup.
  await SecureStorage.setDefaultKeychainAccess(KeychainAccess.afterFirstUnlockThisDeviceOnly);
  return {
    get: (key) => SecureStorage.getItem(key),
    set: (key, value) => SecureStorage.setItem(key, value),
    remove: (key) => SecureStorage.removeItem(key),
  };
}

/** The app's own page in the iPhone's settings (UIApplication.openSettingsURLString). */
const IPHONE_SETTINGS = 'app-settings:';

/** Opens a link in the system browser: in the iPhone app's web view, a new window's link goes to Safari. */
async function openInSystemBrowser(url: string): Promise<void> {
  Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener' }).click();
}

/** env names the database: builds for each environment share one bundle id, so they must not share a file. */
export async function createCapacitorPlatform(env: AppEnv = 'prod'): Promise<Platform> {
  const links = channel<string>();
  const captures = channel<void>();
  const appLinks = channel<AppLink>();
  void App.addListener('appUrlOpen', ({ url }) => {
    // The sign-in page sits in a browser sheet over the app, and has done its job once it links back.
    void Browser.close().catch(() => undefined);
    const link = parseAppLink(url);
    if (url === CAPTURE_LINK) captures.emit();
    else if (link) appLinks.emit(link);
    else links.emit(url);
  });

  const foreground = channel<void>();
  const background = channel<void>();
  void App.addListener('resume', () => foreground.emit());
  void App.addListener('pause', () => background.emit());

  const { enabled: shareEnabled } = await ShareQueue.status();
  const widgetsEnabled = await NativeWidgets.status().then(
    ({ enabled }) => enabled,
    () => false,
  );

  return {
    kind: 'ios',
    db: await openDb(await capacitorSqlDriver(env === 'prod' ? 'multiscale' : `multiscale-${env}`)),
    database: '@capacitor-community/sqlite',
    // A web view can't download a file, so it goes to the share sheet.
    saveFile: (name, text) => NativeDiagnostics.shareFile({ name, text }),
    notifications: await capacitorNotifications(foreground.on),
    tokens: await keychainTokens(),
    lifecycle: { onForeground: foreground.on, onBackground: background.on },
    files: indexedDbFiles,
    openExternal: (url) => Browser.open({ url }),
    // Safari, which saves the file to Files: the in-app browser sign-in uses may not download it.
    openDownload: openInSystemBrowser,
    signInRedirectUri: 'multiscale://auth/callback',
    onDeepLink: links.on,
    onAppLink: appLinks.on,
    setAppearance: (appearance) => NativeAppearance.set({ appearance }),
    // iPhones ignore the browser's vibrate, so this is the only way the phone taps back.
    screenReader: () => window.multiscaleScreenReader === true,
    haptic: () => Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined),
    // An app installed before the wheel has no plugin for it, though its page may be newer, sent over the air.
    ...(Capacitor.isPluginAvailable('MultiscaleDurationPicker')
      ? {
          pickDuration: async (options: Parameters<NonNullable<Platform['pickDuration']>>[0], onChange: (minutes: Minutes) => void) => {
            const listening = await NativeDurationPicker.addListener('change', ({ minutes }) => onChange(minutes));
            try {
              await NativeDurationPicker.open(options);
            } finally {
              await listening.remove();
            }
          },
        }
      : {}),
    diagnostics: {
      snapshot: () => NativeDiagnostics.snapshot(),
      onMemoryWarning: (listener) => {
        const handle = NativeDiagnostics.addListener('memoryWarning', listener);
        return () => void handle.then((h) => h.remove());
      },
    },
    energy: { sample: () => NativeEnergy.sample(), reports: () => NativeEnergy.reports() },
    updates: {
      install: ({ manifest, signature, files }) =>
        NativeUpdates.install({ manifest, signature, files: Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, base64(bytes)])) }),
      staged: async () => (await NativeUpdates.staged()).build,
      apply: () => NativeUpdates.apply(),
      ready: () => void NativeUpdates.ready(),
      rolledBack: async () => (await NativeUpdates.rolledBack()).build,
    },
    // The Control Center widget is this phone's capture shortcut: it opens the capture link.
    hotkey: { onCapture: captures.on },
    ...(widgetsEnabled ? { widgets: capacitorWidgets() } : {}),
    ...(shareEnabled
      ? { shareImport: { peek: async () => (await ShareQueue.peek()).items, remove: (ids: string[]) => ShareQueue.remove({ ids }) } }
      : {}),
  };
}
