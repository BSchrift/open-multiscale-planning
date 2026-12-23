import { loadAnalyticsData, weekAnalytics } from '../../../core/analytics';
import type { Clock } from '../../../core/clock';
import { formatMinutes, thisWeek, weekRange } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { rangeBlocks, rangeOutcomes, shownTasks } from '../../../core/queries';

/** The live line under this area's row on the phone's More page, such as "75% reliable this week, 7h worked of 13h planned". */
export async function moreLine(sql: Sql, clock: Clock): Promise<string | null> {
  // This week's blocks, their answers and the tasks they name, not the whole history: the line is read again on every change.
  const range = weekRange(thisWeek(clock), clock.zone());
  const data = await loadAnalyticsData(sql, { milestones: [], tasks: shownTasks(sql, { blocks: range }), blocks: rangeBlocks(sql, range), outcomes: rangeOutcomes(sql, range) });
  const { reliability, time } = weekAnalytics(data, clock, thisWeek(clock));
  const parts: string[] = [];
  if (reliability.project.total) parts.push(`${reliability.project.pct}% reliable this week`);
  if (time.planned_min) parts.push(`${formatMinutes(time.delivered_min)} worked of ${formatMinutes(time.planned_min)} planned`);
  return parts.join(', ') || null;
}
