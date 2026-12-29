// When a project is, in a word or two after its name, wherever one is picked from a list or found by a search, so two
// with names alike can be told apart: This stretch, by the rule Plan and its goal's page list it by, else Next stretch,
// else the day it starts, or ends once it has started. Paused says so instead.

import { isBacklog } from './backlog';
import type { Clock } from './clock';
import { formatDate, today } from './dates';
import type { Sql } from './db';
import { currentStretch, gatherPlans, inStretch, lateMilestone, nextStretch, plannedIds } from './plan';
import type { PlanContext, ProjectPlan, Stretch } from './plan';
import { projectMilestones, tasksOfProject } from './queries';
import { getSettings, listRecords } from './records';

/** `planning` is the stretch being planned, which This stretch then means. */
export function projectWhen(plan: ProjectPlan, ctx: PlanContext, planning?: Stretch): string {
  const { project } = plan;
  const { settings } = ctx;
  const on = today(ctx.clock);
  if (project.state === 'paused') return 'Paused';
  if (planning) {
    if (plannedIds(plan, planning).length) return 'This stretch';
  } else {
    const cur = currentStretch(settings, on);
    if (cur && inStretch(plan, cur, project.start <= on && !!lateMilestone(plan, ctx))) return 'This stretch';
    // Someone who plans in no stretches has no next one either.
    const ahead = settings.plan_cadence || settings.plan_stretch.one_offs?.some((o) => o.start > on);
    if (ahead && inStretch(plan, nextStretch(settings, on), false)) return 'Next stretch';
  }
  return project.start > on ? `Starts ${formatDate(project.start)}` : `${project.end < on ? 'Ended' : 'Ends'} ${formatDate(project.end)}`;
}

/** When each project still going is, by its id. */
export async function projectWhens(sql: Sql, clock: Clock, planning?: Stretch): Promise<ReadonlyMap<string, string>> {
  const [projects, milestones, settings] = await Promise.all([listRecords(sql, 'project'), projectMilestones(sql), getSettings(sql)]);
  const ctx = { settings, clock };
  // One with no dates, which only another app could write, goes without, rather than taking every other's with it.
  const going = projects.filter((p) => !isBacklog(p) && (p.state === 'paused' || (p.state === 'active' && p.start && p.end)));
  return new Map(
    await Promise.all(
      gatherPlans(going, milestones, []).map(async (plan): Promise<[string, string]> => {
        // Only a milestone past its date needs the tasks, which reach it when they're all done.
        const { id } = plan.project;
        return [id, projectWhen(lateMilestone(plan, ctx) ? { ...plan, tasks: (await tasksOfProject(sql, id)).filter((t) => !t.deleted_at) } : plan, ctx, planning)];
      }),
    ),
  );
}
