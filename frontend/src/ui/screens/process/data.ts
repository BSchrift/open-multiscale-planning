// What Process reads: the Inbox, every project it can add to under its goal, each goal's backlog, and what a new home
// needs.

import type { Clock } from '../../../core/clock';
import { addMonths, today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { currentStretch, gatherBacklogs, gatherPlans, plannedIds } from '../../../core/plan';
import { backlogId } from '../../../core/backlog';
import { projectWhen } from '../../../core/projectWhen';
import type { ProjectPlan, Stretch } from '../../../core/plan';
import { inboxTasks, projectTasks } from '../../../core/queries';
import type { InboxRow } from '../../../core/queries';
import { exampleProject } from '../../../core/example';
import { getSettings, listRecords } from '../../../core/records';
import type { LocalDate, Objective, Settings } from '../../../core/types';

export interface Destination {
  plan: ProjectPlan;
  title: string;
  goal: string | null;
  /** When it is, such as This stretch. */
  when: string;
  /** Example project before it's chosen for something: putting the first thing in it makes it (core/example.ts). */
  unmade?: boolean;
}

/** Projects under one heading in the picker: a goal, no goal, or the stretch being planned. */
export interface PickGroup {
  /** None over Example project, which is on its own. */
  label: string;
  dests: Destination[];
}

/** The heading of the projects in the stretch being planned. */
export const IN_STRETCH = 'In this stretch';

export interface ProcessData {
  inbox: InboxRow[];
  /** Every active or paused project under its goal, in added order. Planning a stretch, its own come first. */
  groups: PickGroup[];
  /** Goals a new project or practice can go under. */
  goals: Objective[];
  /** Each active goal, in its order, with how many open tasks its backlog holds. */
  backlogs: { id: string; title: string; open: number }[];
  /** Where a new project ends: with the stretch being planned, else the one under way, else in three months. */
  end: LocalDate;
  /** For a milestone's date, when it has none of its own, and a tag's colour. */
  settings: Settings;
}

/** `example` offers Example project to somebody with no project, as the first tutorial does. */
export async function loadProcess(sql: Sql, clock: Clock, stretch?: Stretch, example = false): Promise<ProcessData> {
  const [inbox, projects, milestones, tasks, settings, objectives] = await Promise.all([
    inboxTasks(sql),
    listRecords(sql, 'project'),
    listRecords(sql, 'milestone'),
    projectTasks(sql),
    getSettings(sql),
    listRecords(sql, 'objective'),
  ]);
  const on = today(clock);
  const end = stretch?.end ?? currentStretch(settings, on)?.end ?? addMonths(on, 3);
  const unmade = example && !projects.length ? exampleProject(clock, end) : null;
  const dests: Destination[] = unmade ? [{ plan: unmade, title: unmade.project.title, goal: null, when: '', unmade: true }] : gatherPlans(projects, milestones, tasks)
    .filter((plan) => plan.project.state === 'active' || plan.project.state === 'paused')
    .map((plan) => ({ plan, title: plan.project.title, goal: objectives.find((o) => o.id === plan.project.objective_id)?.title ?? null, when: projectWhen(plan, { settings, clock }, stretch) }));
  // A project in the stretch being planned comes first, even before it starts.
  const planned = stretch ? dests.filter((d) => d.plan.project.state === 'active' && plannedIds(d.plan, stretch).length > 0) : [];
  const rest = dests.filter((d) => !planned.includes(d));
  const groups: PickGroup[] = [
    { label: IN_STRETCH, dests: planned },
    ...objectives.map((o) => ({ label: o.title, dests: rest.filter((d) => d.plan.project.objective_id === o.id) })),
    { label: unmade ? '' : 'No goal', dests: rest.filter((d) => !objectives.some((o) => o.id === d.plan.project.objective_id)) },
  ].filter((g) => g.dests.length > 0);
  const held = gatherBacklogs(projects, milestones, tasks);
  const live = objectives.filter((o) => o.state !== 'archived');
  live.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
  const backlogs = live.map((o) => ({
    id: o.id,
    title: o.title,
    open: held.find((b) => b.project.id === backlogId(o.id))?.tasks.filter((t) => !t.done_at && !t.cancelled_at).length ?? 0,
  }));
  return {
    // The card reads an item's dates from its record. Left on the rows, a date set on the card would change them a moment
    // before the record shows it, and that render would put focus where the date's chip isn't drawn yet.
    inbox: inbox.map((i) => ({ ...i, schedule: null, deadline: null, time: null, between_from: null, between_to: null, planned_for: null })),
    groups,
    goals: objectives,
    backlogs,
    settings,
    end,
  };
}
