// The read queries behind key screens, as typed functions. They only load rows; core modules apply anything a
// filter can't express, such as repeating schedules, statuses and slot offers. For whole records, use listRecords.
//
// A reworded query can silently fall back to a scan. queries.test.ts runs EXPLAIN QUERY PLAN on each one in
// QUERY_INDEX and fails if an index it lists is no longer used, or if it scans a whole table.

import { sharedSql, tagsVersion } from './db';
import type { Sql } from './db';
import { tagsOf } from './tags';
import type { TagFilter } from './tags';
import type { Attachment, BlockOutcome, BlockResult, Instant, LocalDate, Memo, MemoHome, Milestone, Minutes, PlannedFor, Practice, Task, TaskCompletion, TaskKind, TaskSchedule, TimeBlock, TimeOfDay, WeekPick, WeekPlan } from './types';
import type { UtcRange } from './dates';
import { soonestDay, planOf } from './schedule';

/** A block as Today and Week draw it, with its task's or practice's title and its answer. */
const BLOCK_ROW = `
    SELECT b.id, b.start, b.end, b.tz, b.task_id, b.practice_id, b.started_at, b.ended_at, b.paused_at, b.paused_min,
           COALESCE(t.title, p.title) AS title,
           t.kind AS task_kind, t.start_with,
           o.result, o.remaining_min, o.logged_min
    FROM time_block b
    LEFT JOIN task t ON t.id = b.task_id
    LEFT JOIN practice p ON p.id = b.practice_id
    LEFT JOIN block_outcome o ON o.id = 'outcome:' || b.id AND o.deleted_at IS NULL`;

// The weeks pushbackLately (core/capacity.ts) counts, the last four planned and finished before :this_week, as a range of
// block starts from the first to the last. SQL has no time zones, so the range is a day wider at each end, which holds
// those weeks in any zone; Week works out each week's own blocks from it. Read in SQL, Week needn't wait for its week
// plans before sending the statements that read these, so it sends all of its statements at once (screens/week/data.ts).
const PUSHBACK_PLANS = `FROM week_plan WHERE COALESCE(finished_at, '') != '' AND deleted_at IS NULL AND week_start < :this_week`;
const PUSHBACK_FROM = `date(COALESCE(
  (SELECT week_start ${PUSHBACK_PLANS} ORDER BY week_start DESC LIMIT 1 OFFSET 3),
  (SELECT MIN(week_start) ${PUSHBACK_PLANS})), '-1 day')`;
const PUSHBACK_TO = `date((SELECT MAX(week_start) ${PUSHBACK_PLANS}), '+8 days')`;

// What the search list keeps of a record (core/search.ts): only the fields it finds and orders by, so a long history's
// read crosses the bridge as small as it can, all in one json_extract, which parses each record once.
const SEARCH_ROW = `
    SELECT id, type, json_extract(data, '$.title', '$.notes', '$.body', '$.tags', '$.kind', '$.project_id', '$.home.id', '$.task_id',
      '$.done_at', '$.cancelled_at', '$.next_due', '$.schedule.from', '$.saved_on', '$.deleted_at',
      '$.deadline', '$.planned_for.from') AS fields`;

/**
 * Finished's tag filter: with :tags a JSON list of names, a task with any of them, or every one when :match is 'all'.
 * It reads the task view's tags column, which is NULL for anything but a list, since json_each on an encrypted space's
 * ciphertext would fail the whole page.
 */
const FINISHED_TAGS = `(:tags IS NULL OR (
        SELECT COUNT(DISTINCT j.value) FROM json_each(t.tags) j WHERE j.value IN (SELECT value FROM json_each(:tags))
      ) >= CASE :match WHEN 'all' THEN json_array_length(:tags) ELSE 1 END)`;

/** A Later task whose own day is only its deadline, which says nothing of when it's for (later.ts). It has a day to come back. */
const DUE_ONLY = (r: string) => `(json_extract(${r}.data, '$.deadline') IS 1 AND json_extract(${r}.data, '$.later_until') IS NOT NULL
          AND COALESCE(json_extract(${r}.data, '$.planned_for'), json_extract(${r}.data, '$.time'), json_extract(${r}.data, '$.between_from'), json_extract(${r}.data, '$.between_to')) IS NULL)`;

/**
 * A task's data as Later reads it, from a query on records (later.ts): with later_on and later_until left out when
 * something written since says it's for now. A date given or taken off moves next_due's clock past the mark's, unless the
 * day it's back was written with it, as for a deadline moved or taken off. A plan beside a deadline has a clock of its own,
 * and a pick from :this_week on or a block not yet started at :now is a record of its own. Only marked tasks look further.
 */
const laterData = (r: string) => `CASE WHEN json_extract(${r}.data, '$.later_on') IS NOT NULL AND (
        (COALESCE(json_extract(${r}.clocks, '$.next_due'), '') > max(json_extract(${r}.clocks, '$.later_on'), COALESCE(json_extract(${r}.clocks, '$.later_until'), '')) AND NOT ${DUE_ONLY(r)})
        OR (json_extract(${r}.data, '$.planned_for') IS NOT NULL AND json_extract(${r}.clocks, '$.planned_for') > json_extract(${r}.clocks, '$.later_on'))
        OR EXISTS (SELECT 1 FROM week_pick lp WHERE lp.task_id = ${r}.id AND lp.week_start >= :this_week AND lp.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM time_block lb WHERE lb.task_id = ${r}.id AND lb.start > :now
                   AND lb.started_at IS NULL AND lb.cancelled IS NOT 1 AND lb.deleted_at IS NULL))
      THEN json_remove(${r}.data, '$.later_on', '$.later_until') ELSE ${r}.data END`;

export const SQL = {
  inbox: `
    SELECT id, title, estimate_min, notes IS NOT NULL AND notes != '' AS has_notes, tags, schedule, deadline, time, between_from, between_to, planned_for,
      (SELECT b.start FROM time_block b WHERE b.task_id = task.id AND b.cancelled IS NOT 1 AND b.deleted_at IS NULL ORDER BY b.start LIMIT 1) AS block_start,
      (SELECT b.end FROM time_block b WHERE b.task_id = task.id AND b.cancelled IS NOT 1 AND b.deleted_at IS NULL ORDER BY b.start LIMIT 1) AS block_end
    FROM task
    WHERE kind = 'inbox'
      AND done_at IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL
    ORDER BY sort_order, id`,

  inboxCount: `
    SELECT COUNT(*) AS n
    FROM task
    WHERE kind = 'inbox'
      AND done_at IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL`,

  inboxIds: `
    SELECT id
    FROM task
    WHERE kind = 'inbox'
      AND done_at IS NULL AND cancelled_at IS NULL AND deleted_at IS NULL`,

  blocks: `${BLOCK_ROW}
    WHERE b.start >= :from_utc AND b.start < :to_utc
      AND b.cancelled IS NOT 1 AND b.deleted_at IS NULL
    ORDER BY b.start`,

  block: `${BLOCK_ROW}
    WHERE b.id = :id
      AND b.cancelled IS NOT 1 AND b.deleted_at IS NULL`,

  // The join names an answer by its block both ways, so whichever SQLite starts from, the other is found by its id. With
  // only b.id = o.block_id, starting from open tasks, as the statistics of a long history lead it to, read every answer
  // again for each block.
  queue: `
    SELECT t.id, t.title, t.kind, t.project_id, b.id AS block_id, b.start AS block_start, b.end AS block_end,
           o.answered_at, o.result, o.remaining_min
    FROM block_outcome o
    JOIN time_block b ON b.id = o.block_id AND o.id = 'outcome:' || b.id
    JOIN task t ON t.id = b.task_id
    WHERE o.result IN ('partly', 'not')
      AND o.deleted_at IS NULL AND o.dropped_at IS NULL
      AND t.done_at IS NULL AND t.cancelled_at IS NULL AND t.deleted_at IS NULL
      AND t.kind IS NOT 'planning'
      AND NOT EXISTS (
        SELECT 1 FROM time_block later
        WHERE later.task_id = t.id AND later.start > b.start
          AND later.cancelled IS NOT 1 AND later.deleted_at IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM task_completion c
        WHERE c.task_id = t.id AND c.deleted_at IS NULL
          AND julianday(c.done_at) >= julianday(b.start))`,

  // A search reads them all, LIMIT -1, and matches in JavaScript (core/search.ts), as SQL can't fold accents.
  finished: `
    SELECT c.id, c.task_id, t.title, t.notes, t.tags, c.done_at,
           json_extract(t.became, '$.type') AS became_type, json_extract(t.became, '$.id') AS became_id
    FROM task_completion c
    JOIN task t ON t.id = c.task_id
    WHERE c.deleted_at IS NULL
      AND ${FINISHED_TAGS}
    ORDER BY c.done_at DESC
    LIMIT :limit OFFSET :offset`,

  finishedCount: `
    SELECT COUNT(*) AS n
    FROM task_completion c
    JOIN task t ON t.id = c.task_id
    WHERE c.deleted_at IS NULL
      AND ${FINISHED_TAGS}`,

  taskAttachments: `
    SELECT id, task_id, kind, name, url, size, type, sha256, uploaded_at, deleted_at
    FROM attachment
    WHERE task_id = :task_id AND deleted_at IS NULL
    ORDER BY id`,

  memoAttachments: `
    SELECT id, task_id, memo_id, kind, name, url, size, type, sha256, uploaded_at, deleted_at
    FROM attachment
    WHERE memo_id = :memo_id AND deleted_at IS NULL
    ORDER BY id`,

  // Within a day, by id, so by when each was written: one saved from the Inbox by when its item was captured, whose id it
  // has after "note:" (records.noteId).
  notes: `
    SELECT id, title, body, saved_on, home, show_on, tags, deleted_at
    FROM memo
    WHERE deleted_at IS NULL
    ORDER BY saved_on DESC, replace(id, 'note:', '') DESC`,

  notesForDay: `
    SELECT id, title, body, saved_on, home, show_on, tags, deleted_at
    FROM memo
    WHERE deleted_at IS NULL AND show_on = :day
    ORDER BY saved_on DESC, replace(id, 'note:', '') DESC`,

  // Not a save that was undone. One from the Inbox is named for its item, after "note:" (memos.noteId), which is back
  // there or wherever it went next; one written as a note has lost its saved day (memos.addNote).
  deletedNotes: `
    SELECT id, title, body, saved_on, home, show_on, tags, deleted_at
    FROM memo m
    WHERE deleted_at IS NOT NULL AND (saved_on IS NOT NULL OR id LIKE 'note:%')
      AND NOT EXISTS (SELECT 1 FROM task t WHERE t.id = substr(m.id, 6) AND t.deleted_at IS NULL)
    ORDER BY deleted_at DESC, id DESC`,

  // Each tag on a live task or note, with how many have it. Only a list holds tags: a value that isn't one, such as an
  // encrypted space's ciphertext, adds none, and json_each reads it from the record, where a string can't fail it.
  tagList: `
    SELECT j.value AS tag, COUNT(DISTINCT r.id) AS n
    FROM records r, json_each(r.data, '$.tags') j
    WHERE r.type IN ('task', 'memo') AND json_type(r.data, '$.tags') = 'array'
      AND json_extract(r.data, '$.deleted_at') IS NULL AND j.type = 'text'
    GROUP BY j.value
    ORDER BY j.value`,

  // Settings › Tags: each tag on a live task or note, with how many tasks and how many notes have it, A to Z.
  tagCounts: `
    SELECT j.value AS tag,
      COUNT(DISTINCT CASE WHEN r.type = 'task' THEN r.id END) AS tasks,
      COUNT(DISTINCT CASE WHEN r.type = 'memo' THEN r.id END) AS notes
    FROM records r, json_each(r.data, '$.tags') j
    WHERE r.type IN ('task', 'memo') AND json_type(r.data, '$.tags') = 'array'
      AND json_extract(r.data, '$.deleted_at') IS NULL AND j.type = 'text'
    GROUP BY j.value
    ORDER BY j.value`,

  // Every task and note, deleted ones included, whose tags hold any of :tags, a JSON list: what a rename, merge or delete
  // of a tag rewrites. A value that isn't a list is never one of them.
  taggedWith: `
    SELECT DISTINCT r.id, r.type, json_extract(r.data, '$.tags') AS tags, json_extract(r.data, '$.deleted_at') IS NOT NULL AS deleted
    FROM records r, json_each(r.data, '$.tags') j
    WHERE r.type IN ('task', 'memo') AND json_type(r.data, '$.tags') = 'array' AND j.value IN (SELECT value FROM json_each(:tags))`,

  // Each tag on any task or note, deleted ones included, since a deleted one can come back with its tags.
  heldTags: `
    SELECT DISTINCT j.value AS tag
    FROM records r, json_each(r.data, '$.tags') j
    WHERE r.type IN ('task', 'memo') AND json_type(r.data, '$.tags') = 'array' AND j.type = 'text'`,

  noteAttachments: `
    SELECT memo_id, kind, COUNT(*) AS n
    FROM attachment
    WHERE memo_id IS NOT NULL AND deleted_at IS NULL
    GROUP BY memo_id, kind`,

  oneOffs: `
    SELECT id, ${laterData('records')} AS data
    FROM records
    WHERE type = 'task' AND json_extract(data, '$.kind') = 'one_off'
      AND json_extract(data, '$.deleted_at') IS NULL AND json_extract(data, '$.cancelled_at') IS NULL
      AND (json_extract(data, '$.done_at') IS NULL OR json_extract(data, '$.done_at') >= :since)
    ORDER BY id`,

  laterOfProject: `
    SELECT id, ${laterData('records')} AS data
    FROM records
    WHERE type = 'task' AND json_extract(data, '$.project_id') = :project_id AND json_extract(data, '$.later_on') IS NOT NULL`,

  laterTask: `
    SELECT id, ${laterData('records')} AS data
    FROM records
    WHERE id = :id AND type = 'task'`,

  completionsSince: `
    SELECT id, task_id, done_at, previous_next, deleted_at
    FROM task_completion
    WHERE done_at >= :since AND deleted_at IS NULL`,

  // Deleted ones too, so a task deleted since still names its finish while its tombstone lasts.
  doneTasks: `
    SELECT id, data
    FROM records
    WHERE type = 'task'
      AND json_extract(data, '$.done_at') >= :from_utc AND json_extract(data, '$.done_at') < :to_utc`,

  doneCompletions: `
    SELECT id, task_id, done_at, deleted_at
    FROM task_completion
    WHERE done_at >= :from_utc AND done_at < :to_utc AND deleted_at IS NULL`,

  metMilestones: `
    SELECT id, data
    FROM records
    WHERE type = 'milestone'
      AND json_extract(data, '$.met_at') >= :from_utc AND json_extract(data, '$.met_at') < :to_utc`,

  // What was finished in a range, newest first: tasks, one offs' finishes and milestones marked met, each from its own
  // index and no further than the limit. CROSS JOIN keeps the finishes first, in their index's order. A one off that's
  // done is there by its completion, or once that has gone (docs/retention.md) by its task.
  finishesBetween: `
    SELECT type, id, at FROM (
      SELECT * FROM (
        SELECT 'task' AS type, t.id, t.done_at AS at FROM task t
        WHERE t.done_at >= :since AND t.done_at < :before AND t.kind IS NOT 'planning' AND t.became IS NULL AND ${FINISHED_TAGS}
          AND NOT EXISTS (SELECT 1 FROM task_completion c WHERE c.task_id = t.id AND c.done_at = t.done_at AND c.deleted_at IS NULL)
        ORDER BY t.done_at DESC LIMIT :limit)
      UNION ALL SELECT * FROM (
        SELECT 'task_completion', c.id, c.done_at FROM task_completion c CROSS JOIN task t ON t.id = c.task_id
        WHERE c.done_at >= :since AND c.done_at < :before AND c.deleted_at IS NULL AND t.became IS NULL AND ${FINISHED_TAGS}
        ORDER BY c.done_at DESC LIMIT :limit)
      UNION ALL SELECT * FROM (
        SELECT 'milestone', id, met_at FROM milestone
        WHERE met_at >= :since AND met_at < :before AND :tags IS NULL
        ORDER BY met_at DESC LIMIT :limit))
    ORDER BY at DESC, id DESC LIMIT :limit`,

  // Every task under these milestones, given with their projects, deleted ones too.
  tasksOfMilestones: `
    SELECT id, data
    FROM records
    WHERE type = 'task' AND json_extract(data, '$.project_id') IN (SELECT value FROM json_each(:projects))
      AND json_extract(data, '$.milestone_id') IN (SELECT value FROM json_each(:ids))`,

  // The blocks of these tasks answered Done, which say what zone each was finished in.
  doneBlocks: `
    SELECT b.id, b.task_id, b.start, b.end, b.tz, o.result
    FROM time_block b CROSS JOIN block_outcome o ON o.id = 'outcome:' || b.id
    WHERE b.task_id IN (SELECT value FROM json_each(:ids)) AND o.result = 'done' AND o.deleted_at IS NULL
      AND b.cancelled IS NOT 1 AND b.deleted_at IS NULL`,

  // When records given by id were finished, and what else a page of everything done holds them for: a block's start and
  // the milestone a task is in or the task a finish or block is of.
  finishTimes: `
    SELECT id, COALESCE(json_extract(data, '$.done_at'), json_extract(data, '$.met_at'),
        CASE type WHEN 'time_block' THEN json_extract(data, '$.start') END) AS at,
      COALESCE(json_extract(data, '$.milestone_id'), json_extract(data, '$.task_id')) AS home
    FROM records
    WHERE id IN (SELECT value FROM json_each(:ids))`,

  // How many finishes there are for each set of tags, for the tag filter's counts. A one off's is its task's and its
  // completion's at one time, which UNION makes one. The + keeps the Mac app's SQLite, which merges a UNION in order, from
  // reading every completion by its task to have that order.
  finishTags: `
    SELECT t.tags, COUNT(*) AS n
    FROM (SELECT id, done_at FROM task WHERE done_at > ''
      UNION SELECT +task_id, done_at FROM task_completion WHERE done_at > '' AND deleted_at IS NULL) f
    CROSS JOIN task t ON t.id = f.id
    WHERE t.kind IS NOT 'planning' AND t.became IS NULL
    GROUP BY t.tags`,

  tasksOfProject: `
    SELECT id, data
    FROM records
    WHERE type = 'task' AND json_extract(data, '$.project_id') = :project_id`,

  // In no order: Capture sorts them.
  openTasks: `
    SELECT id, data FROM records
    WHERE type = 'task' AND json_extract(data, '$.done_at') IS NULL AND json_extract(data, '$.cancelled_at') IS NULL
      AND json_extract(data, '$.deleted_at') IS NULL`,

  projectTasks: `
    SELECT id, ${laterData('records')} AS data
    FROM records
    WHERE type = 'task'
      AND json_extract(data, '$.project_id') IN (
        SELECT id FROM project WHERE state IN ('active', 'paused') AND deleted_at IS NULL)
      AND json_extract(data, '$.deleted_at') IS NULL
    ORDER BY id`,

  // The tasks Today or Week shows, rather than all of them: open ones; those finished since :done_from; every task of an
  // active project, done and cancelled ones too, which plan.plannable needs for a milestone's progress; those named by
  // blocks starting in the range or in the weeks pushbackLately counts before :this_week; and those picked for :week. A
  // null leaves its part out.
  shownTasks: `
    SELECT id, data FROM records
    WHERE type = 'task' AND json_extract(data, '$.done_at') IS NULL AND json_extract(data, '$.cancelled_at') IS NULL
      AND json_extract(data, '$.deleted_at') IS NULL
    UNION
    SELECT id, data FROM records
    WHERE type = 'task' AND json_extract(data, '$.done_at') >= :done_from AND json_extract(data, '$.deleted_at') IS NULL
    UNION
    SELECT id, data FROM records
    WHERE type = 'task'
      AND json_extract(data, '$.project_id') IN (SELECT id FROM project WHERE state = 'active' AND deleted_at IS NULL)
      AND json_extract(data, '$.deleted_at') IS NULL
    UNION
    SELECT id, data FROM records
    WHERE type = 'task' AND json_extract(data, '$.deleted_at') IS NULL
      AND id IN (
        SELECT task_id FROM time_block WHERE start >= :from_utc AND start < :to_utc
        UNION ALL
        SELECT task_id FROM time_block WHERE start >= ${PUSHBACK_FROM} AND start < ${PUSHBACK_TO}
        UNION ALL
        SELECT task_id FROM week_pick WHERE week_start = :week)
    ORDER BY id`,

  // The milestones of active projects, the only ones Today and Week plan with.
  activeMilestones: `
    SELECT id, data FROM records
    WHERE type = 'milestone' AND json_extract(data, '$.deleted_at') IS NULL
      AND json_extract(data, '$.project_id') IN (SELECT id FROM project WHERE state = 'active' AND deleted_at IS NULL)
    ORDER BY id`,

  // The milestones of active and paused projects, which Plan your week's project cards and their status draw.
  projectMilestones: `
    SELECT id, data FROM records
    WHERE type = 'milestone' AND json_extract(data, '$.deleted_at') IS NULL
      AND json_extract(data, '$.project_id') IN (SELECT id FROM project WHERE state IN ('active', 'paused') AND deleted_at IS NULL)
    ORDER BY id`,

  // Today's week plan and the one finished last, which the queue checks against.
  todayPlans: `
    SELECT id, data FROM records
    WHERE type = 'week_plan' AND json_extract(data, '$.deleted_at') IS NULL
      AND (json_extract(data, '$.week_start') = :week
        OR id = (
          SELECT id FROM week_plan WHERE COALESCE(finished_at, '') != '' AND deleted_at IS NULL
          ORDER BY finished_at DESC, id LIMIT 1))
    ORDER BY id`,

  // The picks of :week and of the week of the plan finished last, which the queue checks against.
  weekPicks: `
    SELECT id, data FROM records
    WHERE type = 'week_pick'
      AND json_extract(data, '$.week_start') IN (:week, (
        SELECT week_start FROM week_plan WHERE COALESCE(finished_at, '') != '' AND deleted_at IS NULL
        ORDER BY finished_at DESC, id LIMIT 1))
      AND json_extract(data, '$.deleted_at') IS NULL
    ORDER BY id`,

  pushbackBlocks: `
    SELECT id, data FROM records
    WHERE type = 'time_block' AND json_extract(data, '$.start') >= ${PUSHBACK_FROM} AND json_extract(data, '$.start') < ${PUSHBACK_TO}
      AND json_extract(data, '$.deleted_at') IS NULL
    ORDER BY id`,

  pushbackOutcomes: `
    SELECT id, data FROM records
    WHERE type = 'block_outcome' AND json_extract(data, '$.deleted_at') IS NULL
      AND id IN (SELECT 'outcome:' || id FROM time_block WHERE start >= ${PUSHBACK_FROM} AND start < ${PUSHBACK_TO})
    ORDER BY id`,

  // The blocks starting in a range and their answers, cancelled blocks too, for analytics of a week: the More page's line.
  rangeBlocks: `
    SELECT id, data FROM records
    WHERE type = 'time_block' AND json_extract(data, '$.start') >= :from_utc AND json_extract(data, '$.start') < :to_utc
      AND json_extract(data, '$.deleted_at') IS NULL
    ORDER BY id`,

  rangeOutcomes: `
    SELECT id, data FROM records
    WHERE type = 'block_outcome' AND json_extract(data, '$.deleted_at') IS NULL
      AND id IN (SELECT 'outcome:' || id FROM time_block WHERE start >= :from_utc AND start < :to_utc)
    ORDER BY id`,

  // The practices kept.ts judges, with their clocks and the start of each one's first session. A session's id starts with
  // its practice's and ends in its day (practiceSessionId), so the first is found by id, however long the history.
  keptPractices: `
    SELECT p.id, p.data, p.clocks, (
      SELECT json_extract(s.data, '$.start') FROM records s
      WHERE s.id >= 'session:' || p.id || ':' AND s.id < 'session:' || p.id || ';' AND json_extract(s.data, '$.deleted_at') IS NULL
      ORDER BY s.id LIMIT 1) AS first
    FROM records p
    WHERE p.type = 'practice' AND json_extract(p.data, '$.deleted_at') IS NULL AND json_extract(p.data, '$.state') IS NOT 'ended'
    ORDER BY p.id`,

  futureBlocks: `
    SELECT id, task_id, practice_id, start, end, tz, started_at, ended_at, cancelled, deleted_at
    FROM time_block
    WHERE task_id = :task_id AND start > :now
      AND started_at IS NULL AND cancelled IS NOT 1 AND deleted_at IS NULL`,

  taskBlocks: `
    SELECT id, task_id, practice_id, start, end, tz, started_at, ended_at, cancelled, deleted_at
    FROM time_block
    WHERE task_id = :task_id AND cancelled IS NOT 1 AND deleted_at IS NULL
    ORDER BY start`,

  futurePicks: `
    SELECT id, week_start, task_id, minutes, deleted_at
    FROM week_pick
    WHERE task_id = :task_id AND week_start >= :week_start AND deleted_at IS NULL`,

  weekPractices: `
    SELECT id, task_id, practice_id, start, end, tz, started_at, ended_at, cancelled, deleted_at
    FROM time_block
    WHERE start >= :from_utc AND start < :to_utc
      AND practice_id IS NOT NULL AND deleted_at IS NULL`,

  // When each goal last changed: the newest wall time among the field clocks of every record under it, deleted ones
  // too. That is the goal, its projects with their milestones, tasks and completions, its practices, and the blocks of
  // those tasks and practices with their answers. Answering Still a goal? (or undoing that) writes only the goal's own
  // state and its expiry, which follows the state, so those fields don't count. A clock starts with its wall time,
  // zero-padded to 13 digits (formatClock), so the newest sorts last as text. Worked out here, so a row a goal crosses
  // to the page, not every record's clocks; and each record's newest first, so the grouping sorts a row a record.
  goalChanges: `
    SELECT goal, substr(MAX((SELECT MAX(value) FROM json_each(g.clocks) WHERE NOT (g.own AND key IN ('state', 'not_now_until', 'expires_at')))), 1, 13) AS wall
    FROM (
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
      LEFT JOIN practice pr ON pr.id = b.practice_id WHERE r.type = 'block_outcome'
    ) g
    WHERE goal IS NOT NULL
    GROUP BY goal HAVING wall IS NOT NULL`,

  // What the stretch review asks Keep or Delete of (core/backlog.ts backlogTouches): each open task in a goal's backlog,
  // whose ids all start backlog:, and each open Later one off, with its clocks, latest pick's week and latest block's
  // start. Picks and blocks are each read once, for those tasks alone, beside the tasks' rows and grouped with them, so
  // no join needs an index made on the fly: picks have none by task.
  untouched: `
    WITH bt AS (
      SELECT id, clocks FROM records
      WHERE type = 'task' AND json_extract(data, '$.project_id') >= 'backlog:' AND json_extract(data, '$.project_id') < 'backlog;'
        AND json_extract(data, '$.done_at') IS NULL AND json_extract(data, '$.cancelled_at') IS NULL
        AND json_extract(data, '$.deleted_at') IS NULL
      UNION ALL
      SELECT id, clocks FROM records
      WHERE type = 'task' AND json_extract(data, '$.kind') = 'one_off' AND json_extract(data, '$.later_on') IS NOT NULL
        AND json_extract(data, '$.done_at') IS NULL AND json_extract(data, '$.cancelled_at') IS NULL
        AND json_extract(data, '$.deleted_at') IS NULL)
    SELECT id, MAX(clocks) AS clocks, MAX(picked) AS picked, MAX(placed) AS placed FROM (
      SELECT id, clocks, NULL AS picked, NULL AS placed FROM bt
      UNION ALL SELECT task_id, NULL, week_start, NULL FROM week_pick WHERE deleted_at IS NULL AND task_id IN (SELECT id FROM bt)
      UNION ALL SELECT task_id, NULL, NULL, start FROM time_block WHERE deleted_at IS NULL AND task_id IN (SELECT id FROM bt))
    GROUP BY id`,

  // Everything Search finds, and the names of the places they live in, live ones only.
  // Tasks are most of these, so the planner can judge a scan as quick, which it isn't once blocks outnumber them.
  searchList: `${SEARCH_ROW}
    FROM records INDEXED BY records_by_type
    WHERE type IN ('task', 'memo', 'task_completion', 'project', 'objective', 'practice')
      AND json_extract(data, '$.deleted_at') IS NULL`,

  // The records a change named, deleted ones too, so the list lets them go.
  searchChanged: `${SEARCH_ROW}
    FROM records
    WHERE id IN (SELECT value FROM json_each(:ids))`,
} as const;

/**
 * Every index each query must use. Lookups by record type or id need no entry, because the test also fails on any
 * full scan. Finished has no index of its own: it stays fast through the type index alone.
 */
export const QUERY_INDEX = {
  inbox: ['task_kind', 'block_task'],
  inboxCount: ['task_kind'],
  inboxIds: ['task_kind'],
  blocks: ['block_start'],
  block: [],
  // Which side it starts from is the planner's choice, by the statistics: answers by their result, or blocks, or open tasks.
  queue: ['block_task', 'completion_task'],
  finished: [],
  finishedCount: [],
  taskAttachments: [],
  memoAttachments: [],
  notes: [],
  notesForDay: ['memo_show_on'],
  deletedNotes: [],
  tagList: ['records_by_type'],
  tagCounts: ['records_by_type'],
  taggedWith: ['records_by_type'],
  heldTags: ['records_by_type'],
  noteAttachments: [],
  oneOffs: ['task_kind', 'pick_week', 'block_task'],
  laterOfProject: ['task_project', 'pick_week', 'block_task'],
  laterTask: ['pick_week', 'block_task'],
  completionsSince: [],
  doneTasks: ['task_done'],
  doneCompletions: ['completion_done'],
  metMilestones: ['milestone_met'],
  finishesBetween: ['task_done', 'completion_done', 'milestone_met'],
  tasksOfMilestones: ['task_project'],
  doneBlocks: ['block_task'],
  finishTimes: [],
  finishTags: ['task_done', 'completion_done'],
  tasksOfProject: ['task_project'],
  openTasks: [],
  projectTasks: ['task_project', 'pick_week', 'block_task'],
  shownTasks: ['task_done', 'task_project', 'block_start', 'pick_week'],
  activeMilestones: [],
  projectMilestones: [],
  todayPlans: [],
  weekPicks: ['pick_week'],
  pushbackBlocks: ['block_start'],
  pushbackOutcomes: ['block_start'],
  rangeBlocks: ['block_start'],
  rangeOutcomes: ['block_start'],
  keptPractices: ['records_by_type'],
  futureBlocks: ['block_task'],
  taskBlocks: ['block_task'],
  futurePicks: ['pick_week'],
  weekPractices: ['block_start'],
  goalChanges: [],
  untouched: ['task_project', 'task_kind', 'block_task'],
  searchList: ['records_by_type'],
  searchChanged: [],
} as const satisfies Record<keyof typeof SQL, readonly string[]>;

export interface InboxRow {
  id: string;
  title: string;
  estimate_min: Minutes | null;
  /** 1 when it has a description. */
  has_notes: number;
  tags: string[];
  /** Its first block still on the calendar, which hold to create gives it. */
  block_start: Instant | null;
  block_end: Instant | null;
  /** Its day or time range and its deadline, from Capture: the row says them, and those rows come first. */
  schedule: TaskSchedule | null;
  deadline: true | null;
  time: TimeOfDay | null;
  between_from: TimeOfDay | null;
  between_to: TimeOfDay | null;
  planned_for: PlannedFor | null;
}

/** A task's attachments, in the order they were added. */
export function taskAttachments(sql: Sql, taskId: string): Promise<Attachment[]> {
  return sql.all<Attachment>(SQL.taskAttachments, { task_id: taskId });
}

/** A note's attachments, in the order they were added. */
export function memoAttachments(sql: Sql, memoId: string): Promise<Attachment[]> {
  return sql.all<Attachment>(SQL.memoAttachments, { memo_id: memoId });
}

/** A note in a list, with what's attached to it. */
export interface NoteRow extends Required<Pick<Memo, 'id' | 'title' | 'body' | 'saved_on' | 'home' | 'show_on' | 'deleted_at'>> {
  tags: string[];
  photos: number;
  links: number;
  files: number;
}

const HOME_TYPES: readonly unknown[] = ['objective', 'project', 'practice'] satisfies MemoHome['type'][];

/**
 * A note's home as its view holds it, an object as JSON text, read defensively: anything else another device or a newer
 * app sent, such as another type of home or not an object at all, is no home. One that's gone the screens leave out.
 */
function readHome(value: unknown): MemoHome | null {
  let home: unknown = value;
  try {
    if (typeof value === 'string') home = JSON.parse(value);
  } catch {
    return null;
  }
  if (!home || typeof home !== 'object') return null;
  const { type, id } = home as Record<string, unknown>;
  return HOME_TYPES.includes(type) && typeof id === 'string' ? { type: type as MemoHome['type'], id } : null;
}

/** Tags as a view holds them: a list as JSON text, or NULL for any other value (db.ts), so it never parses ciphertext. */
const readTags = (column: unknown): string[] => (typeof column === 'string' ? tagsOf(JSON.parse(column)) : []);

async function withAttachments(sql: Sql, memos: Promise<Memo[]>): Promise<NoteRow[]> {
  const counts = new Map<string, Record<string, number>>();
  for (const c of await sql.all<{ memo_id: string; kind: string; n: number }>(SQL.noteAttachments)) {
    counts.set(c.memo_id, { ...counts.get(c.memo_id), [c.kind]: c.n });
  }
  return (await memos).map((m) => {
    const n = counts.get(m.id) ?? {};
    return {
      id: m.id,
      title: m.title,
      body: m.body ?? null,
      saved_on: m.saved_on ?? null,
      home: readHome(m.home),
      show_on: m.show_on ?? null,
      deleted_at: m.deleted_at ?? null,
      tags: readTags(m.tags),
      photos: n.photo ?? 0,
      links: n.link ?? 0,
      files: n.file ?? 0,
    };
  });
}

/** Every note, newest first. Search filters these in JavaScript (core/search.ts). */
export function notesList(sql: Sql): Promise<NoteRow[]> {
  return withAttachments(sql, sql.all<Memo>(SQL.notes));
}

/** The notes to show on Today on a day, which only the person sets. */
export function notesForDay(sql: Sql, day: LocalDate): Promise<NoteRow[]> {
  return withAttachments(sql, sql.all<Memo>(SQL.notesForDay, { day }));
}

/** Notes deleted and not yet gone, latest first, for Recently deleted. */
export function deletedNotes(sql: Sql): Promise<NoteRow[]> {
  return withAttachments(sql, sql.all<Memo>(SQL.deletedNotes));
}

/** A JSON object column, or null for anything else, such as an encrypted space's ciphertext. */
const readObject = <T>(column: unknown): T | null => {
  if (typeof column !== 'string') return null;
  try {
    const value: unknown = JSON.parse(column);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as T) : null;
  } catch {
    return null;
  }
};

export async function inboxTasks(sql: Sql): Promise<InboxRow[]> {
  return (await sql.all<InboxRow>(SQL.inbox)).map((row) => ({
    ...row,
    tags: readTags(row.tags),
    schedule: readObject<TaskSchedule>(row.schedule),
    deadline: row.deadline ? (true as const) : null,
    planned_for: readObject<PlannedFor>(row.planned_for),
  }));
}

/**
 * The Inbox as its list shows it: the items given a day or a deadline first, by the sooner, a time range before the
 * day's others by its start, then the rest in their own order. Process keeps the Inbox's own order, so an item given a day there stays put.
 */
export function datedFirst(rows: readonly InboxRow[]): InboxRow[] {
  const key = (r: InboxRow) => {
    const [plan, day] = [planOf(r), soonestDay(r)];
    return day ? `${day} ${String(plan?.between && day === plan.from ? (plan.between.from ?? 0) : 24 * 60).padStart(4, '0')}` : '~';
  };
  // Array sort is stable, so each part keeps the Inbox's own order.
  return [...rows].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** Each tag on a live task or note, with how many have it, by name. Read when something lists tags, never as a screen changes. */
export function tagList(sql: Sql): Promise<{ tag: string; n: number }[]> {
  return sql.all(SQL.tagList);
}

export function tagCounts(sql: Sql): Promise<{ tag: string; tasks: number; notes: number }[]> {
  return sql.all(SQL.tagCounts);
}

const tagLists = new WeakMap<Sql, { version: number; list: Promise<{ tag: string; n: number }[]>; read?: { tag: string; n: number }[] }>();

/**
 * tagList for the screens that list tags, which read again on every change: it's read again only after a change that
 * may have changed the tags (tagsVersion in core/db.ts), from this device or another, and shared by every screen until
 * then, since it reads every task and note. A Sql that isn't a database made by createDb reads it each time. A screen's
 * read (Db.reading) shares the database's, which no screen's read stopping can stop.
 */
export function cachedTagList(read: Sql): Promise<{ tag: string; n: number }[]> {
  const sql = sharedSql(read);
  const version = tagsVersion(sql);
  if (version === undefined) return tagList(sql);
  const held = tagLists.get(sql);
  if (held?.version === version) return held.list;
  const list = tagList(sql);
  const entry: { version: number; list: typeof list; read?: Awaited<typeof list> } = { version, list };
  tagLists.set(sql, entry);
  list.then(
    (read) => {
      entry.read = read;
    },
    // A read that failed is read again next time.
    () => {
      if (tagLists.get(sql) === entry) tagLists.delete(sql);
    },
  );
  return list;
}

/** What cachedTagList last read, while still current, so a screen opened again has its tags from its first frame. */
export function heldTagList(read: Sql): { tag: string; n: number }[] | undefined {
  const sql = sharedSql(read);
  const held = tagLists.get(sql);
  return held && held.version === tagsVersion(sql) ? held.read : undefined;
}

/** A record as the search list reads it (core/search.ts). */
export interface SearchRow {
  id: string;
  type: string;
  title: string | null;
  /** A task's description or a note's body. */
  text: string | null;
  /** Only a list is tags (tagsOf). */
  tags: unknown;
  kind: string | null;
  /** A task's project, or a note's goal, project or practice. */
  home: string | null;
  /** A repeat finish's task. */
  task_id: string | null;
  done_at: Instant | null;
  cancelled_at: Instant | null;
  /** An open task's next date, or a note's saved day. */
  day: LocalDate | null;
  deleted: boolean;
}

/** Every live record the search list holds, or, given ids, those records as they now are, deleted ones too. */
export async function searchRows(sql: Sql, ids?: readonly string[]): Promise<SearchRow[]> {
  const rows = await sql.all<{ id: string; type: string; fields: string }>(ids ? SQL.searchChanged : SQL.searchList, ids ? { ids: JSON.stringify(ids) } : {});
  return rows.map(({ id, type, fields }) => {
    const [title, notes, body, tags, kind, project, home, task, done, cancelled, due, from, saved, deleted, deadline, planned] = JSON.parse(fields) as unknown[];
    const text = (x: unknown) => (typeof x === 'string' ? x : null);
    return {
      id,
      type,
      title: text(title),
      text: text(notes) ?? text(body),
      tags,
      kind: text(kind),
      home: text(project) ?? text(home),
      task_id: text(task),
      done_at: text(done),
      cancelled_at: text(cancelled),
      // The day it's planned for, else its deadline.
      day: (deadline === true && from ? text(planned) : null) ?? text(due) ?? text(from) ?? text(saved),
      deleted: deleted != null,
    };
  });
}

export async function inboxCount(sql: Sql): Promise<number> {
  return (await sql.get<{ n: number }>(SQL.inboxCount))?.n ?? 0;
}

/** The open Inbox items' ids, which say when each was made (idMs). */
export async function inboxIds(sql: Sql): Promise<string[]> {
  return (await sql.all<{ id: string }>(SQL.inboxIds)).map((r) => r.id);
}

export interface BlockRow {
  id: string;
  start: Instant;
  end: Instant;
  tz: string | null;
  task_id: string | null;
  practice_id: string | null;
  started_at: Instant | null;
  ended_at: Instant | null;
  paused_at?: Instant | null;
  paused_min?: Minutes | null;
  title: string | null;
  task_kind: TaskKind | null;
  /** Its task's line on where to start; read it through startLine (startWith.ts). */
  start_with?: string | null;
  result: BlockResult | null;
  /** The answer's time left, after Partly, and minutes logged, for a practice. */
  remaining_min?: Minutes | null;
  logged_min?: Minutes | null;
}

/** Today and Week: turn the local day or week into a range with dayRange or weekRange. */
export function blocksInRange(sql: Sql, range: UtcRange): Promise<BlockRow[]> {
  return sql.all<BlockRow>(SQL.blocks, { from_utc: range.from_utc, to_utc: range.to_utc });
}

/** One block, as blocksInRange has it, for a popup opened from somewhere that names it, such as the Now card. */
export async function blockRow(sql: Sql, id: string): Promise<BlockRow | undefined> {
  return (await sql.all<BlockRow>(SQL.block, { id }))[0];
}

export interface QueueRow {
  id: string;
  title: string;
  kind: TaskKind;
  project_id: string | null;
  block_id: string;
  block_start: Instant;
  block_end: Instant;
  answered_at: Instant;
  result: 'partly' | 'not';
  remaining_min: Minutes | null;
}

/** Needs a new time: work answered Partly or Not done, still open, not dropped, with no later block and no finish since. */
export function needsNewTime(sql: Sql): Promise<QueueRow[]> {
  return sql.all<QueueRow>(SQL.queue);
}

export interface FinishedRow {
  id: string;
  task_id: string;
  title: string;
  /** Its task's description, which a search finds it by, with its tags. */
  notes: string | null;
  done_at: Instant;
  /** What an Inbox item became, as Task.became has it. */
  became_type: 'project' | 'practice' | 'objective' | null;
  became_id: string | null;
  /** Its task's tags. */
  tags: string[];
}

/** The tag filter as Finished's predicate takes it: the tags as one JSON list, or null for every task, and Any or All. */
const tagParams = (filter: TagFilter | null | undefined) =>
  filter?.tags.length ? { tags: JSON.stringify(filter.tags), match: filter.match } : { tags: null, match: 'any' };

/** Completions newest first, ten at a time, or every one with limit -1; with tags chosen, those whose task has them. */
export async function finishedTasks(sql: Sql, params: { offset?: number; limit?: number; tags?: TagFilter | null } = {}): Promise<FinishedRow[]> {
  const rows = await sql.all<FinishedRow>(SQL.finished, { limit: params.limit ?? 10, offset: params.offset ?? 0, ...tagParams(params.tags) });
  return rows.map((row) => ({ ...row, tags: readTags(row.tags) }));
}

export async function finishedCount(sql: Sql, params: { tags?: TagFilter | null } = {}): Promise<number> {
  return (await sql.get<{ n: number }>(SQL.finishedCount, tagParams(params.tags)))?.n ?? 0;
}

/**
 * One offs still open, or finished since the start of today, as whole records for schedule.oneOffRows, read for Later as
 * of this week's start and now (later.ts).
 */
export async function oneOffTasks(sql: Sql, params: { since: Instant; this_week: LocalDate; now: Instant }): Promise<Task[]> {
  const rows = await sql.all<{ id: string; data: string }>(SQL.oneOffs, { since: params.since, this_week: params.this_week, now: params.now });
  return rows.map(({ id, data }) => ({ ...(JSON.parse(data) as Omit<Task, 'id'>), id }));
}

/** A project's marked tasks, such as a goal's backlog's, as Later reads them as of this week's start and now (later.ts). */
export async function laterOfProject(sql: Sql, params: { project_id: string; this_week: LocalDate; now: Instant }): Promise<Task[]> {
  return wholeRecords<Task>(await sql.all(SQL.laterOfProject, params));
}

/** One task as Later reads it as of this week's start and now (later.ts), as a task's popup shows it. */
export async function laterTask(sql: Sql, params: { id: string; this_week: LocalDate; now: Instant }): Promise<Task | undefined> {
  const row = await sql.get<{ id: string; data: string }>(SQL.laterTask, params);
  return row && { ...(JSON.parse(row.data) as Omit<Task, 'id'>), id: row.id };
}

/** Finishes since a time, such as the start of today, for the ticks a list shows. */
export function completionsSince(sql: Sql, params: { since: Instant }): Promise<TaskCompletion[]> {
  return sql.all<TaskCompletion>(SQL.completionsSince, { since: params.since });
}

const wholeRecords = <T>(rows: { id: string; data: string }[]): T[] => rows.map(({ id, data }) => ({ ...(JSON.parse(data) as Omit<T, 'id'>), id }) as T);

/** Tasks finished in a range, deleted ones too, as whole records for done.doneOn. */
export async function doneTasks(sql: Sql, range: UtcRange): Promise<Task[]> {
  return wholeRecords<Task>(await sql.all(SQL.doneTasks, { from_utc: range.from_utc, to_utc: range.to_utc }));
}

/** Finishes of one offs in a range, those not taken back. */
export function doneCompletions(sql: Sql, range: UtcRange): Promise<TaskCompletion[]> {
  return sql.all<TaskCompletion>(SQL.doneCompletions, { from_utc: range.from_utc, to_utc: range.to_utc });
}

/** What was finished in a range, newest first, as many as the limit, or all with -1; with tags chosen, tasks that have them. */
export function finishesBetween(sql: Sql, params: { since: Instant; before: Instant; limit: number; tags?: TagFilter | null }): Promise<{ type: string; id: string; at: Instant }[]> {
  return sql.all(SQL.finishesBetween, { since: params.since, before: params.before, limit: params.limit, ...tagParams(params.tags) });
}

export async function tasksOfMilestones(sql: Sql, milestones: readonly Milestone[]): Promise<Task[]> {
  if (!milestones.length) return [];
  const list = (of: (m: Milestone) => string) => JSON.stringify([...new Set(milestones.map(of))]);
  return wholeRecords<Task>(await sql.all(SQL.tasksOfMilestones, { ids: list((m) => m.id), projects: list((m) => m.project_id) }));
}

/** The blocks of these tasks that were answered Done. */
export function doneBlocks(sql: Sql, taskIds: readonly string[]): Promise<(Pick<BlockRow, 'id' | 'task_id' | 'start' | 'end' | 'tz' | 'result'>)[]> {
  return sql.all(SQL.doneBlocks, { ids: JSON.stringify(taskIds) });
}

/** When each of these records was finished or starts, and its task or milestone, those that don't exist left out. */
export function finishTimes(sql: Sql, ids: readonly string[]): Promise<{ id: string; at: Instant | null; home: string | null }[]> {
  return sql.all(SQL.finishTimes, { ids: JSON.stringify(ids) });
}

/** How many finishes there are for each set of tags. */
export async function finishTags(sql: Sql): Promise<{ tags: string[]; n: number }[]> {
  return (await sql.all<{ tags: string | null; n: number }>(SQL.finishTags)).map((r) => ({ tags: readTags(r.tags), n: r.n }));
}

/** Milestones marked met in a range, as whole records. */
export async function metMilestones(sql: Sql, range: UtcRange): Promise<Milestone[]> {
  return wholeRecords<Milestone>(await sql.all(SQL.metMilestones, { from_utc: range.from_utc, to_utc: range.to_utc }));
}

/** Every task of one project, deleted ones too, as whole records. */
export async function tasksOfProject(sql: Sql, projectId: string): Promise<Task[]> {
  return wholeRecords<Task>(await sql.all(SQL.tasksOfProject, { project_id: projectId }));
}

/** Every open task, as whole records, for Capture's search of the tasks you have. */
export async function openTasks(sql: Sql): Promise<Task[]> {
  return wholeRecords<Task>(await sql.all(SQL.openTasks));
}

/**
 * Tasks of active and paused projects, done and cancelled ones too, as whole records for plan.gatherPlans. A goal
 * backlog's are read for Later (later.ts) as of this week's start and now, when given; without them only a date written
 * since takes a mark off.
 */
export async function projectTasks(sql: Sql, later: { this_week: LocalDate; now: Instant } | null = null): Promise<Task[]> {
  const rows = await sql.all<{ id: string; data: string }>(SQL.projectTasks, { this_week: later?.this_week ?? null, now: later?.now ?? null });
  return rows.map(({ id, data }) => ({ ...(JSON.parse(data) as Omit<Task, 'id'>), id }));
}

/**
 * The tasks a screen shows, as whole records: open ones, every task of an active project, those finished since doneFrom,
 * those named by the blocks starting in the ranges given, and those picked for the week given.
 */
export async function shownTasks(
  sql: Sql,
  params: { doneFrom?: Instant; blocks: UtcRange; pushbackBefore?: LocalDate; week?: LocalDate },
): Promise<Task[]> {
  return wholeRecords<Task>(
    await sql.all(SQL.shownTasks, {
      done_from: params.doneFrom ?? null,
      from_utc: params.blocks.from_utc,
      to_utc: params.blocks.to_utc,
      this_week: params.pushbackBefore ?? null,
      week: params.week ?? null,
    }),
  );
}

/** The milestones of active projects, as whole records for plan.gatherPlans. */
export async function activeMilestones(sql: Sql): Promise<Milestone[]> {
  return wholeRecords<Milestone>(await sql.all(SQL.activeMilestones));
}

/** The milestones of active and paused projects, as whole records for plan.gatherPlans. */
export async function projectMilestones(sql: Sql): Promise<Milestone[]> {
  return wholeRecords<Milestone>(await sql.all(SQL.projectMilestones));
}

/** This week's plan and the one finished last, as whole records. */
export async function todayPlans(sql: Sql, week: LocalDate): Promise<WeekPlan[]> {
  return wholeRecords<WeekPlan>(await sql.all(SQL.todayPlans, { week }));
}

/** The picks of a week, if one is given, and of the week of the plan finished last, as whole records. */
export async function weekPicks(sql: Sql, week: LocalDate | null): Promise<WeekPick[]> {
  return wholeRecords<WeekPick>(await sql.all(SQL.weekPicks, { week }));
}

/** The blocks of the weeks pushbackLately counts before thisWeek, cancelled ones too, as whole records for analytics. */
export async function pushbackBlocks(sql: Sql, thisWeek: LocalDate): Promise<TimeBlock[]> {
  return wholeRecords<TimeBlock>(await sql.all(SQL.pushbackBlocks, { this_week: thisWeek }));
}

/** The answers to the blocks of the weeks pushbackLately counts before thisWeek, as whole records for analytics. */
export async function pushbackOutcomes(sql: Sql, thisWeek: LocalDate): Promise<BlockOutcome[]> {
  return wholeRecords<BlockOutcome>(await sql.all(SQL.pushbackOutcomes, { this_week: thisWeek }));
}

/** The blocks starting in a range, cancelled ones too, as whole records for analytics. */
export async function rangeBlocks(sql: Sql, range: UtcRange): Promise<TimeBlock[]> {
  return wholeRecords<TimeBlock>(await sql.all(SQL.rangeBlocks, { from_utc: range.from_utc, to_utc: range.to_utc }));
}

/** The answers to the blocks starting in a range, as whole records for analytics. */
export async function rangeOutcomes(sql: Sql, range: UtcRange): Promise<BlockOutcome[]> {
  return wholeRecords<BlockOutcome>(await sql.all(SQL.rangeOutcomes, { from_utc: range.from_utc, to_utc: range.to_utc }));
}

/** A practice with what its record alone doesn't say: each field's clock, and when its first session starts. */
export interface PracticeHistory {
  practice: Practice;
  clocks: Record<string, string>;
  first: Instant | null;
}

/** Every practice that isn't deleted or dropped, oldest first, for kept.ts. */
export async function keptPractices(sql: Sql): Promise<PracticeHistory[]> {
  const rows = await sql.all<{ id: string; data: string; clocks: string; first: Instant | null }>(SQL.keptPractices);
  return rows.map(({ id, data, clocks, first }) => ({ practice: { ...(JSON.parse(data) as Practice), id }, clocks: JSON.parse(clocks) as Record<string, string>, first }));
}

/** A task's blocks not yet started. A closed task gives these up. */
export function futureBlocks(sql: Sql, params: { task_id: string; now: Instant }): Promise<TimeBlock[]> {
  return sql.all<TimeBlock>(SQL.futureBlocks, { task_id: params.task_id, now: params.now });
}

/** A task's picks from a week on. A closed task gives these up. */
/** A task's blocks still on the calendar, past ones too, soonest first. */
export function taskBlocks(sql: Sql, params: { task_id: string }): Promise<TimeBlock[]> {
  return sql.all<TimeBlock>(SQL.taskBlocks, params);
}

export function futurePicks(sql: Sql, params: { task_id: string; week_start: LocalDate }): Promise<WeekPick[]> {
  return sql.all<WeekPick>(SQL.futurePicks, { task_id: params.task_id, week_start: params.week_start });
}

/** A week's practice sessions, removed ones too, so a practice is placed only once a week. */
export function weekPractices(sql: Sql, range: UtcRange): Promise<TimeBlock[]> {
  return sql.all<TimeBlock>(SQL.weekPractices, { from_utc: range.from_utc, to_utc: range.to_utc });
}

/** When each goal last changed, in epoch ms: its newest field write, from any device, to it or anything under it. */
export async function goalChanges(sql: Sql): Promise<Record<string, number>> {
  const rows = await sql.all<{ goal: string; wall: string }>(SQL.goalChanges);
  return Object.fromEntries(rows.map((r) => [r.goal, Number(r.wall)]));
}
