// Example project: a row in the first menu of places to put something, for somebody with no project yet, so the menu shows
// where theirs will be. It isn't a record until it's chosen for something. Then it's made in the change that puts the
// thing in it, and it's a project like any other.

import type { ProjectPlan } from './plan';
import type { Writer } from './records';
import type { Fields, LocalDate } from './types';

/** One id, so two devices that choose it make one project. */
export const EXAMPLE_ID = 'example';

/** As it would be if it were made today. */
export const exampleProject = (on: LocalDate, end: LocalDate): ProjectPlan => ({
  project: { id: EXAMPLE_ID, objective_id: null, title: 'Example project', state: 'active', start: on, end, added_on: on },
  milestones: [],
  tasks: [],
});

/** Makes it, in the caller's change, whether or not it was made and taken back before. Returns what Undo writes. */
export async function makeExample(w: Writer, { project }: ProjectPlan, at: string): Promise<{ type: 'project'; id: string; fields: Fields<'project'> }> {
  const { id, ...fields } = project;
  await w.create('project', { ...fields, deleted_at: null }, id);
  return { type: 'project', id, fields: { deleted_at: at } };
}
