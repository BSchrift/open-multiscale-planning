// Photos and files picked and not saved, which are only in the page: those that couldn't be saved, by the task or note
// they're for, and those in Capture, by the words they were picked with. Held while the app is open, whatever closes over
// them, as one just taken may be nowhere else. They're the account's, so they go with it (screenState.ts).
//
// Their names are in local storage too, to say so once the page has loaded again: the first in a list of their own
// (core/unsavedFiles.ts), and Capture's in the draft it keeps.

import { useEffect, useSyncExternalStore } from 'react';
import { noteId } from '../../core/records';
import { readUnsaved, writeUnsaved } from '../../core/unsavedFiles';
import type { UnsavedFile } from '../../core/unsavedFiles';
import type { NewAttachment } from '../components/attachments/Attachments';
import { useQuery } from './store';

type Link = Extract<NewAttachment, { kind: 'link' }>;
export type PickedFile = Exclude<NewAttachment, Link>;

/** One that couldn't be saved, and what to say of it. Once the page has loaded again, only its name is left. */
export interface Unsaved extends UnsavedFile {
  file?: PickedFile;
  why: string;
  /** How often it has failed, so each time is said. */
  tries: number;
  /** Being saved again now. It's held until it is. */
  trying?: boolean;
}

export const addAgain = (name: string) => `Couldn't save ${name}. Add it again.`;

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
/** The tasks that notes became and the notes that tasks did, each by every other it has been. */
const became = new Map<string, Set<string>>();
/** The bytes of those in Capture, by hash. */
const inCapture = new Map<string, ArrayBuffer>();
const listeners = new Set<() => void>();
const NONE: readonly Unsaved[] = [];

const askToStay = (event: BeforeUnloadEvent) => event.preventDefault();
/** The browser asks before the page closes over any, and the Mac app before it quits, as with any change not saved (useLeave). */
function ask(): void {
  const held = inCapture.size > 0 || [...unsaved].some(([id, files]) => !away.has(id) && files.some(({ file }) => file));
  if (held) window.addEventListener('beforeunload', askToStay);
  else window.removeEventListener('beforeunload', askToStay);
}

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
  ask();
  listeners.forEach((listener) => listener());
}

/** As the page loads: nothing in it yet, but the names it left. */
export function loadHeldFiles(): void {
  unsaved.clear();
  away.clear();
  became.clear();
  inCapture.clear();
  withNames((names) => {
    for (const [subject, files] of readUnsaved(names.getItem(KEY))) unsaved.set(subject, files.map((file) => ({ ...file, why: addAgain(file.name), tries: 0 })));
  });
  ask();
}
loadHeldFiles();

/** All of them, as the account they're for goes from this device. */
export function forgetHeldFiles(): void {
  const held = [...unsaved.keys()];
  unsaved.clear();
  away.clear();
  became.clear();
  inCapture.clear();
  held.forEach(keep);
  ask();
}

export const unsavedOf = (subject: string): readonly Unsaved[] => unsaved.get(subject) ?? NONE;
export const onUnsaved = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function holdUnsaved(subject: string, file: PickedFile, why: string): void {
  const { name, sha256 } = file;
  const was = unsavedOf(subject).find((u) => u.sha256 === sha256);
  unsaved.set(subject, [...unsavedOf(subject).filter((u) => u !== was), { file, name, sha256, why, tries: (was?.tries ?? 0) + 1 }]);
  keep(subject);
}

/** Being saved again: still held, and not to be asked for twice. */
export function tryUnsaved(subject: string, sha256: string): void {
  unsaved.set(subject, unsavedOf(subject).map((u) => (u.sha256 === sha256 ? { ...u, trying: true } : u)));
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

/** A note has become this task, whose id says nothing of it. A task's note is known by its own. */
export function followUnsaved(from: string, to: string): void {
  for (const [one, other] of [[from, to], [to, from]] as const) became.set(one, (became.get(one) ?? new Set()).add(other));
  listeners.forEach((listener) => listener());
}

const NOTE = noteId('');
/** All it may have become or been, the nearest first, however often it went between a note and a task. */
function others(subject: string): string[] {
  const found = new Set([subject]);
  for (const id of found) for (const next of [...(became.get(id) ?? []), id.startsWith(NOTE) ? id.slice(NOTE.length) : noteId(id)]) found.add(next);
  return [...found].slice(1);
}
/** The tasks and notes to look for: those with something held, and what each may have become. */
const wanted = () => JSON.stringify([...unsaved.keys()].flatMap((subject) => [subject, ...others(subject)]));

/**
 * In the shell, as the app opens and after any change: what's held for a task or note goes with it when it becomes the
 * other, is let go of once it's deleted, and is back with Undo.
 */
export function useHeldFiles(): void {
  const ids = useSyncExternalStore(onUnsaved, wanted);
  const found = useQuery(
    async (sql) => ({
      asked: new Set(JSON.parse(ids) as string[]),
      rows: new Map(
        (ids === '[]' ? [] : await sql.all<{ id: string; gone: number }>("SELECT id, json_extract(data, '$.deleted_at') IS NOT NULL AS gone FROM records WHERE id IN (SELECT value FROM json_each(:ids))", { ids })).map(
          ({ id, gone }) => [id, !gone] as const,
        ),
      ),
    }),
    [ids],
  ).data;
  useEffect(() => {
    if (!found) return;
    for (const subject of [...unsaved.keys()].filter((id) => found.asked.has(id))) {
      const live = found.rows.get(subject);
      const next = others(subject).find((id) => found.rows.get(id));
      if (live) {
        if (away.delete(subject)) keep(subject);
      } else if (next !== undefined) {
        // One being tried again was for what it was, so it's to be tried for this.
        const files = unsavedOf(subject).map(({ trying: _, ...file }) => file);
        unsaved.delete(subject);
        away.delete(subject);
        unsaved.set(next, [...unsavedOf(next).filter((u) => !files.some((f) => f.sha256 === u.sha256)), ...files]);
        keep(subject);
        keep(next);
      } else if (live === undefined) {
        // No record at all, as once it has expired, and Undo has nothing to bring back.
        unsaved.delete(subject);
        away.delete(subject);
        keep(subject);
      } else if (!away.has(subject)) {
        away.add(subject);
        keep(subject);
      }
    }
  }, [found]);
}

/** A file as Capture's draft keeps it: a link whole, and any other without its bytes, unless the device's store has them. */
export type KeptFile = Link | (Omit<PickedFile, 'bytes'> & { bytes?: string });

/** Holds what Capture has, and answers what its draft keeps of each. */
export function holdInCapture(files: readonly NewAttachment[]): KeptFile[] {
  const kept = files.map((file): KeptFile => {
    if (file.kind === 'link') return file;
    const { bytes, ...named } = file;
    if (typeof bytes === 'string') return { ...named, bytes };
    inCapture.set(file.sha256, bytes);
    return named;
  });
  ask();
  return kept;
}

/** Lets go of any that no draft has now. */
export function holdOnlyInCapture(kept: readonly KeptFile[]): void {
  const left = new Set(kept.map((file) => (file.kind === 'link' ? '' : file.sha256)));
  for (const sha256 of inCapture.keys()) if (!left.has(sha256)) inCapture.delete(sha256);
  ask();
}

/** A draft's files as they were, and those of which only the name is left, once the page has loaded again. */
export function fromCapture(kept: unknown): { files: NewAttachment[]; missing: KeptFile[] } {
  const files: NewAttachment[] = [];
  const missing: KeptFile[] = [];
  for (const entry of Array.isArray(kept) ? (kept as unknown[]) : []) {
    const { kind, name, url, size, type, sha256, bytes } = (entry ?? {}) as Record<string, unknown>;
    if (typeof name !== 'string') continue;
    if (kind === 'link' && typeof url === 'string') files.push({ kind, name, url });
    if ((kind !== 'photo' && kind !== 'file') || typeof size !== 'number' || typeof type !== 'string' || typeof sha256 !== 'string') continue;
    const named = { kind, name, size, type, sha256 } as const;
    const held = typeof bytes === 'string' ? bytes : inCapture.get(sha256);
    if (held) files.push({ ...named, bytes: held });
    else missing.push(named);
  }
  return { files, missing };
}
