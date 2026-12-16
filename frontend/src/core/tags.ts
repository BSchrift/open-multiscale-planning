// Tags: words on a task or a note, such as errands, kept on the record itself as a list. Nothing else stores a tag: the
// tag list and its counts are read from the records (queries.tagList), so a tag goes when its last record does. The
// one stored addition is a colour someone picks for a tag, in settings.tag_colours, which goes with its tag.
//
// The server takes up to protocol.records.maxTags tags of maxTagChars characters and checks no characters, so a later
// app can widen the limits or the format without a server release. This app writes fewer and narrower ones, and keeps
// whatever a later app stored that it wouldn't write.

import type { Clock } from './clock';
import { getMeta, META } from './db';
import type { Db } from './db';
import { folded } from './memos';
import type { PlanChange } from './plan';
import { SQL } from './queries';
import { getRecord, SETTINGS_ID, transact, updateSettings } from './records';
import type { Writer } from './records';
import type { Fields, Settings } from './types';

/** The most tags the app puts on one item. */
export const MAX_TAGS = 10;
/** The longest tag the app writes, in code points, as the server counts them. */
export const MAX_TAG_CHARS = 32;
/** The most picked tag colours the app keeps. */
export const MAX_TAG_COLOURS = 100;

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

/** What retag changed, for the toast and its Undo. */
export interface Retagged {
  /** Each task and note it changed, deleted ones included: its tags before, and as the retag left them. */
  records: { type: 'task' | 'memo'; id: string; before: unknown[]; after: string[] | null }[];
  /** The picked colours before and after, when it changed them. */
  colours: { before: Settings['tag_colours']; after: Settings['tag_colours'] } | null;
  /** How many live tasks and notes it changed, for the toast: the deleted ones it changed too aren't counted. */
  tasks: number;
  notes: number;
}

/**
 * Renames a tag on every task and note that has it, deleted ones included, since a deleted note can come back. Where an
 * item already has the new name, the two become one, which is a merge; with to null, the tag goes, which is a delete.
 * Only from changes: every other stored tag stays as it is, and a record whose tags aren't a list is skipped. All the
 * records get one clock, so when two devices rename one tag at once, the later rename wins on every record, rather than
 * each record picking its own. A picked colour moves with a rename, as does the colour the old name gave a tag with
 * none picked; a merge keeps the remaining tag's, and a delete drops it.
 */
export async function retag(w: Writer, from: string, to: string | null): Promise<Retagged> {
  const target = to === null ? null : normalTag(to);
  if (to !== null && !target) throw new Error('Not a tag');
  const names = new Set([from, normalTag(from) ?? from]);
  const done: Retagged = { records: [], colours: null, tasks: 0, notes: 0 };
  if (target !== null && names.has(target)) return done;
  const held = new Set((await w.sql.all<{ tag: string }>(SQL.heldTags)).map((r) => r.tag));
  const rows = await w.sql.all<{ id: string; type: 'task' | 'memo'; tags: string; deleted: number }>(SQL.taggedWith, { tags: JSON.stringify([...names]) });
  if (rows.length === 0) return done;
  for (const row of rows) {
    const before = JSON.parse(row.tags) as unknown[];
    const after: unknown[] = [];
    for (const tag of before) {
      const named = names.has(tag as string);
      // Only the tag changes: a null a later app stored beside it stays, as every other entry does.
      if (named && target === null) continue;
      const next = named ? target : tag;
      if (target !== null && next === target && after.includes(target)) continue;
      after.push(next);
    }
    done.records.push({ type: row.type, id: row.id, before, after: after.length ? (after as string[]) : null });
    if (!row.deleted) done[row.type === 'task' ? 'tasks' : 'notes']++;
  }
  await w.setMany(done.records.map(({ type, id, after }) => ({ type, id, fields: { tags: after } })));

  const merge = target !== null && held.has(target);
  for (const name of names) held.delete(name);
  if (target !== null) held.add(target);
  done.colours = await changeTagColours(
    w,
    (colours) => {
      // Own keys only: a name such as constructor or __proto__ would otherwise read one from Object.prototype.
      const picked = [...names].map((name) => (Object.hasOwn(colours, name) ? colours[name] : undefined)).find((colour) => colour !== undefined);
      for (const name of names) delete colours[name];
      if (target === null || merge) return;
      delete colours[target];
      const colour = picked ?? (tagColour(from) !== tagColour(target) ? tagColour(from) : undefined);
      if (colour !== undefined && Object.keys(colours).length < MAX_TAG_COLOURS) colours[target] = colour;
    },
    held,
  );
  return done;
}

/**
 * Undoes a retag: each record whose tags are still as it left them gets back what it had, all with one clock, and the
 * rest are left, so a change made since, here or on another device, stays. The colours come back the same way.
 */
export async function undoRetag(w: Writer, done: Retagged): Promise<void> {
  const ids = JSON.stringify(done.records.map((r) => r.id));
  const rows = await w.sql.all<{ id: string; kind: string | null; tags: string | null }>(
    "SELECT id, json_type(data, '$.tags') AS kind, json_extract(data, '$.tags') AS tags FROM records WHERE id IN (SELECT value FROM json_each(:ids))",
    { ids },
  );
  // As JSON, to compare with what the retag wrote: a list, or null for none. Anything else never matches.
  const now = new Map(rows.map((r) => [r.id, r.kind === 'array' ? JSON.stringify(JSON.parse(r.tags!)) : r.kind === null || r.kind === 'null' ? 'null' : undefined]));
  const back = done.records.filter((r) => now.get(r.id) === JSON.stringify(r.after));
  await w.setMany(back.map(({ type, id, before }) => ({ type, id, fields: { tags: before } })));
  if (!done.colours) return;
  const stored = (await getRecord(w.sql, 'settings', SETTINGS_ID))?.tag_colours ?? null;
  if (JSON.stringify(stored) === JSON.stringify(done.colours.after)) await updateSettings(w, { tag_colours: done.colours.before ?? null });
}

const isMap = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Changes the picked tag colours, and returns them before and after, or null when nothing changed. Any entry whose tag
 * no task or note has, deleted ones included, goes too, except during a first sync, when an item with it can still be on
 * its way. None is null. Colours stored as something other than a map, such as an encrypted space's, are left alone.
 * Refuses to take the colours past MAX_TAG_COLOURS, but never trims what a later app stored. held is the tags items
 * have, when the caller has just read them.
 */
export async function changeTagColours(w: Writer, edit: (colours: Record<string, unknown>) => void, held?: ReadonlySet<string>): Promise<Retagged['colours']> {
  const before = (await getRecord(w.sql, 'settings', SETTINGS_ID))?.tag_colours ?? null;
  if (before !== null && !isMap(before)) return null;
  const colours: Record<string, unknown> = { ...before };
  edit(colours);
  if (Object.keys(colours).length > 0 && !(await getMeta(w.sql, META.snapshot))) {
    const tags = held ?? new Set((await w.sql.all<{ tag: string }>(SQL.heldTags)).map((r) => r.tag));
    for (const tag of Object.keys(colours)) if (!tags.has(tag)) delete colours[tag];
  }
  const count = Object.keys(colours).length;
  if (count > MAX_TAG_COLOURS && count > Object.keys(before ?? {}).length) throw new Error(`${MAX_TAG_COLOURS} tag colours is the most`);
  const after = count ? (colours as Settings['tag_colours']) : null;
  if (JSON.stringify(after) === JSON.stringify(before)) return null;
  await updateSettings(w, { tag_colours: after });
  return { before, after };
}

/**
 * Picks a tag's colour, from Settings › Tags. Its name's own colour needs nothing stored, so picking that drops the
 * entry, and only colours that differ from the name's are kept.
 */
export function pickTagColour(w: Writer, tag: string, colour: TagColour): Promise<Retagged['colours']> {
  return changeTagColours(w, (colours) => {
    if (colour === tagColour(tag)) delete colours[tag];
    else colours[tag] = colour;
  });
}

/**
 * Drops the picked colour of each tag no task or note has any more. Run after a sync that pulled to the end and the
 * expiry pass after it, so no colour outlives every item with its tag. Not at launch, part way through a pull.
 */
export async function pruneTagColours(db: Db, clock: Clock): Promise<void> {
  const colours = (await getRecord(db, 'settings', SETTINGS_ID))?.tag_colours;
  if (!isMap(colours) || Object.keys(colours).length === 0) return;
  await transact(db, clock, (w) => changeTagColours(w, () => undefined));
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
