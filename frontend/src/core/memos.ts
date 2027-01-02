// Notes: things to look up or remember, never to do. `memo` in code, since a task's notes field is its description. A
// note comes from an Inbox item, saved as one in Process, or from Add note, on a project's page or in Notes, and goes
// back to the Inbox to become a task. Each action here is one change that returns its exact reverse, for Undo, and cuts
// what it writes to what the server takes.
//
// An Inbox item saved as a note is deleted, not finished: released apps name what an item became from a fixed list, and
// list a finished one as work done. They store the note and its attachments and show neither.

import type { Clock } from './clock';
import type { Sql } from './db';
import { nowInstant, today } from './dates';
import { clampText, MAX_TITLE } from './captureTitle';
import { MAX_NOTES } from './notes';
import { applyPlanChange } from './plan';
import type { PlanChange, RecordWrite } from './plan';
import { getRecord, noteId } from './records';
import type { Writer } from './records';
import { closeTask } from './tasks';
import type { Fields, MemoHome } from './types';
import { recorded } from './undo';
import type { Recorded } from './undo';

export { clampText, noteId };

const clampBody = (body: string | null | undefined) => (body ? clampText(body, MAX_NOTES) : null);

/** What a note's popup edits. */
export interface NoteEdit {
  title?: string;
  body?: string | null;
  home?: MemoHome | null;
  show_on?: string | null;
}

/** A note's fields as edited, its title and body cut to what the server takes. */
function clamped(fields: NoteEdit): Fields<'memo'> {
  return {
    ...(fields.title !== undefined ? { title: clampText(fields.title, MAX_TITLE) } : {}),
    ...(fields.body !== undefined ? { body: clampBody(fields.body) } : {}),
    ...(fields.home !== undefined ? { home: fields.home } : {}),
    ...(fields.show_on !== undefined ? { show_on: fields.show_on } : {}),
  };
}

/** Writes a note that may be here already, and returns the write that puts it back: deleted if it's new. */
async function put(w: Writer, id: string, fields: Fields<'memo'>, clock: Clock): Promise<RecordWrite> {
  if (await getRecord(w.sql, 'memo', id)) return { type: 'memo', id, fields: await w.set('memo', id, fields) };
  await w.create('memo', fields, id);
  return { type: 'memo', id, fields: { deleted_at: nowInstant(clock) } };
}

/** Moves the live attachments on a task or a note to the other, as writes for applyPlanChange. */
async function moveAttachments(w: Writer, from: { task_id: string } | { memo_id: string }, to: Fields<'attachment'>): Promise<RecordWrite[]> {
  const [field, owner] = 'task_id' in from ? ['task_id', from.task_id] : ['memo_id', from.memo_id];
  const rows = await w.sql.all<{ id: string }>(`SELECT id FROM attachment WHERE ${field} = :owner AND deleted_at IS NULL ORDER BY id`, { owner });
  return rows.map(({ id }) => ({ type: 'attachment', id, fields: to }));
}

/**
 * Saves an Inbox item as a note, in one change: a note with its title, description and tags, its attachments moved onto
 * the note, and the item deleted as Delete does. Every block it holds that wasn't started comes off the calendar, earlier
 * today's too, since a note is never timed; one worked on stays as time worked. Returns the exact reverse.
 */
export async function saveAsNote(w: Writer, taskId: string, clock: Clock, home: MemoHome | null = null): Promise<PlanChange> {
  const task = await getRecord(w.sql, 'task', taskId);
  if (!task) throw new Error(`No task ${taskId}`);
  const id = noteId(taskId);
  // The attachments first, so the item's delete has none left to pass its expiry on to.
  const moved = await applyPlanChange(w, { writes: await moveAttachments(w, { task_id: taskId }, { memo_id: id, task_id: null }) });
  const closed = await closeTask(w, taskId, 'deleted', clock);
  const past = await w.sql.all<{ id: string }>(
    'SELECT id FROM time_block WHERE task_id = :id AND started_at IS NULL AND cancelled IS NOT 1 AND deleted_at IS NULL',
    { id: taskId },
  );
  const freed = await applyPlanChange(w, { writes: past.map((b): RecordWrite => ({ type: 'time_block', id: b.id, fields: { cancelled: true } })) });
  // Tags as they are, null included: the note may be here from an earlier save, and put writes into it.
  const fields = { ...clamped({ title: task.title, body: task.notes ?? null }), tags: task.tags ?? null, saved_on: today(clock), home, deleted_at: null };
  const made = await put(w, id, fields, clock);
  return { writes: [made, ...freed.writes, ...closed.writes, ...moved.writes] };
}

/**
 * Writes a new note, as Add note does, on a project's page and in Notes. Returns its id and the reverse, which deletes it
 * and takes its saved day too, so it isn't among the notes deleted from their popup, which can be restored.
 */
export async function addNote(w: Writer, fields: NoteEdit & { title: string }, clock: Clock): Promise<{ id: string; reverse: PlanChange }> {
  const id = await w.create('memo', { ...clamped(fields), saved_on: today(clock) });
  return { id, reverse: { writes: [{ type: 'memo', id, fields: { deleted_at: nowInstant(clock), saved_on: null } }] } };
}

/** A new note's Undo, which is refused once anything in the note has changed, as on another device. */
export const recordedNote = (sql: Sql, { id, reverse }: { id: string; reverse: PlanChange }): Promise<Recorded> =>
  recorded(sql, reverse, [{ type: 'memo', id, fields: { title: null, body: null, tags: null, home: null, show_on: null } }]);

/** Saves a note as edited in its popup, its title and description cut to what the server takes. Returns the exact reverse. */
export async function editNote(w: Writer, id: string, fields: NoteEdit): Promise<PlanChange> {
  return applyPlanChange(w, { writes: [{ type: 'memo', id, fields: clamped(fields) }] });
}

/**
 * Makes a note an Inbox item again, with its title and description as edited, its tags and its attachments, in one
 * change that deletes the note. Returns the new item and the exact reverse.
 */
export async function toTask(w: Writer, id: string, fields: { title: string; body: string | null }, clock: Clock): Promise<{ taskId: string; reverse: PlanChange }> {
  const tags = (await getRecord(w.sql, 'memo', id))?.tags ?? null;
  const taskId = await w.create('task', { kind: 'inbox', title: clampText(fields.title, MAX_TITLE), notes: clampBody(fields.body), ...(tags ? { tags } : {}) });
  const reverse = await applyPlanChange(w, {
    writes: [...(await moveAttachments(w, { memo_id: id }, { task_id: taskId, memo_id: null })), { type: 'memo', id, fields: { deleted_at: nowInstant(clock) } }],
  });
  return { taskId, reverse: { writes: [...reverse.writes, { type: 'task', id: taskId, fields: { deleted_at: nowInstant(clock) } }] } };
}

/**
 * Deletes a note and its attachments in one change, with one time, so a restore knows which went with it. They expire
 * on their own deletes, which every app counts alike. One with no saved day gets today's, so it's there to restore
 * (queries.deletedNotes). Returns the exact reverse.
 */
export async function deleteNote(w: Writer, id: string, clock: Clock): Promise<PlanChange> {
  const deleted_at = nowInstant(clock);
  return applyPlanChange(w, { writes: [...(await moveAttachments(w, { memo_id: id }, { deleted_at })), { type: 'memo', id, fields: { deleted_at, ...((await getRecord(w.sql, 'memo', id))?.saved_on ? {} : { saved_on: today(clock) }) } }] });
}

/** Brings back a deleted note, with the attachments deleted with it. Returns the exact reverse. */
export async function restore(w: Writer, id: string): Promise<PlanChange> {
  const memo = await getRecord(w.sql, 'memo', id);
  if (!memo?.deleted_at) return { writes: [] };
  const rows = await w.sql.all<{ id: string }>('SELECT id FROM attachment WHERE memo_id = :id AND deleted_at = :at ORDER BY id', { id, at: memo.deleted_at });
  return applyPlanChange(w, {
    writes: [...rows.map(({ id: a }): RecordWrite => ({ type: 'attachment', id: a, fields: { deleted_at: null } })), { type: 'memo', id, fields: { deleted_at: null } }],
  });
}

/** Text as search compares it, ignoring case and accents: decomposed, marks dropped and lower-cased. */
export const folded = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
