// Everything the Goals area shows, read in one query: goals, projects with their milestones and tasks, practices
// with this week's time, and what statuses need (settings and away dates). A project's page and a backlog's also read
// the tag list's names, for the tag filter; the list of goals has none.

import { weekAnalytics } from '../../../core/analytics';
import type { PracticeRow } from '../../../core/analytics';
import type { Clock } from '../../../core/clock';
import { thisWeek, weekRange } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { backlogTouches } from '../../../core/backlog';
import { gatherBacklogs, gatherPlans } from '../../../core/plan';
import type { ProjectPlan } from '../../../core/plan';
import { blocksInRange, cachedTagList, goalChanges, projectTasks } from '../../../core/queries';
import { getRecord, getSettings, listRecords, outcomeId } from '../../../core/records';
import type { AwayPeriod, BlockOutcome, Objective, Practice, Settings, TimeBlock } from '../../../core/types';

export interface GoalsData {
  objectives: Objective[];
  /** Every project. Finished and dropped ones carry no tasks, since they only show under Archived. */
  plans: ProjectPlan[];
  /** Each goal's backlog, its tasks in arrival order. */
  backlogs: ProjectPlan[];
  /** When each open backlog task was last touched, in epoch ms, by task id. */
  touches: Record<string, number>;
  practices: Practice[];
  /** This week's time against target, by practice id. */
  practiceWeek: Record<string, PracticeRow>;
  settings: Settings;
  away: AwayPeriod[];
  /** When each goal or anything under it last changed, in epoch ms, by goal id. */
  changed: Record<string, number>;
  /** Every tag's name, read only for a project's page or a backlog's. */
  known: string[];
}

export async function loadGoals(sql: Sql, clock: Clock, page = false): Promise<GoalsData> {
  const [objectives, projects, milestones, tasks, practices, settings, away, changed, touches, tags] = await Promise.all([
    listRecords(sql, 'objective'),
    listRecords(sql, 'project'),
    listRecords(sql, 'milestone'),
    projectTasks(sql),
    listRecords(sql, 'practice'),
    getSettings(sql),
    listRecords(sql, 'away_period'),
    goalChanges(sql),
    backlogTouches(sql),
    page ? cachedTagList(sql) : [],
  ]);
  const practiceWeek = await practiceWeekTime(sql, clock, { objectives, practices, away });
  return {
    objectives,
    plans: gatherPlans(projects, milestones, tasks),
    backlogs: gatherBacklogs(projects, milestones, tasks),
    touches,
    practices,
    practiceWeek,
    settings,
    away,
    changed,
    known: tags.map((t) => t.tag),
  };
}

/** This week's time against target, by practice id, as Goals and Plan show it. */
export async function practiceWeekTime(
  sql: Sql,
  clock: Clock,
  records: { objectives: Objective[]; practices: Practice[]; away: AwayPeriod[] },
): Promise<Record<string, PracticeRow>> {
  const week = thisWeek(clock);
  const blocks: TimeBlock[] = (await blocksInRange(sql, weekRange(week, clock.zone())))
    .filter((b) => b.practice_id)
    .map((b) => ({ id: b.id, practice_id: b.practice_id, start: b.start, end: b.end, tz: b.tz ?? clock.zone(), started_at: b.started_at, ended_at: b.ended_at }));
  const outcomes = (await Promise.all(blocks.map((b) => getRecord(sql, 'block_outcome', outcomeId(b.id))))).filter(
    (o): o is BlockOutcome => !!o && !o.deleted_at,
  );
  const time = weekAnalytics(
    { ...records, projects: [], milestones: [], tasks: [], blocks, outcomes, avoided_slots: [] },
    clock,
    week,
  );
  return Object.fromEntries(time.practices.map((row) => [row.id, row]));
}
