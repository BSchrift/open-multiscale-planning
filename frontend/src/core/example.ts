// Example project: a row in the first menu of places to put something, for somebody with no project yet, so the menu shows
// where theirs will be. It isn't a record until it's chosen for something. Then it's made in the change that puts the
// thing in it, and it's a project like any other.

import type { Clock } from './clock';
import { today } from './dates';
import type { Sql } from './db';
import type { PlanChange, ProjectPlan, RecordWrite } from './plan';
import { getRecord, listRecords, newId } from './records';
import type { Writer } from './records';
import type { LocalDate } from './types';
import { wouldOrphan } from './undo';

const PREFIX = 'example-';
const TITLE = 'Example project';
export const isExample = (id: string) => id.startsWith(PREFIX);

/**
 * The id it has if it's made, one for as long as the app is open. Never the same on two devices: making it or taking it
 * back on one would then write over the other's, whatever that's become by the time they sync.
 */
let id: string | undefined;

/** As it would be if it were made today. */
export function exampleProject(clock: Clock, end: LocalDate): ProjectPlan {
  const on = today(clock);
  id ??= `${PREFIX}${newId(clock)}`;
  return { project: { id, objective_id: null, title: TITLE, state: 'active', start: on, end, added_on: on }, milestones: [], tasks: [] };
}

/**
 * Makes it, in the caller's change, whether or not it was made and taken back before. One that's here by now, as from
 * another device, is used as it is, whatever it's called. Returns the project, and whether this made it.
 */
export async function makeExample(w: Writer, { project }: ProjectPlan): Promise<{ id: string; title: string; made: boolean }> {
  const here = (await listRecords(w.sql, 'project')).find((p) => isExample(p.id) && (p.state === 'active' || p.state === 'paused'));
  if (here) return { id: here.id, title: here.title, made: false };
  const { id: own, ...fields } = project;
  await w.create('project', { ...fields, deleted_at: null }, own);
  return { id: own, title: project.title, made: true };
}

/**
 * What Undo writes of one this made. With its title, so where it has been renamed since, the undo history sees it isn't as it
 * was left, and refuses, as it does where anything else is in it by then (undo.ts).
 */
export const unmakeExample = (id: string, at: string): RecordWrite => ({ type: 'project', id, fields: { title: TITLE, deleted_at: at } });

/** For an Undo of one thing on its own: the project's left where it's somebody's own by now, and the rest is undone. */
export async function sparingExample(sql: Sql, reverse: PlanChange): Promise<PlanChange> {
  const taken = reverse.writes.find((w) => isExample(w.id) && w.fields.deleted_at);
  if (!taken || ((await getRecord(sql, 'project', taken.id))?.title === TITLE && !(await wouldOrphan(sql, reverse.writes)))) return reverse;
  return { writes: reverse.writes.filter((w) => w !== taken) };
}
