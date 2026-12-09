// Tags: words on a task or a note, such as errands, kept on the record itself as a list. Nothing else stores a tag: the
// tag list and its counts are read from the records (queries.tagList), so a tag goes when its last record does. The
// one stored addition is a colour someone picks for a tag, in settings.tag_colours, which goes with its tag.
//
// The server takes up to protocol.records.maxTags tags of maxTagChars characters and checks no characters, so a later
// app can widen the limits or the format without a server release. This app writes fewer and narrower ones, and keeps
// whatever a later app stored that it wouldn't write.

import { folded } from './memos';
import type { PlanChange } from './plan';
import { getRecord } from './records';
import type { Writer } from './records';
import type { Fields, Settings } from './types';

/** The most tags the app puts on one item. */
export const MAX_TAGS = 10;
/** The longest tag the app writes, in code points, as the server counts them. */
export const MAX_TAG_CHARS = 32;

const TAG = /^\p{L}[\p{L}\p{N}\p{M}_-]*$/u;

/**
 * A tag in its one form, or null if it isn't one: without a leading #, lowercase, then composed, so #Errands and
 * errands are one tag, and the tag compares as a string everywhere. Lowercase comes first, since some capitals lowercase
 * to a letter and a mark. Accents are kept: café and cafe are two tags. A letter first, then letters, digits, marks, -
 * and _, so #2fa and #42 stay text.
 */
export function normalTag(text: string): string | null {
  const tag = text.trim().replace(/^#/, '').toLowerCase().normalize('NFC');
  return TAG.test(tag) && [...tag].length <= MAX_TAG_CHARS ? tag : null;
}

/**
 * The tags on a record as stored, for showing and matching. Only a list is tags: anything else, such as an encrypted
 * space's ciphertext as an app from before spaces reads it, is none, so no tag ever matches part of a string. Each
 * string is kept as it is, so a tag in a later app's wider format still shows, filters and survives.
 */
export function tagsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : [];
}

/** What setTags changes: tags to add, in order, and tags to remove, as stored or as typed. */
export interface TagChange {
  add?: readonly string[];
  remove?: readonly string[];
}

/**
 * Changes a task's or a note's tags, the way the app writes them, and returns the exact reverse for Undo. Each tag
 * added goes on in its one form, once, at the end; one that isn't a tag, or would take the list past MAX_TAGS, is
 * refused. Only what's named is removed: everything else stored stays as it is, even what a later app wrote that this
 * one wouldn't, such as a wider format or more than MAX_TAGS. None is null, never an empty list. A record whose tags
 * aren't a list, such as an encrypted space's, is refused, since writing over it would lose what this app can't read.
 */
export async function setTags(w: Writer, type: 'task' | 'memo', id: string, change: TagChange): Promise<PlanChange> {
  const stored: unknown = (await getRecord(w.sql, type, id))?.tags ?? [];
  if (!Array.isArray(stored)) throw new Error(`The tags on ${type} ${id} can't be read here`);
  const removed = new Set<unknown>((change.remove ?? []).flatMap((tag) => [tag, normalTag(tag) ?? tag]));
  const tags: unknown[] = stored.filter((tag) => !removed.has(tag));
  for (const text of change.add ?? []) {
    const tag = normalTag(text);
    if (!tag) throw new Error('Not a tag');
    if (tags.includes(tag)) continue;
    if (tags.length >= MAX_TAGS) throw new Error(`${MAX_TAGS} tags is the most`);
    tags.push(tag);
  }
  const fields = { tags: tags.length ? (tags as string[]) : null } satisfies Fields<'task' | 'memo'>;
  return { writes: [{ type, id, fields: await w.set(type, id, fields) }] };
}

/** The eight tag colours. Never reordered or shortened once shipped, since a tag's automatic colour is its index here. */
export const TAG_COLOURS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const;
export type TagColour = (typeof TAG_COLOURS)[number];

/**
 * The colour a tag's name gives it, the same on every device and app version: FNV-1a (32-bit) over the UTF-8 bytes of
 * its one form, modulo the eight colours.
 */
export function tagColour(name: string): TagColour {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(normalTag(name) ?? name)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return TAG_COLOURS[hash % TAG_COLOURS.length]!;
}

/**
 * A tag's colour: the one picked for it in settings when that is one of the eight, else its name's. A colour from a
 * later app with more of them shows as the name's, and stays stored.
 */
export function colourOf(name: string, settings: Pick<Settings, 'tag_colours'>): TagColour {
  const picked = settings.tag_colours && typeof settings.tag_colours === 'object' ? (settings.tag_colours as Record<string, unknown>)[name] : null;
  return TAG_COLOURS.find((colour) => colour === picked) ?? tagColour(name);
}

/** What the tag filter shows: the items with any of its tags, or with every one. */
export interface TagFilter {
  tags: string[];
  match: 'any' | 'all';
}

/** Whether an item with these tags shows under the filter. With no tag chosen, every item does. */
export function matchesFilter(itemTags: readonly string[], filter: TagFilter | null): boolean {
  if (!filter?.tags.length) return true;
  const has = (tag: string) => itemTags.includes(tag);
  return filter.match === 'all' ? filter.tags.every(has) : filter.tags.some(has);
}

/**
 * The tags a row shows under the filter. The chosen ones are left out when every row shown has them, with one tag or
 * under All, since they're why the row is there; under Any they stay, so you can see which one matched.
 */
export function tagsShown(itemTags: readonly string[], filter: TagFilter | null): readonly string[] {
  if (!filter?.tags.length || (filter.match === 'any' && filter.tags.length > 1)) return itemTags;
  return itemTags.filter((tag) => !filter.tags.includes(tag));
}

/** How many of a screen's items have each tag: the filter's picker says "3 here". */
export function hereCounts(items: Iterable<readonly string[]>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tags of items) for (const tag of new Set(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return counts;
}

/**
 * The tags that have what's typed, ignoring case, accents and a leading #, so cafe offers café: those starting with it
 * first, then by how many items have them. Nothing typed offers every tag, by how many items have it.
 */
export function suggestTags<T extends { tag: string; n: number }>(typed: string, list: readonly T[]): T[] {
  const q = folded(typed.trim().replace(/^[#＃]/, ''));
  const starts = (t: T) => (folded(t.tag).startsWith(q) ? 0 : 1);
  return list
    .filter((t) => folded(t.tag).includes(q))
    .sort((a, b) => starts(a) - starts(b) || b.n - a.n || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
}

// A # (or a full-width ＃, as Japanese and Chinese keyboards type it) at the start of a word, then a letter.
const TAG_WORD = /(^|\s)([#＃]\p{L}[\p{L}\p{N}\p{M}_-]*)/gu;

/**
 * Where each tag word is in a line of text, as [start, end) with its tag: a # at the start of the line or after a space,
 * a letter, then letters, digits, marks, - and _, ending at a space or other punctuation. So C#, issue#3 and a link's
 * #top aren't tag words, nor #42, nor a word too long to be a tag. Whether a word becomes a tag is the caller's.
 */
export function tagWords(text: string): { start: number; end: number; tag: string }[] {
  return [...text.matchAll(TAG_WORD)].flatMap((m) => {
    const tag = normalTag(m[2]!.slice(1));
    const start = m.index + m[1]!.length;
    return tag ? [{ start, end: start + m[2]!.length, tag }] : [];
  });
}
