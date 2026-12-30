import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadAnalyticsData, weekAnalytics } from '../core/analytics';
import { ruleBefore } from '../core/calendarRule';
import { fixedClock, parseClock } from '../core/clock';
import { addDays, addWeeks, dayRange, formatMinutes, localDate, thisWeek, today, weekRange, weekStart } from '../core/dates';
import { keptSummary, loadKept } from '../core/kept';
import { backOnList, dayList } from '../core/dayList';
import { META, refreshStatistics } from '../core/db';
import type { Db, Sql } from '../core/db';
import { historyChanges, historyFacts, HISTORY, keptHistory } from '../core/history-testing';
import { parsePeriod } from '../../../config/retention';
import { DonePages } from '../core/done';
import { gatherPlans, oneOffCandidates, plannable, projectCandidates, taskDue } from '../core/plan';
import { blocksInRange, doneTasks, goalChanges, needsNewTime, SQL, tagList, weekPractices } from '../core/queries';
import { queueItems, welcomeOptions } from '../core/queue';
import { applyRemote, getSettings, listRecords } from '../core/records';
import { tagsOf } from '../core/tags';
import { oneOffRows } from '../core/schedule';
import type { Task } from '../core/types';
import { loadWidgetData, widgetWeek } from '../core/widgetSnapshot';
import { moreLine } from '../ui/screens/analytics/moreLine';
import { findable } from '../ui/screens/capture/existing';
import { loadDoneScreen } from '../ui/screens/done/data';
import { loadPlanning, weekModel as planningModel } from '../ui/screens/planning/model';
import type { PlanningData } from '../ui/screens/planning/model';
import { pickModel } from '../ui/screens/planning/pick/model';
import { scheduleModel } from '../ui/screens/planning/schedule/model';
import { loadToday } from '../ui/screens/today/data';
import type { TodayData } from '../ui/screens/today/data';
import { loadWeek, weekModel } from '../ui/screens/week/data';
import type { WeekData } from '../ui/screens/week/data';
import { timeHistoryQueries, timeSearch } from './history-checks';
import { openTestDb } from './node-sqlite';

vi.mock('../core/calendarRule', { spy: true });

describe('the history on a device', () => {
  let db: Db;
  const clock = fixedClock(HISTORY.now, HISTORY.zone);

  beforeAll(async () => {
    db = await openTestDb();
    // As a first sync lands it: pages of 500, oldest first.
    const changes = historyChanges();
    for (let i = 0; i < changes.length; i += 500) await applyRemote(db, changes.slice(i, i + 500));
  }, 120_000);

  it('opens on Today and Week with its last week in place', async () => {
    const today = await loadToday(db, clock);
    expect(today.inbox).toBe(historyFacts().openInbox);
    expect(today.planned).toBe(true);
    expect(today.blocks.length).toBeGreaterThan(0);
    expect(today.settings.setup_done_at).toEqual(expect.any(String));
    const week = await loadWeek(db, clock, weekStart(localDate(clock.now(), HISTORY.zone)));
    expect(week.blocks.length).toBeGreaterThan(5);
    expect(week.picks.filter((p) => p.week_start === week.week).length).toBeGreaterThan(4);
  }, 60_000);

  /** A Sql over the history that counts the rows each read brings back, as rows crossing the iPhone's bridge. */
  function counting() {
    const counted = { rows: 0, sql: null as unknown as Sql };
    counted.sql = {
      all: async (query, params) => {
        const found = await db.all(query, params);
        counted.rows += found.length;
        return found as never;
      },
      get: async (query, params) => {
        const found = await db.get(query, params);
        if (found) counted.rows++;
        return found as never;
      },
      run: (query, params) => db.run(query, params),
    };
    return counted;
  }

  it('opens Today reading open tasks and those it shows, and shows what every task would show', async () => {
    const counted = counting();
    const today = await loadToday(counted.sql, clock);
    const all = await listRecords(db, 'task');
    const whole: TodayData = { ...today, tasks: all, milestones: await listRecords(db, 'milestone') };
    expect(today.tasks.length).toBeLessThan(all.length / 3);
    expect(today.milestones.length).toBeLessThan(whole.milestones.length / 3);
    expect(counted.rows).toBeLessThan(6000);

    // What Today draws from its tasks: the One offs list, Next up, the timeline's blocks, the queue's
    // rows, the day's list, and the card to plan's counts (planCard).
    const byId = (data: TodayData) => new Map(data.tasks.map((t) => [t.id, t]));
    expect(oneOffRows(today.tasks, today.completions, clock)).toEqual(oneOffRows(all, today.completions, clock));
    expect(welcomeOptions(today.tasks, today.milestones, today.projects, clock)).toEqual(welcomeOptions(all, whole.milestones, whole.projects, clock));
    for (const b of today.blocks) expect(byId(today).get(b.task_id ?? '')).toEqual(byId(whole).get(b.task_id ?? ''));
    for (const q of today.queue) expect(byId(today).get(q.id)).toEqual(byId(whole).get(q.id));
    const gate = (data: TodayData) => {
      const ctx = { settings: data.settings, clock, away: data.away };
      const week = { weekStart: thisWeek(clock), picks: [], blocks: [] };
      return {
        due: oneOffCandidates(data.tasks, week, ctx).filter((c) => taskDue(c.task, null, week.weekStart, ctx).dueDay != null).map((c) => c.task.id),
        waiting: plannable(gatherPlans(data.projects, data.milestones, data.tasks), ctx).map((p) => projectCandidates(p, week, ctx).map((c) => c.task.id)),
      };
    };
    expect(gate(today)).toEqual(gate(whole));
    expect(today.queue.length).toBeGreaterThan(0);
    // The weeks of plans and picks it reads are the ones the queue looks at.
    const plans = await listRecords(db, 'week_plan');
    // Less what a day's list shows, which comes back there rather than to Needs a new time.
    const taskOf = byId(whole);
    expect(today.queue).toEqual(
      queueItems(await needsNewTime(db), plans, await listRecords(db, 'week_pick'), clock).filter((q) => !backOnList(taskOf.get(q.id)!, q.block_start, clock)),
    );
    // The day's list, from what Today reads, is the one every task would make.
    const blocks = [...today.recent, ...today.ahead];
    expect(dayList(today.tasks, blocks, today.completions, today.date, clock)).toEqual(dayList(all, blocks, today.completions, today.date, clock));
    expect(today.planned).toBe(plans.some((p) => p.week_start === thisWeek(clock) && !!p.finished_at));
  }, 60_000);

  it('opens Week reading the weeks it shows, and works out what every record would', async () => {
    const current = weekStart(localDate(clock.now(), HISTORY.zone));
    for (const week of [current, addWeeks(current, 1), addWeeks(current, -1)]) {
      const counted = counting();
      const data = await loadWeek(counted.sql, clock, week);
      const records = await loadAnalyticsData(db);
      const whole: WeekData = { ...data, picks: await listRecords(db, 'week_pick'), records };
      expect(data.records.tasks.length).toBeLessThan(records.tasks.length / 3);
      expect(data.records.milestones.length).toBeLessThan(records.milestones.length / 3);
      expect(data.records.blocks.length).toBeLessThan(records.blocks.length / 10);
      expect(counted.rows).toBeLessThan(6000);

      const { itemFor, canChoose, addList, workOfBlock, ...model } = weekModel(data, clock);
      const { itemFor: wholeItemFor, canChoose: wholeCanChoose, addList: wholeAddList, workOfBlock: wholeWorkOfBlock, ...wholeModel } = weekModel(whole, clock);
      expect(model).toEqual(wholeModel);
      expect(addList()).toEqual(wholeAddList());
      for (const b of data.blocks) expect(workOfBlock(b)).toEqual(wholeWorkOfBlock(b));
      const open = records.tasks.filter((t: Task) => !t.done_at && !t.cancelled_at);
      for (const t of open) {
        expect(canChoose(t.id)).toBe(wholeCanChoose(t.id));
        expect(itemFor(t)).toEqual(wholeItemFor(t));
      }
      // Capture's list of tasks to put in a free slot, which reads Week's tasks.
      const slot = { date: addDays(week, 2), start: 9 * 60, end: 11 * 60 };
      expect(findable(data, weekModel(data, clock), slot, 11 * 60)).toEqual(findable(whole, weekModel(whole, clock), slot, 11 * 60));
    }
  }, 120_000);

  it("opens Plan your week's steps reading the weeks they show, and works out what every record would", async () => {
    // Each stop of Pick's estimate slider is a write, and every write has the steps read again before they settle.
    const current = thisWeek(clock);
    for (const week of [current, addWeeks(current, 1)]) {
      const counted = counting();
      const data = await loadPlanning(counted.sql, clock, week);
      const records = await loadAnalyticsData(db);
      const whole: PlanningData = { ...data, picks: await listRecords(db, 'week_pick'), records };
      expect(data.records.tasks.length).toBeLessThan(records.tasks.length / 3);
      expect(data.records.blocks.length).toBeLessThan(records.blocks.length / 10);
      expect(counted.rows).toBeLessThan(6000);

      // Every task a step can show is read: open ones, those finished today, which Pick keeps struck through, and every
      // task of an active or paused project, whose cards and status Pick draws.
      const projects = new Map(records.projects.map((p) => [p.id, p]));
      const day = dayRange(today(clock), clock.zone());
      const shown = records.tasks.filter(
        (t) => (!t.done_at && !t.cancelled_at) || (t.done_at && t.done_at >= day.from_utc) || ['active', 'paused'].includes(projects.get(t.project_id ?? '')?.state ?? ''),
      );
      const read = new Set(data.records.tasks.map((t) => t.id));
      expect(shown.filter((t) => !read.has(t.id))).toEqual([]);

      const model = planningModel(data, clock);
      const wholeModel = planningModel(whole, clock);
      // Pick tasks, Schedule and Review, as each step draws them.
      expect(pickModel(data, model, clock)).toEqual(pickModel(whole, wholeModel, clock));
      const sessions = await weekPractices(db, weekRange(week, clock.zone()));
      expect(scheduleModel(data, model, sessions, clock)).toEqual(scheduleModel(whole, wholeModel, sessions, clock));
      expect(model.aimRows(model.placedBy)).toEqual(wholeModel.aimRows(wholeModel.placedBy));
      expect(model.aimRows(model.planned)).toEqual(wholeModel.aimRows(wholeModel.planned));
      const figures = ({ ctx, ranked, backlogs, weekPlan, queue, picks, numbers, open, use, input, hints, pushback, planned, placedBy }: typeof model) =>
        ({ ctx, ranked, backlogs, weekPlan, queue, picks, numbers, open, use, input, hints, pushback, planned, placedBy });
      expect(figures(model)).toEqual(figures(wholeModel));
    }
  }, 120_000);

  it("writes the iPhone's widgets reading the week they show, and works out what every record would", async () => {
    const counted = counting();
    const data = await loadWidgetData(counted.sql, clock);
    expect(counted.rows).toBeLessThan(3000);
    expect(data.week.aims.length).toBeGreaterThan(0);
    const week = weekStart(today(clock));
    const records = {
      blocks: await blocksInRange(db, weekRange(week, clock.zone())),
      settings: await getSettings(db),
      projects: await listRecords(db, 'project'),
      milestones: await listRecords(db, 'milestone'),
      tasks: await listRecords(db, 'task'),
      practices: await listRecords(db, 'practice'),
      away: await listRecords(db, 'away_period'),
      done: await doneTasks(db, weekRange(week, clock.zone())),
      completions: await listRecords(db, 'task_completion'),
    };
    expect(data.week).toEqual(widgetWeek(records, clock, await listRecords(db, 'week_plan')));
  }, 60_000);

  it("writes the More page's line from the week's blocks, and says what every record would", async () => {
    let answered = 0;
    // As of the history's end, and two weeks before, a week with answers to its project blocks.
    for (const at of [clock, fixedClock(Date.parse(HISTORY.now) - 14 * 86_400_000, HISTORY.zone)]) {
      const counted = counting();
      const line = await moreLine(counted.sql, at);
      expect(counted.rows).toBeLessThan(3000);
      const { reliability, time } = weekAnalytics(await loadAnalyticsData(db), at, thisWeek(at));
      answered += reliability.project.total;
      const parts = [
        reliability.project.total ? `${reliability.project.pct}% reliable this week` : '',
        time.planned_min ? `${formatMinutes(time.delivered_min)} of ${formatMinutes(time.planned_min)} so far` : '',
      ];
      // The practices come first, and the week's figures as far as they fit.
      const { short } = keptSummary(await loadKept(db, at));
      expect([short, ...parts.filter(Boolean)].join(', ')).toContain(line);
      expect(line!.startsWith(short)).toBe(true);
      expect(line!.length).toBeGreaterThan(short.length);
    }
    expect(answered).toBeGreaterThan(0);
  }, 60_000);

  it('sends every statement Week reads at once, so after a change it waits its turn behind the other screens once', async () => {
    // Each change has every open screen read again, through the one queue to the database (core/db.ts), so a statement
    // sent once another has answered joins the back of it, behind what every other screen has sent since. In rounds,
    // Week's read-back on prod's shared test user waited behind the rest that many times over, the sync's own changes
    // landed in it and threw it away, and its card stayed in Unscheduled 15 seconds after it was placed
    // (e2e/stack/history-journey.spec.ts).
    let answered = false;
    const late: string[] = [];
    const once = <T,>(read: () => Promise<T>, query: string) => {
      if (answered) late.push(query.trim().split('\n')[0]!);
      return read().finally(() => (answered = true));
    };
    const sql: Sql = {
      all: (query, params) => once(() => db.all(query, params), query) as never,
      get: (query, params) => once(() => db.get(query, params), query) as never,
      run: (query, params) => db.run(query, params),
    };
    await loadWeek(sql, clock, weekStart(localDate(clock.now(), HISTORY.zone)));
    expect(late).toEqual([]);
  }, 60_000);

  it('opens Done on its last whole day reading only that day’s records, not the five years', async () => {
    let rows = 0;
    const counted: Sql = {
      all: async (query, params) => {
        const found = await db.all(query, params);
        rows += found.length;
        return found as never;
      },
      get: async (query, params) => {
        const found = await db.get(query, params);
        if (found) rows++;
        return found as never;
      },
      run: (query, params) => db.run(query, params),
    };
    const { done } = await loadDoneScreen(counted, clock, addDays(localDate(clock.now(), HISTORY.zone), -1));
    expect(done.total.finished).toBeGreaterThan(0);
    expect(done.total.worked_min).toBeGreaterThan(0);
    expect(rows).toBeLessThan(300);
  }, 60_000);

  it('opens All, everything done, and each page further back, reading only the finishes it shows', async () => {
    const counted = counting();
    const pages = new DonePages(clock);
    const today_ = localDate(clock.now(), HISTORY.zone);
    const first = await pages.read(counted.sql, today_, null, 1);
    expect(first.days.reduce((n, d) => n + d.finished.length, 0)).toBeGreaterThanOrEqual(30);
    expect(counted.rows).toBeLessThan(300);
    // To the start of the five years: each finish once, and each day's as its own list has them.
    const all = await pages.read(counted.sql, today_, null, 1000);
    expect(all.more).toBe(false);
    const ids = all.days.flatMap((d) => d.finished.map((f) => f.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(5000);
    for (const i of [1, 40, 400, 1200]) {
      const day = all.days[i]!;
      const { done } = await loadDoneScreen(db, clock, day.date);
      expect(day.finished.map((f) => f.id)).toEqual(done.finished.map((f) => f.id));
    }
    // A change far back reads its own page again, not the rest.
    counted.rows = 0;
    pages.changed({ source: 'local', ids: [all.days[700]!.finished[0]!.id] });
    expect(await pages.read(counted.sql, today_, null, 1000)).toEqual(all);
    expect(counted.rows).toBeLessThan(1000);
  }, 60_000);

  it("works out Week's figures from the weeks they show, not from five years of blocks", async () => {
    const data = await loadWeek(db, clock, weekStart(localDate(clock.now(), HISTORY.zone)));
    // A local date is a formatter call, the costly part of Week's figures, which Week works out again on every change.
    // One for each block of the history took the slowed-down page in the history journey (e2e/stack) past 15 seconds
    // to take a block off after it was dragged away.
    const blocks = (await listRecords(db, 'time_block')).length;
    const toLocal = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    try {
      weekModel(data, clock);
      expect(toLocal.mock.calls.length).toBeLessThan(blocks);
    } finally {
      toLocal.mockRestore();
    }
  }, 60_000);

  it('works out when each goal last changed in the database, bringing back a row a goal, as every record’s clocks would', async () => {
    // Plan reads this again on every change while open. Bringing back every record's clocks to find the newest
    // in the page took 84 to 110 ms in Node and 26,089 rows, each crossing the iPhone's bridge.
    const counted = counting();
    const changed = await goalChanges(counted.sql);
    // Deleted goals too, as a goal's records outlive it.
    const goals = (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE type = 'objective'"))!.n;
    expect(Object.keys(changed).length).toBe(goals);
    expect(counted.rows).toBeLessThanOrEqual(goals);

    // As goalChanges worked it out before, from each record under a goal.
    const fromEveryRecord: Record<string, number> = {};
    for (const { goal, own, clocks } of await db.all<{ goal: string | null; own: number; clocks: string }>(EVERY_GOAL_CLOCK)) {
      if (!goal) continue;
      for (const [field, clock] of Object.entries(JSON.parse(clocks) as Record<string, string>)) {
        if (own && (field === 'state' || field === 'not_now_until' || field === 'expires_at')) continue;
        fromEveryRecord[goal] = Math.max(fromEveryRecord[goal] ?? 0, parseClock(clock).wall);
      }
    }
    expect(changed).toEqual(fromEveryRecord);
  }, 60_000);

  it("works out Week again after a change without counting each repeat's dates from its first again, for each day", async () => {
    const week = weekStart(localDate(clock.now(), HISTORY.zone));
    weekModel(await loadWeek(db, clock, week), clock);
    // Each day's band asks where a missed repeat is as of that day. Working that out seven times for every repeat, on every
    // change, was most of Week's work after one, and with Week's other new reads took the slowed-down page in the history
    // journey (e2e/stack) past 15 seconds to take a block off.
    expect(ruleBefore).toHaveBeenCalled();
    vi.mocked(ruleBefore).mockClear();
    weekModel(await loadWeek(db, clock, week), clock);
    expect(ruleBefore).not.toHaveBeenCalled();
  }, 60_000);

  it('lists each tag on the live tasks and notes with how many have it', async () => {
    const counts = new Map<string, number>();
    for (const c of historyChanges()) {
      if ((c.type !== 'task' && c.type !== 'memo') || c.fields.deleted_at?.v) continue;
      for (const tag of tagsOf(c.fields.tags?.v)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    expect(counts.size).toBe(40);
    expect(await tagList(db)).toEqual([...counts].map(([tag, n]) => ({ tag, n })).sort((a, b) => (a.tag < b.tag ? -1 : 1)));
  }, 60_000);

  it("times Today, Week, Week's figures, Plan your week, the widgets, Done, Notes, the tag list, a tag's rename and the stretch review's untouched tasks as of the history end, the median of five runs each, and counts the live and deleted records that arrived", async () => {
    const before = await db.get('SELECT COUNT(*) AS records, (SELECT COUNT(*) FROM outbox) AS outbox, (SELECT value FROM meta WHERE key = :clock) AS clock FROM records', { clock: META.clock });
    const { today_query_ms, week_query_ms, week_figures_ms, planning_query_ms, widget_data_ms, done_query_ms, done_all_ms, done_page_ms, done_change_ms, done_search_ms, done_filter_ms, done_counts_ms, notes_list_ms, notes_search_ms, tag_list_ms, rename_tag_ms, rename_tag_write_ms, untouched_query_ms, records, deleted_records } = await timeHistoryQueries(db);
    // The rename is rolled back, so the device keeps nothing of it and sends nothing.
    expect(await db.get('SELECT COUNT(*) AS records, (SELECT COUNT(*) FROM outbox) AS outbox, (SELECT value FROM meta WHERE key = :clock) AS clock FROM records', { clock: META.clock })).toEqual(before);
    expect((await tagList(db)).find((t) => t.tag === 'renamed')).toBeUndefined();
    expect(rename_tag_ms).toBeGreaterThan(0);
    expect(rename_tag_write_ms).toBeGreaterThan(0);
    expect(today_query_ms).toBeGreaterThan(0);
    expect(week_query_ms).toBeGreaterThan(0);
    expect(week_figures_ms).toBeGreaterThan(0);
    expect(planning_query_ms).toBeGreaterThan(0);
    expect(widget_data_ms).toBeGreaterThan(0);
    expect(done_query_ms).toBeGreaterThan(0);
    for (const ms of [done_all_ms, done_page_ms, done_change_ms, done_search_ms, done_filter_ms, done_counts_ms]) expect(ms).toBeGreaterThan(0);
    expect(notes_list_ms).toBeGreaterThan(0);
    expect(notes_search_ms).toBeGreaterThan(0);
    expect(tag_list_ms).toBeGreaterThan(0);
    expect(untouched_query_ms).toBeGreaterThan(0);
    expect(records).toBe(historyFacts().live);
    expect(deleted_records).toBe(historyFacts().deleted);
  }, 60_000);

  it("times Search's list being made and a keystroke's work on it, and the same with an FTS5 index, leaving nothing behind", async () => {
    const tables = () => db.all("SELECT name FROM sqlite_temp_master UNION ALL SELECT name FROM sqlite_master WHERE name LIKE 'search%'");
    const before = await tables();
    const { search_ready_ms, search_key_ms, search_hits, search_text_mb, fts_ready_ms, fts_key_ms, fts_hits } = await timeSearch(db);
    // Its folded text, in megabytes: about 3 on this history.
    expect(search_text_mb).toBeGreaterThan(1);
    expect(search_text_mb).toBeLessThan(10);
    expect(search_ready_ms).toBeGreaterThan(0);
    expect(search_key_ms).toBeGreaterThan(0);
    expect(fts_ready_ms).toBeGreaterThan(0);
    expect(fts_key_ms).toBeGreaterThan(0);
    // Both find the descriptions that name Émile.
    expect(search_hits).toBeGreaterThan(100);
    expect(fts_hits).toBeGreaterThan(100);
    expect(await tables()).toEqual(before);
  }, 60_000);
});

describe('the history as a server with retention keeps it, on a device that has opened since its first sync', () => {
  it("finds Today's queue through indexes, with the statistics every launch after the first makes", async () => {
    const db = await openTestDb();
    const changes = keptHistory(parsePeriod('P30D'), Date.parse(HISTORY.now));
    for (let i = 0; i < changes.length; i += 500) await applyRemote(db, changes.slice(i, i + 500));
    // In no order: queueItems puts them in order.
    const queue = async () => (await needsNewTime(db)).sort((a, b) => a.block_id.localeCompare(b.block_id));
    const before = await queue();
    await refreshStatistics(db);
    const plan = (await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${SQL.queue}`)).map((p) => p.detail);
    // Every answer of a type read again for each candidate row took 4 seconds in Node and 6 in the browser.
    expect(plan.slice(1).filter((d) => d.includes('records_by_type'))).toEqual([]);
    expect(await queue()).toEqual(before);
  }, 120_000);
});

/** Each goal with the clocks of every record under it, deleted ones too: the statement goalChanges read before it worked
 * out the newest in the database. */
const EVERY_GOAL_CLOCK = `
    SELECT id AS goal, 1 AS own, clocks FROM records WHERE type = 'objective'
    UNION ALL SELECT json_extract(data, '$.objective_id'), 0, clocks FROM records WHERE type IN ('project', 'practice')
    UNION ALL SELECT p.objective_id, 0, r.clocks FROM records r JOIN project p ON p.id = json_extract(r.data, '$.project_id')
      WHERE r.type IN ('milestone', 'task')
    UNION ALL SELECT p.objective_id, 0, r.clocks FROM records r JOIN task t ON t.id = json_extract(r.data, '$.task_id')
      JOIN project p ON p.id = t.project_id WHERE r.type = 'task_completion'
    UNION ALL SELECT COALESCE(p.objective_id, pr.objective_id), 0, r.clocks FROM records r
      LEFT JOIN task t ON t.id = json_extract(r.data, '$.task_id') LEFT JOIN project p ON p.id = t.project_id
      LEFT JOIN practice pr ON pr.id = json_extract(r.data, '$.practice_id') WHERE r.type = 'time_block'
    UNION ALL SELECT COALESCE(p.objective_id, pr.objective_id), 0, r.clocks FROM records r JOIN time_block b ON b.id = substr(r.id, 9)
      LEFT JOIN task t ON t.id = b.task_id LEFT JOIN project p ON p.id = t.project_id
      LEFT JOIN practice pr ON pr.id = b.practice_id WHERE r.type = 'block_outcome'`;
