// What the Plan page and planning ahead read: projects with their milestones and tasks, one offs, practices, goals,
// when each goal last changed, the Inbox, and the settings that hold the cadence. Planning ahead also reads the tag
// list's names, for the tag filter on its Inbox step. Looking back reads time worked, which is heavier, so it loads on
// its own.

import { loadAnalyticsData, recentPace, stretchAnalytics, weekAnalytics } from '../../../core/analytics';
import type { Pace, PracticeRow, TimeRow } from '../../../core/analytics';
import type { Clock } from '../../../core/clock';
import { dayRange, nowInstant, thisWeek, today, weekRange } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { backlogTouches } from '../../../core/backlog';
import { gatherBacklogs, gatherPlans } from '../../../core/plan';
import type { ProjectPlan, Stretch } from '../../../core/plan';
import { blocksInRange, cachedTagList, goalChanges, inboxTasks, oneOffTasks, projectTasks } from '../../../core/queries';
import type { InboxRow } from '../../../core/queries';
import { getRecord, getSettings, listRecords, outcomeId } from '../../../core/records';
import { isOpenTask } from '../../../core/tasks';
import type { AwayPeriod, BlockOutcome, Objective, Practice, Settings, Task, TimeBlock } from '../../../core/types';
import { loadWeek } from '../week/data';

export interface PlanData {
  settings: Settings;
  objectives: Objective[];
  /** Every project in added order. Finished and dropped ones carry no tasks. */
  plans: ProjectPlan[];
  /** Each goal's backlog, its tasks in arrival order. */
  backlogs: ProjectPlan[];
  /** When each open backlog task was last touched, in epoch ms, by task id. */
  touches: Record<string, number>;
  /** Open one offs. */
  oneOffs: Task[];
  practices: Practice[];
  away: AwayPeriod[];
  /** When each goal or anything under it last changed, in epoch ms, by goal id. */
  changed: Record<string, number>;
  inbox: InboxRow[];
  /** Every tag's name, read only for planning ahead: the Plan page has no tag filter. */
  known: string[];
}

export async function loadPlan(sql: Sql, clock: Clock, flow = false): Promise<PlanData> {
  const [settings, objectives, projects, milestones, tasks, oneOffs, practices, away, changed, inbox, touches, tags] = await Promise.all([
    getSettings(sql),
    listRecords(sql, 'objective'),
    listRecords(sql, 'project'),
    listRecords(sql, 'milestone'),
    // Read for Later, as One offs are, so a backlog task picked or dated since its mark reads as live (core/later.ts).
    projectTasks(sql, { this_week: thisWeek(clock), now: nowInstant(clock) }),
    oneOffTasks(sql, { since: dayRange(today(clock), clock.zone()).from_utc, this_week: thisWeek(clock), now: nowInstant(clock) }),
    listRecords(sql, 'practice'),
    listRecords(sql, 'away_period'),
    goalChanges(sql),
    inboxTasks(sql),
    backlogTouches(sql),
    flow ? cachedTagList(sql) : [],
  ]);
  return {
    settings,
    objectives,
    plans: gatherPlans(projects, milestones, tasks),
    backlogs: gatherBacklogs(projects, milestones, tasks),
    touches,
    oneOffs: oneOffs.filter(isOpenTask),
    practices,
    away,
    changed,
    inbox,
    known: tags.map((t) => t.tag),
  };
}

/** This week as Plan shows it: Week's records for it, and each practice's time against its target. */
export async function loadPlanWeek(sql: Sql, clock: Clock) {
  const week = await loadWeek(sql, clock, thisWeek(clock));
  return { week, practiceWeek: await practiceWeekTime(sql, clock, week.records) };
}

/** This week's time against target, by practice id. */
async function practiceWeekTime(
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

export type PlanWeek = Awaited<ReturnType<typeof loadPlanWeek>>;

export interface LookBack {
  /** Project work done lately, or null with none. */
  pace: Pace | null;
  met: { met: number; total: number; early: number };
  time: TimeRow[];
}

/** How the stretch so far has gone, or the last few weeks with none. */
export async function loadLookBack(sql: Sql, clock: Clock, stretch: Stretch | null): Promise<LookBack> {
  const data = await loadAnalyticsData(sql);
  const looked = stretchAnalytics(data, clock, stretch);
  return { pace: recentPace(data, clock), met: looked.milestones_met, time: looked.time.rows };
}
