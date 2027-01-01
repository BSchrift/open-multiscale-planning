// The names of the photos and files that couldn't be saved, by the task or note they were for, kept in the page's local
// storage. Their bytes are only in the page, so once it has loaded again, as iOS can make it after the app sleeps, a name
// is all there is to say one wasn't saved.

export interface UnsavedFile {
  name: string;
  sha256: string;
}

/** What was kept, without anything in another form. */
export function readUnsaved(text: string | null): Map<string, UnsavedFile[]> {
  let kept: unknown;
  try {
    kept = JSON.parse(text ?? 'null');
  } catch {
    return new Map();
  }
  if (typeof kept !== 'object' || kept === null || Array.isArray(kept)) return new Map();
  return new Map(
    Object.entries(kept as Record<string, unknown>).flatMap(([subject, list]): [string, UnsavedFile[]][] => {
      const files = (Array.isArray(list) ? (list as (Partial<UnsavedFile> | null)[]) : []).flatMap((file) =>
        typeof file?.name === 'string' && typeof file.sha256 === 'string' ? [{ name: file.name, sha256: file.sha256 }] : [],
      );
      return files.length ? [[subject, files]] : [];
    }),
  );
}

/** As kept, or null for none. */
export function writeUnsaved(files: ReadonlyMap<string, readonly UnsavedFile[]>): string | null {
  return files.size ? JSON.stringify(Object.fromEntries([...files].map(([subject, list]) => [subject, list.map(({ name, sha256 }) => ({ name, sha256 }))]))) : null;
}
