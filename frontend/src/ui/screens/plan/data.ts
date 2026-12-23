// What the Plan page and planning ahead read: projects with their milestones and tasks, one offs, practices, goals,
// when each goal last changed, the Inbox, and the settings that hold the cadence. Planning ahead also reads the tag
// list's names, for the tag filter on its Inbox step. Looking back reads time worked, which is heavier, so it loads on
// its own.

import { loadAnalyticsData, recentPace, stretchAnalytics } from '../../../core/analytics';
import type { Pace, TimeRow } from '../../../core/analytics';
import type { Clock } from '../../../core/clock';
import { dayRange, nowInstant, thisWeek, today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { backlogTouches } from '../../../core/backlog';
import { gatherBacklogs, gatherPlans } from '../../../core/plan';
import type { ProjectPlan, Stretch } from '../../../core/plan';
import { cachedTagList, goalChanges, inboxTasks, oneOffTasks, projectTasks } from '../../../core/queries';
import type { InboxRow } from '../../../core/queries';
import { getSettings, listRecords } from '../../../core/records';
import { isOpenTask } from '../../../core/tasks';
import type { AwayPeriod, Objective, Practice, Settings, Task } from '../../../core/types';
import { practiceWeekTime } from '../goals/data';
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
