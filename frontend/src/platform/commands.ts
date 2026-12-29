// Every command, once: its words, its keys as aria-keyshortcuts names them, and whether it's destructive. The sidebar,
// the Mac's menu bar and menu bar icon (electron/menuBar.ts), Keyboard shortcuts (ui/app/Mac.tsx) and right-click menus
// (ui/components/Menu.tsx) all read it here, so a command says the same and takes the same keys everywhere. What each does
// stays with the screen that does it. Plain data, since the Mac app's main process reads it too.

export interface Command {
  words: string;
  keys?: string;
  /** The app's icon for it, by name. */
  icon?: string;
  tone?: 'ok' | 'danger';
}

const commands = <K extends string>(list: Record<K, Command>) => list;

/** The app's own, which work from anywhere in it. Capture's keys are the shortcut chosen in Settings where there is one. */
export const APP = commands({
  capture: { words: 'Capture', keys: 'Shift+Meta+Space', icon: 'plus' },
  search: { words: 'Search', keys: 'Meta+K', icon: 'search' },
  find: { words: "Find in this screen's list", keys: 'Meta+F' },
  undo: { words: 'Undo', keys: 'Meta+Z' },
  filter: { words: 'Filter by tag', keys: 'Alt+T' },
  menu: { words: "Open a block's or row's menu", keys: 'Shift+F10' },
  updates: { words: 'Check for updates…' },
  'whats-new': { words: "What's new" },
  shortcuts: { words: 'Keyboard shortcuts' },
});

/** The places, in the sidebar's order. A browser keeps these keys for its tabs, so they're the Mac app's alone. */
export const PLACES = commands({
  today: { words: 'Today', keys: 'Meta+1' },
  inbox: { words: 'Inbox', keys: 'Meta+2' },
  week: { words: 'Week', keys: 'Meta+3' },
  plan: { words: 'Plan', keys: 'Meta+4' },
  goals: { words: 'Goals', keys: 'Meta+5' },
  oneoffs: { words: 'One offs', keys: 'Meta+6' },
  notes: { words: 'Notes', keys: 'Meta+7' },
  analytics: { words: 'Analytics', keys: 'Meta+8' },
  done: { words: 'Done', keys: 'Meta+9' },
  settings: { words: 'Settings', keys: 'Meta+,' },
});
export type Place = keyof typeof PLACES;

/** What a right-click offers on a block or a row. A screen may say one in its own words, as a practice's Done is Did it. */
export const ITEM = commands({
  done: { words: 'Mark done', icon: 'done', tone: 'ok' },
  start: { words: 'Start now', icon: 'clock' },
  pause: { words: 'Pause', icon: 'clock' },
  resume: { words: 'Resume', icon: 'clock' },
  partly: { words: 'Partly…', icon: 'partly' },
  not: { words: 'Not done', icon: 'not-done' },
  move: { words: 'Move to', icon: 'calendar' },
  day: { words: 'Move to', icon: 'week' },
  schedule: { words: 'Schedule', icon: 'calendar' },
  time: { words: 'Choose a time…' },
  pick: { words: 'Pick a day…' },
  later: { words: 'Later' },
  process: { words: 'Process', icon: 'inbox' },
  open: { words: 'Open', icon: 'notes' },
  remove: { words: 'Remove from calendar', icon: 'close' },
  delete: { words: 'Delete task…', icon: 'bin', tone: 'danger' },
});

// Short words Apple's title case keeps lower case, unless they start or end the label.
const SHORT = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'the', 'to', 'up', 'via', 'with']);

/** A glossary verb as Apple's own menus and dialogs say it: "Remove from Calendar", "Not Now", with no ellipsis. */
export function appleTitle(label: string): string {
  const words = label.replace(/…$/, '').split(' ');
  return words.map((w, i) => (i > 0 && i < words.length - 1 && SHORT.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/** The same for a Mac menu, whose item keeps the ellipsis where it asks for more. */
export function menuTitle(label: string): string {
  const words = appleTitle(label);
  return words && label.endsWith('…') ? `${words}…` : words;
}
