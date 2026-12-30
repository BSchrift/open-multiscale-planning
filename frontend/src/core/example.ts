// Example project: a row in the first menu of places to put something, for somebody with no project yet, so the menu shows
// where theirs will be. It isn't a record until it's chosen for something. Then it's made in the change that puts the
// thing in it, and it's a project like any other.

import type { Clock } from './clock';
import { today } from './dates';
import type { ProjectPlan } from './plan';
import { listRecords, newId } from './records';
import type { Writer } from './records';
import type { LocalDate } from './types';

const PREFIX = 'example-';
export const EXAMPLE_TITLE = 'Example project';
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
  return { project: { id, objective_id: null, title: EXAMPLE_TITLE, state: 'active', start: on, end, added_on: on }, milestones: [], tasks: [] };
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
