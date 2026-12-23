// Counts shown beside a way into a list. Each list has one selector here, which its screen draws and its count counts, so
// the two can't differ: counts.test.tsx presses every way in and compares what it said with the rows it opened.

import type { DoneDay, DoneFinish } from './done';
import { doneWords } from './done';

/** What Done's Done card lists: the day's finished tasks and milestones. */
export const doneRows = (day: DoneDay): readonly DoneFinish[] => day.finished;

/** The day's Done line, on Today, Week's day headings, More, Done and the widgets: its rows counted, and the time worked. */
export const doneLine = (day: DoneDay) => doneWords({ finished: doneRows(day).length, worked_min: day.total.worked_min });
