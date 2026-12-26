// What a project's page and a goal's own tasks' show, read in one query: goals, projects with their milestones and tasks,
// what statuses need (settings and away dates), and the tag list's names, for the tag filter.

import type { Sql } from '../../../core/db';
import { backlogTouches } from '../../../core/backlog';
import { gatherBacklogs, gatherPlans } from '../../../core/plan';
import type { ProjectPlan } from '../../../core/plan';
import { cachedTagList, projectTasks } from '../../../core/queries';
import { getSettings, listRecords } from '../../../core/records';
import type { AwayPeriod, Objective, Settings } from '../../../core/types';

export interface GoalPagesData {
  objectives: Objective[];
  /** Every project. Finished and dropped ones carry no tasks. */
  plans: ProjectPlan[];
  /** Each goal's backlog, its tasks in arrival order. */
  backlogs: ProjectPlan[];
  /** When each open backlog task was last touched, in epoch ms, by task id. */
  touches: Record<string, number>;
  settings: Settings;
  away: AwayPeriod[];
  /** Every tag's name. */
  known: string[];
}

export async function loadGoalPages(sql: Sql): Promise<GoalPagesData> {
  const [objectives, projects, milestones, tasks, settings, away, touches, tags] = await Promise.all([
    listRecords(sql, 'objective'),
    listRecords(sql, 'project'),
    listRecords(sql, 'milestone'),
    projectTasks(sql),
    getSettings(sql),
    listRecords(sql, 'away_period'),
    backlogTouches(sql),
    cachedTagList(sql),
  ]);
  return {
    objectives,
    plans: gatherPlans(projects, milestones, tasks),
    backlogs: gatherBacklogs(projects, milestones, tasks),
    touches,
    settings,
    away,
    known: tags.map((t) => t.tag),
  };
}
