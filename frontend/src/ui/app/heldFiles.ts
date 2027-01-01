// Photos and files picked and not saved, which are only in the page: those that couldn't be saved, by the task or note
// they're for, and those in Capture. Held while the app is open, whatever closes over them, as one just taken may be nowhere
// else. They're the account's, so they go with it (screenState.ts).
//
// The names of those that couldn't be saved are in local storage too (core/unsavedFiles.ts), to say so once the page has
// loaded again.

import { useEffect, useSyncExternalStore } from 'react';
import { readUnsaved, writeUnsaved } from '../../core/unsavedFiles';
import type { UnsavedFile } from '../../core/unsavedFiles';
import type { NewAttachment } from '../components/attachments/Attachments';
import { useQuery } from './store';

export type PickedFile = Extract<NewAttachment, { sha256: string }>;

/** One that couldn't be saved, and what to say of it. Once the page has loaded again, only its name is left. */
export interface Unsaved extends UnsavedFile {
  file?: PickedFile;
  why: string;
}

const KEY = 'multiscale.unsavedFiles';
/** Local storage, which a private window can block. */
const withNames = (use: (names: Storage) => void) => {
  try {
    use(localStorage);
  } catch {
    // Then they're held while the page is open alone.
  }
};

const unsaved = new Map<string, readonly Unsaved[]>();
/** Those whose task or note is deleted: nothing says or asks about them, and Undo brings them back. */
const away = new Set<string>();
const listeners = new Set<() => void>();
const NONE: readonly Unsaved[] = [];
withNames((names) => {
  for (const [subject, files] of readUnsaved(names.getItem(KEY))) unsaved.set(subject, files.map((file) => ({ ...file, why: `Couldn't save ${file.name}. Add it again.` })));
});

const askToStay = (event: BeforeUnloadEvent) => event.preventDefault();
/** After any change to one task's or note's: its names as kept, and whether leaving the page asks. */
function keep(subject: string): void {
  const files = away.has(subject) ? NONE : unsavedOf(subject);
  // Only its own, as another page may have written the rest.
  withNames((names) => {
    const all = readUnsaved(names.getItem(KEY));
    if (files.length) all.set(subject, [...files]);
    else if (!all.delete(subject)) return;
    const text = writeUnsaved(all);
    if (text) names.setItem(KEY, text);
    else names.removeItem(KEY);
  });
  // The browser asks before the page closes, and the Mac app before it quits, as with any change not saved (useLeave).
  if ([...unsaved].some(([id, held]) => !away.has(id) && held.some(({ file }) => file))) window.addEventListener('beforeunload', askToStay);
  else window.removeEventListener('beforeunload', askToStay);
  listeners.forEach((listener) => listener());
}

export const unsavedOf = (subject: string): readonly Unsaved[] => unsaved.get(subject) ?? NONE;
export const onUnsaved = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function holdUnsaved(subject: string, file: PickedFile, why: string): void {
  const { name, sha256 } = file;
  unsaved.set(subject, [...unsavedOf(subject).filter((u) => u.sha256 !== sha256), { file, name, sha256, why }]);
  keep(subject);
}

/** Saved, added again, or dismissed. */
export function forgetUnsaved(subject: string, sha256: string): void {
  const left = unsavedOf(subject).filter((u) => u.sha256 !== sha256);
  if (left.length === unsavedOf(subject).length) return;
  if (left.length) unsaved.set(subject, left);
  else unsaved.delete(subject);
  keep(subject);
}

const subjects = () => [...unsaved.keys()].join();

/** In the shell: lets go of those whose task or note is deleted, as the app opens and whenever one is, and has them back with Undo. */
export function useHeldFiles(): void {
  const asked = useSyncExternalStore(onUnsaved, subjects);
  const found = useQuery(
    async (sql) => ({
      asked,
      rows: asked
        ? await sql.all<{ id: string; gone: number }>("SELECT id, json_extract(data, '$.deleted_at') IS NOT NULL AS gone FROM records WHERE id IN (SELECT value FROM json_each(:ids))", { ids: JSON.stringify(asked.split(',')) })
        : [],
    }),
    [asked],
  ).data;
  useEffect(() => {
    if (!found?.asked) return;
    for (const subject of found.asked.split(',')) {
      const row = found.rows.find(({ id }) => id === subject);
      // No record at all, as once it has expired, and Undo has nothing to bring back.
      if (!row) unsaved.delete(subject);
      else if (!!row.gone === away.has(subject)) continue;
      if (row?.gone) away.add(subject);
      else away.delete(subject);
      keep(subject);
    }
  }, [found]);
}

let inCapture: NewAttachment[] = [];
/** What Capture had when it last closed, neither saved nor cancelled. */
export const captureFiles = (): NewAttachment[] => inCapture;
export const holdCaptureFiles = (files: NewAttachment[]): void => void (inCapture = files);

/** All of them, as the account they're for goes from this device. */
export function forgetHeldFiles(): void {
  inCapture = [];
  const held = [...unsaved.keys()];
  unsaved.clear();
  away.clear();
  held.forEach(keep);
}
