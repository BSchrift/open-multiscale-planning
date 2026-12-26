// Times what Today, Week, Plan your week, the iPhone's widgets, Done and its All, Notes, the tag list and the stretch review's untouched tasks read on a device's own database, a tag's rename, Week's figures from it, and Search's list, after the history-scale test's first sync. The iPhone
// check page and the browser and Mac specs (frontend/e2e/history) run it in the app's page, so it goes through the same
// driver the app does. Never shipped in the app.

import { fixedClock } from '../core/clock';
import { addWeeks, localDate, weekStart } from '../core/dates';
import type { Db } from '../core/db';
import { backlogTouches } from '../core/backlog';
import { DonePages, findDone, loadDonePage } from '../core/done';
import { HISTORY } from '../core/history-testing';
import { loadWidgetData } from '../core/widgetSnapshot';
import { finishTags, notesList, SQL, tagList } from '../core/queries';
import { getSettings, transact } from '../core/records';
import type { Writer } from '../core/records';
import { matcher, searchList } from '../core/search';
import { retag } from '../core/tags';
import { loadDoneScreen } from '../ui/screens/done/data';
import { loadPlanning } from '../ui/screens/planning/model';
import { loadToday } from '../ui/screens/today/data';
import { loadWeek, weekModel } from '../ui/screens/week/data';

const RUNS = 5;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

/** A query's median over five runs, in milliseconds to a tenth. */
const timer = (now: () => number) => async (query: () => Promise<unknown> | unknown) => {
  const runs: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const started = now();
    await query();
    runs.push(now() - started);
  }
  return Math.round(median(runs) * 10) / 10;
};

/** What a keystroke is timed on: one letter, a word, and a word nothing has. */
const KEYS = ['e', 'emile', 'xq'];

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
  const time = timer(now);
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
    // Everything Done waits for before it draws, as the screen reads it.
    done_query_ms: await time(() => loadDoneScreen(db, clock, localDate(clock.now(), HISTORY.zone))),
    ...(await timeAllDone(db, time)),
    notes_list_ms: await time(() => notesList(db)),
    // A keystroke's work: the list is loaded once, and each one filters it.
    notes_search_ms: await (async () => {
      const notes = await notesList(db);
      return time(async () => {
        const m = matcher('émile');
        return notes.filter((n) => m.test([n.title, n.body], n.tags));
      });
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
    // What the stretch review asks Keep or Delete of: open backlog tasks and Later one offs, with their latest picks and blocks.
    untouched_query_ms: await time(() => backlogTouches(db)),
    records: (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE json_type(data, '$.deleted_at') IS NOT 'text'"))!.n,
    // Which a first sync needn't bring, so the report shows them beside what came down.
    deleted_records: (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE json_type(data, '$.deleted_at') = 'text'"))!.n,
    ...(await timeSearch(db, now)),
  };
}

/**
 * Done's All, everything done: what it waits for before it draws; the next page, four years back; ten pages shown, after
 * one finish in the middle of them changes; the slowest of KEYS typed, once Search's list is made; the first page with
 * the least common tag chosen, whose finishes are the furthest apart; and the filter's counts, read after the list.
 */
async function timeAllDone(db: Db, time: ReturnType<typeof timer>) {
  const clock = fixedClock(HISTORY.now, HISTORY.zone);
  const today = localDate(clock.now(), HISTORY.zone);
  const rarest = (await tagList(db)).reduce((a, b) => (b.n < a.n ? b : a), { tag: '', n: Infinity }).tag;
  const shown = new DonePages(clock);
  const { days } = await shown.read(db, today, null, 10);
  const middle = days[Math.floor(days.length / 2)]!.finished[0]!.id;
  await searchList(db).ready();
  let done_search_ms = 0;
  for (const typed of KEYS) done_search_ms = Math.max(done_search_ms, await time(() => findDone(db, clock, { typed, about: 30 })));
  const times = {
    done_all_ms: await time(async () => [await getSettings(db), await new DonePages(clock).read(db, today, null, 1)]),
    done_page_ms: await time(() => loadDonePage(db, clock, addWeeks(today, -208))),
    done_change_ms: await time(() => {
      shown.changed({ source: 'local', ids: [middle] });
      return shown.read(db, today, null, 10);
    }),
    done_search_ms,
    done_filter_ms: await time(() => new DonePages(clock).read(db, today, { tags: [rarest], match: 'any' }, 1)),
    done_counts_ms: await time(() => finishTags(db)),
  };
  searchList(db).drop();
  return times;
}

/**
 * Search's list (core/search.ts) made from the whole database, and a keystroke's work on it, the slowest of KEYS; then
 * the same with an FTS5 index of titles, descriptions and bodies, made in the temp schema and dropped after, so the
 * device's database keeps nothing. The full-text search spec adds FTS5 where the list misses a budget. FTS5's are null
 * where its SQLite has none.
 */
export async function timeSearch(db: Db, now: () => number = () => performance.now()) {
  const time = timer(now);
  const list = searchList(db);
  const search_ready_ms = await time(async () => {
    list.drop();
    await list.ready();
  });
  let search_key_ms = 0;
  for (const key of KEYS) search_key_ms = Math.max(search_key_ms, await time(() => list.find(key)));
  const search_hits = list.find('emile').reduce((n, g) => n + g.hits.length, 0);
  const search_text_mb = list.heldMb();
  list.drop();

  const fts = { fts_ready_ms: null as number | null, fts_key_ms: null as number | null, fts_hits: null as number | null };
  try {
    await db.run("CREATE VIRTUAL TABLE temp.search_fts USING fts5(rid UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')");
  } catch {
    return { search_ready_ms, search_key_ms, search_hits, search_text_mb, ...fts };
  }
  try {
    const started = now();
    await db.run(`INSERT INTO temp.search_fts (rid, title, body)
      SELECT id, json_extract(data, '$.title'), COALESCE(json_extract(data, '$.notes'), json_extract(data, '$.body'))
      FROM records WHERE type IN ('task', 'memo') AND json_extract(data, '$.deleted_at') IS NULL`);
    fts.fts_ready_ms = Math.round((now() - started) * 10) / 10;
    const match = (key: string) =>
      db.all<{ rid: string }>('SELECT rid FROM temp.search_fts WHERE search_fts MATCH :q ORDER BY bm25(search_fts, 0, 10, 1) LIMIT 50', { q: `"${key}"*` });
    fts.fts_key_ms = 0;
    for (const key of KEYS) fts.fts_key_ms = Math.max(fts.fts_key_ms, await time(() => match(key)));
    fts.fts_hits = (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM temp.search_fts WHERE search_fts MATCH '\"emile\"*'"))!.n;
  } finally {
    await db.run('DROP TABLE temp.search_fts');
  }
  return { search_ready_ms, search_key_ms, search_hits, search_text_mb, ...fts };
}
