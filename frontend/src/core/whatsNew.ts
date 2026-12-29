// What's new: a line for each change someone can use, shown once on each iPhone the first time a bundle with new lines
// runs there (ui/app/WhatsNew.tsx). The lines themselves are files in src/whatsNew/, which src/whatsNew.ts loads.

export interface WhatsNewEntry {
  /**
   * Never reused or changed: a device remembers each id it has seen. The first lines were numbered 1 to 23; each line
   * since is named by the UTC minute it was written, as yyyymmddhhmm, so newer lines have larger ids.
   */
  readonly id: number;
  /** One plain sentence saying what someone can now do. */
  readonly text: string;
}

/**
 * Where this device keeps the newest id it has seen, the only thing bundles before lines were named by date read. Still
 * written, so a bundle rolled back to one of those doesn't show its lines again. Never synced: each device shows the
 * lines once.
 */
export const WHATS_NEW_KEY = 'multiscale.whatsNew.seen';

/**
 * Where this device keeps every id it has seen. A line is named by when it was written, not when it shipped, so a line
 * from a change merged late can be older than one the device has already seen; remembering only the newest would hide
 * it. Never synced.
 */
export const WHATS_NEW_IDS_KEY = 'multiscale.whatsNew.seenIds';

/** Where a Mac keeps the build it last ran, so it knows an update of either kind, the app's or its web bundle's. */
export const LAST_BUILD_KEY = 'multiscale.lastBuild';

/** The most lines shown at once. Older unseen ones are dropped, so a phone back after months gets a short list. */
export const WHATS_NEW_SHOWN = 6;

/** What this device has seen: every id, or from a bundle before lines were named by date only the newest, or nothing. */
export type Seen = { readonly ids: ReadonlySet<number> } | { readonly newest: number } | null;

export const newestId = (entries: readonly WhatsNewEntry[]): number => entries.reduce((most, e) => Math.max(most, e.id), 0);

/** The lines from src/whatsNew/'s files, newest first: each file's name is its id, and its text is the line. */
export function entriesFromFiles(files: Record<string, string>): WhatsNewEntry[] {
  return Object.entries(files)
    .map(([path, text]) => ({ id: Number(path.replace(/^.*\//, '').replace(/\.txt$/, '')), text: text.trim() }))
    .sort((a, b) => b.id - a.id);
}

/**
 * The lines to show, from entries kept newest first: those this device hasn't seen, at most WHATS_NEW_SHOWN. A device
 * that never recorded any (null) ran the app before What's new existed, so it gets the newest; a new install records
 * every line as seen during setup instead.
 */
export function unseenEntries(entries: readonly WhatsNewEntry[], seen: Seen): WhatsNewEntry[] {
  const wasSeen = (id: number) => (seen === null ? false : 'ids' in seen ? seen.ids.has(id) : id <= seen.newest);
  return entries.filter((e) => !wasSeen(e.id)).slice(0, WHATS_NEW_SHOWN);
}

/** The lines Help › What's New opens: the newest, seen or not, with none left out that this device hasn't seen. */
export function latestEntries(entries: readonly WhatsNewEntry[], seen: Seen): WhatsNewEntry[] {
  const unseen = unseenEntries(entries, seen);
  return [...unseen, ...entries.filter((e) => !unseen.includes(e))].slice(0, WHATS_NEW_SHOWN).sort((a, b) => b.id - a.id);
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const readIds = (store: Store): number[] | null => {
  try {
    const ids: unknown = JSON.parse(store.getItem(WHATS_NEW_IDS_KEY) ?? 'null');
    return Array.isArray(ids) && ids.every(Number.isInteger) ? (ids as number[]) : null;
  } catch {
    return null;
  }
};

const readNewest = (store: Store): number | null => {
  try {
    const seen = Number(store.getItem(WHATS_NEW_KEY) ?? NaN);
    return Number.isInteger(seen) ? seen : null;
  } catch {
    return null;
  }
};

/** What this device has seen, read from what this bundle or an older one recorded. */
export function readSeen(store: Store = localStorage): Seen {
  const ids = readIds(store);
  if (ids) return { ids: new Set(ids) };
  const newest = readNewest(store);
  return newest === null ? null : { newest };
}

/** Records the entries as seen, adding to what was seen before, so lines seen in a newer bundle stay seen after a roll back. */
export function writeSeen(entries: readonly WhatsNewEntry[], store: Store = localStorage): void {
  try {
    const ids = new Set([...(readIds(store) ?? []), ...entries.map((e) => e.id)]);
    store.setItem(WHATS_NEW_IDS_KEY, JSON.stringify([...ids].sort((a, b) => a - b)));
    store.setItem(WHATS_NEW_KEY, String(Math.max(readNewest(store) ?? 0, newestId(entries))));
  } catch {
    // Storage can be blocked; then the lines show again at the next launch.
  }
}

/**
 * Records every line as seen without knowing the lines, for a page built without Vite, which can't load src/whatsNew/:
 * the UI tests' page, whose Erase stands in for a new install. No list, and a newest no line reaches.
 */
export function writeEverySeen(store: Store = localStorage): void {
  try {
    store.setItem(WHATS_NEW_IDS_KEY, 'null');
    store.setItem(WHATS_NEW_KEY, String(Number.MAX_SAFE_INTEGER));
  } catch {
    // Storage can be blocked; then the lines show at the next launch.
  }
}
