// What the preload script gives the main window. Everything is a narrow call rather than raw IPC, so a compromised
// page can't reach channels it wasn't given.

import type { Row, SqlValue } from '../src/core/db';
import type { Energy } from '../src/core/telemetry';
import type { Reminder } from '../src/core/types';
import type { NativeUpdates } from '../src/core/updates';
import type { Appearance, CaptureShortcut, MenuOptions, NativeMenuItem, ReminderResponse, UndoItem } from '../src/platform/types';

export interface ElectronBridge {
  signInRedirectUri: string;
  db: {
    exec(sql: string): Promise<void>;
    all(sql: string, values: SqlValue[]): Promise<Row[]>;
    run(sql: string, values: SqlValue[]): Promise<void>;
  };
  notifications: {
    requestPermission(): Promise<boolean>;
    replaceAll(reminders: readonly Reminder[]): Promise<void>;
    cancel(ids: readonly string[]): Promise<void>;
    /** Apps from before it lack it. */
    clear?(): Promise<void>;
    scheduled(): Promise<Reminder[]>;
    onResponse(listener: (response: ReminderResponse) => void): () => void;
  };
  tokens: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
  };
  openExternal(url: string): Promise<void>;
  onDeepLink(listener: (url: string) => void): () => void;
  /** The computer woke from sleep or its screen unlocked. Apps from before it lack it. */
  onWake?(listener: () => void): () => void;
  /** The capture shortcut, pressed while the app's window is in front, opens the page's own Capture, or the panel
   * where the listener returns false. Apps from before it lack it. */
  onOpenCapture?(listener: () => boolean | void): () => void;
  /** The capture window asks for a saved title. Reports back with done, passing the error if it failed. */
  onCapture(listener: (id: string, title: string) => void): () => void;
  captureDone(id: string, error?: string): void;
  /** The page can now take captures and deep links. */
  ready(): void;
  setAppearance(appearance: Appearance): Promise<void>;
  /**
   * A menu macOS draws at a point on the page, in its own pixels: the chosen item's id, or null. Apps from before it lack
   * it, and those from before the point draw it at the pointer.
   */
  showMenu?(items: readonly NativeMenuItem[], at?: { x: number; y: number }): Promise<string | null>;
  /** The menu bar's commands, which work while the page listens, and whether the app updates itself. Apps from before it lack it. */
  onMenu?(options: MenuOptions, listener: (command: string, byKey: boolean) => void): () => void;
  /** The name of what's open and changed, for the question a quit asks. Apps from before it lack it. */
  setUnsaved?(name: string | null): void;
  /** Set where the traffic lights sit over the page rather than on a title bar. */
  titleBar?: 'inset';
  /** Edit › Undo; the listener returns false to leave it to a text field. Apps from before it lack it. */
  onUndo?(listener: () => boolean): () => void;
  /** What Edit › Undo says and whether it's on. Apps from before it lack it. */
  setUndoItem?(item: UndoItem): void;
  /** Whether VoiceOver or another assistive app reads the screen. Apps from before it lack it. */
  screenReader?(): boolean;
  updates: NativeUpdates;
  captureShortcut: CaptureShortcut;
  /** Each process's CPU and idle wakeups, and the power source, for telemetry. Apps from before it lack it. */
  energy?: Energy;
  /** Set by apps whose content policy lets the page reach attachments' storage. Older apps lack it. */
  attachments?: true;
}
