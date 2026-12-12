// Times what Today, Week, Plan your week, the iPhone's widgets, Done, Notes and the tag list read on a device's own database, a tag's rename, and Week's figures from it, after the history-scale test's first sync. The iPhone
// check page and the browser and Mac specs (frontend/e2e/history) run it in the app's page, so it goes through the same
// driver the app does. Never shipped in the app.

import { fixedClock } from '../core/clock';
import { localDate, weekStart } from '../core/dates';
import type { Db } from '../core/db';
import { HISTORY } from '../core/history-testing';
import { loadWidgetData } from '../core/widgetSnapshot';
import { searchNotes } from '../core/memos';
import { notesList, SQL, tagList } from '../core/queries';
import { transact } from '../core/records';
import type { Writer } from '../core/records';
import { retag } from '../core/tags';
import { loadDoneDay } from '../ui/screens/done/data';
import { loadPlanning } from '../ui/screens/planning/model';
import { loadToday } from '../ui/screens/today/data';
import { loadWeek, weekModel } from '../ui/screens/week/data';

const RUNS = 5;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

/**
 * Each query's median over five runs, in milliseconds, as of the history's end, which is when its last week is current,
 * and how many live records the device holds, to show the whole history arrived. Live, since a first sync leaves out
 * what was deleted before it began.
 */
export async function timeHistoryQueries(db: Db, now: () => number = () => performance.now()) {
  const clock = fixedClock(HISTORY.now, HISTORY.zone);
  // A write timed in a transaction that's then rolled back, so the device keeps nothing of it and sends nothing.
  const rollback = new Error('Rolled back');
  const rolledBack = (write: (w: Writer) => Promise<unknown>) =>
    transact(db, clock, async (w) => {
      await write(w);
      throw rollback;
    }).catch((err: unknown) => {
      if (err !== rollback) throw err;
    });
  const commonest = (await tagList(db)).reduce((a, b) => (b.n > a.n ? b : a), { tag: '', n: 0 }).tag;
  const week = weekStart(localDate(clock.now(), HISTORY.zone));
  const time = async (query: () => Promise<unknown>) => {
    const runs: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const started = now();
      await query();
      runs.push(now() - started);
    }
    return Math.round(median(runs) * 10) / 10;
  };
  return {
    today_query_ms: await time(() => loadToday(db, clock)),
    week_query_ms: await time(() => loadWeek(db, clock, week)),
    // What Week works out from what it read before it draws, in the page, on every change.
    week_figures_ms: await (async () => {
      const data = await loadWeek(db, clock, week);
      return time(async () => weekModel(data, clock));
    })(),
    // What Plan your week's Pick, Schedule and Review steps read, again on every change, each stop of Pick's slider too.
    planning_query_ms: await time(() => loadPlanning(db, clock, week)),
    // What the iPhone's widgets are written from, again on every change while the app is open.
    widget_data_ms: await time(() => loadWidgetData(db, clock)),
    done_query_ms: await time(() => loadDoneDay(db, clock, localDate(clock.now(), HISTORY.zone))),
    notes_list_ms: await time(() => notesList(db)),
    // A keystroke's work: the list is loaded once, and each one filters it.
    notes_search_ms: await (async () => {
      const notes = await notesList(db);
      return time(async () => searchNotes(notes, 'émile'));
    })(),
    // Read when something lists tags, such as the filter's picker, never as a screen changes.
    tag_list_ms: await time(() => tagList(db)),
    // A rename of the commonest tag, on about 700 records, as Settings › Tags makes one, and then its batched write alone.
    rename_tag_ms: await time(() => rolledBack((w) => retag(w, commonest, 'renamed'))),
    rename_tag_write_ms: await (async () => {
      const rows = await db.all<{ id: string; type: 'task' | 'memo'; tags: string }>(SQL.taggedWith, { tags: JSON.stringify([commonest]) });
      const writes = rows.map((r) => ({ type: r.type, id: r.id, fields: { tags: (JSON.parse(r.tags) as unknown[]).map((tag) => (tag === commonest ? 'renamed' : tag)) } }));
      return time(() => rolledBack((w) => w.setMany(writes)));
    })(),
    records: (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE json_type(data, '$.deleted_at') IS NOT 'text'"))!.n,
    // Which a first sync needn't bring, so the report shows them beside what came down.
    deleted_records: (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE json_type(data, '$.deleted_at') = 'text'"))!.n,
  };
}
