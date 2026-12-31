import { loadAnalyticsData, weekAnalytics } from '../../../core/analytics';
import type { Clock } from '../../../core/clock';
import { formatMinutes, thisWeek, weekRange } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { keptSummary, loadKept } from '../../../core/kept';
import { rangeBlocks, rangeOutcomes, shownTasks } from '../../../core/queries';

/** About what a phone's line holds. */
const LINE = 50;

/**
 * The live line under this area's row on the phone's More page: this week's figures, such as "75% reliable this week, 7h of
 * 13h so far". While a practice is on, it starts with how they're going, "1 not kept, 3 partly kept", and the figures follow
 * as far as they fit.
 */
export async function moreLine(sql: Sql, clock: Clock): Promise<string | null> {
  // This week's blocks, their answers and the tasks they name, not the whole history: the line is read again on every change.
  const range = weekRange(thisWeek(clock), clock.zone());
  const [kept, data] = await Promise.all([
    loadKept(sql, clock),
    loadAnalyticsData(sql, { milestones: [], tasks: shownTasks(sql, { blocks: range }), blocks: rangeBlocks(sql, range), outcomes: rangeOutcomes(sql, range) }),
  ]);
  const { reliability, time } = weekAnalytics(data, clock, thisWeek(clock));
  const parts: string[] = [];
  if (reliability.project.total) parts.push(`${reliability.project.pct}% reliable this week`);
  if (time.planned_min) parts.push(`${formatMinutes(time.delivered_min)} of ${formatMinutes(time.planned_min)} so far`);
  if (kept.practices.every((k) => k.verdict === 'paused')) return parts.join(', ') || null;
  const { short } = keptSummary(kept);
  return [[short, ...parts], [short, ...parts.slice(0, 1)]].map((x) => x.join(', ')).find((line) => line.length <= LINE) ?? short;
}
