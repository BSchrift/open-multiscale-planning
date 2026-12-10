// Times what Today, Week, Done and Notes read on a device's own database, Week's figures from it, and Search's list, after the history-scale test's first sync. The iPhone
// check page and the browser and Mac specs (frontend/e2e/history) run it in the app's page, so it goes through the same
// driver the app does. Never shipped in the app.

import { fixedClock } from '../core/clock';
import { localDate, weekStart } from '../core/dates';
import type { Db } from '../core/db';
import { HISTORY } from '../core/history-testing';
import { searchNotes } from '../core/memos';
import { notesList } from '../core/queries';
import { searchList } from '../core/search';
import { loadDoneDay } from '../ui/screens/done/data';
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
export async function timeHistoryQueries(sql: Db, now: () => number = () => performance.now()) {
  const clock = fixedClock(HISTORY.now, HISTORY.zone);
  const week = weekStart(localDate(clock.now(), HISTORY.zone));
  const time = timer(now);
  return {
    today_query_ms: await time(() => loadToday(sql, clock)),
    week_query_ms: await time(() => loadWeek(sql, clock, week)),
    // What Week works out from what it read before it draws, in the page, on every change.
    week_figures_ms: await (async () => {
      const data = await loadWeek(sql, clock, week);
      return time(async () => weekModel(data, clock));
    })(),
    done_query_ms: await time(() => loadDoneDay(sql, clock, localDate(clock.now(), HISTORY.zone))),
    notes_list_ms: await time(() => notesList(sql)),
    // A keystroke's work: the list is loaded once, and each one filters it.
    notes_search_ms: await (async () => {
      const notes = await notesList(sql);
      return time(async () => searchNotes(notes, 'émile'));
    })(),
    records: (await sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE json_type(data, '$.deleted_at') IS NOT 'text'"))!.n,
    // Which a first sync needn't bring, so the report shows them beside what came down.
    deleted_records: (await sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE json_type(data, '$.deleted_at') = 'text'"))!.n,
    ...(await timeSearch(sql, now)),
  };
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
  list.drop();

  const fts = { fts_ready_ms: null as number | null, fts_key_ms: null as number | null, fts_hits: null as number | null };
  try {
    await db.run("CREATE VIRTUAL TABLE temp.search_fts USING fts5(rid UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')");
  } catch {
    return { search_ready_ms, search_key_ms, search_hits, ...fts };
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
  return { search_ready_ms, search_key_ms, search_hits, ...fts };
}
