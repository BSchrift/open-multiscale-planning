// What a file someone attaches is: the types the server takes (config/protocol.yaml), each with the words and icon its
// row shows and the endings its name may have. A file's type comes from its first bytes, with its name choosing only
// between types whose bytes look alike, so a page named .pdf isn't taken for one.

import { clampText } from './captureTitle';

export interface FileType {
  label: string;
  icon: 'file-pdf' | 'file-text' | 'file-sheet' | 'file-slides' | 'photo';
  /** Without the dot, the usual one first. */
  endings: readonly string[];
}

const doc = { label: 'Document', icon: 'file-text' } as const;
const sheet = { label: 'Spreadsheet', icon: 'file-sheet' } as const;
const slides = { label: 'Presentation', icon: 'file-slides' } as const;
const text = { label: 'Text', icon: 'file-text' } as const;
const image = { label: 'Image', icon: 'photo' } as const;

export const FILE_TYPES: Readonly<Record<string, FileType>> = {
  'image/jpeg': { ...image, endings: ['jpg', 'jpeg'] },
  'image/png': { ...image, endings: ['png'] },
  'image/gif': { ...image, endings: ['gif'] },
  'image/webp': { ...image, endings: ['webp'] },
  'image/heic': { ...image, endings: ['heic', 'heif'] },
  'application/pdf': { label: 'PDF', icon: 'file-pdf', endings: ['pdf'] },
  'text/plain': { ...text, endings: ['txt'] },
  'text/csv': { ...sheet, endings: ['csv'] },
  'text/markdown': { ...text, endings: ['md', 'markdown'] },
  'application/rtf': { ...doc, endings: ['rtf'] },
  'application/msword': { ...doc, endings: ['doc'] },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ...doc, endings: ['docx'] },
  'application/vnd.ms-excel': { ...sheet, endings: ['xls'] },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ...sheet, endings: ['xlsx'] },
  'application/vnd.ms-powerpoint': { ...slides, endings: ['ppt'] },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { ...slides, endings: ['pptx'] },
  'application/vnd.oasis.opendocument.text': { ...doc, endings: ['odt'] },
  'application/vnd.oasis.opendocument.spreadsheet': { ...sheet, endings: ['ods'] },
  'application/vnd.oasis.opendocument.presentation': { ...slides, endings: ['odp'] },
};

const TYPES = Object.entries(FILE_TYPES);

/** What the system's file picker offers: the types and their endings, since systems differ in which they know. */
export const FILE_ACCEPT = TYPES.filter(([type]) => !type.startsWith('image/'))
  .flatMap(([type, { endings }]) => [type, ...endings.map((e) => `.${e}`)])
  .join(',');

/** How much of a file fileType needs. */
export const HEAD_BYTES = 65_536;

const endingOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';

/** Types whose files all start the same, so the name says which. */
const ZIPPED = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'];
const OLD_OFFICE = ['doc', 'xls', 'ppt'];
const PLAIN = ['txt', 'csv', 'md', 'markdown'];

/** A file's type, from its name and its first bytes, or null for one that can't be attached. */
export function fileType(name: string, head: Uint8Array): string | null {
  const start = String.fromCharCode(...head.subarray(0, 1024));
  const ending = endingOf(name);
  const named = (endings: readonly string[]) => (endings.includes(ending) ? (TYPES.find(([, t]) => t.endings.includes(ending))?.[0] ?? null) : null);
  if (start.startsWith('%PDF-') || (ending === 'pdf' && start.includes('%PDF-'))) return 'application/pdf';
  if (start.startsWith('{\\rtf')) return 'application/rtf';
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (/^GIF8[79]a/.test(start)) return 'image/gif';
  if (/^RIFF[^]{4}WEBP/.test(start)) return 'image/webp';
  if (/^[^]{4}ftyp(hei[cx]|hev[cx]|mif1|msf1)/.test(start)) return 'image/heic';
  if (start.startsWith('PK\x03\x04')) return named(ZIPPED);
  if (start.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return named(OLD_OFFICE);
  // Text has no zero bytes, except as UTF-16, which starts by saying so.
  if (head.includes(0) && !/^(\xff\xfe|\xfe\xff)/.test(start)) return null;
  return named(PLAIN);
}

const MAX_NAME = 200;

/**
 * A file's name as it's shown and saved: one line, with nothing that could leave its folder or show its letters in
 * another order, ending as its type does, so what opens it is what its type says.
 */
export function fileName(name: string, type: string): string {
  const clean = name
    .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, '')
    .replace(/[/\\:]/g, '-')
    .replace(/^[.\s]+/, '')
    .trimEnd();
  const endings = FILE_TYPES[type]?.endings ?? [];
  const kept = endings.find((e) => clean.toLowerCase().endsWith(`.${e}`));
  const ending = kept ? clean.slice(-kept.length - 1) : endings[0] ? `.${endings[0]}` : '';
  const base = clampText(kept ? clean.slice(0, -ending.length) : clean, MAX_NAME - ending.length);
  return `${base || 'File'}${ending}`;
}
