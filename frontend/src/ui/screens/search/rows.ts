// What Search draws for each hit (core/search.ts), from its record read again for display: its mark, its title, a
// meta line of where it lives and what state it's in, its tags, and, when the match isn't in its title, the line where
// it is. And what a screen reader hears for it, its kind in every name, since VoiceOver in Safari often skips groups.

import { backlogGoal, backlogTitle, isBacklog } from '../../../core/backlog';
import { formatMinutes, localDate, spokenMinutes } from '../../../core/dates';
import { doneWords, taskWhen } from '../../../core/dayWords';
import { isLater, untilWords } from '../../../core/later';
import { minutesLeft } from '../../../core/plan';
import { marks } from '../../../core/search';
import type { Hit, Query } from '../../../core/search';
import { tagsOf } from '../../../core/tags';
import type { Instant, LocalDate, Memo, Task } from '../../../core/types';

export type RowMark = 'inbox' | 'oneoff' | 'project' | 'note' | 'done' | 'cancelled' | 'objective' | 'practice';

export interface ResultRow {
  key: string;
  hit: Hit;
  mark: RowMark;
  title: string;
  /** Under the title, in ink-3: where it lives and its state, joined with a middle dot. */
  meta: string[];
  tags: readonly string[];
  /** The line where the match is, from near its start, when it isn't in the title; a note's first line otherwise. */
  context: string | null;
  /** The option's name. */
  said: string;
}

/** A goal, project or practice as Search lists it: its name and what it is, as Belongs to says it. */
export interface PlaceInfo {
  title: string;
  /** "Goal", "Project · Home". */
  type: string;
}

export interface RowRecords {
  tasks: ReadonlyMap<string, Task>;
  notes: ReadonlyMap<string, Memo>;
  places: ReadonlyMap<string, PlaceInfo>;
  /** Every goal's, project's and practice's name, for the homes rows name. */
  names: ReadonlyMap<string, string>;
}

/** When an open task is for, as its row elsewhere says it: Later until a day, its day, or its repeat's next. */
function whenOf(task: Task, today: LocalDate): { shown: string; said: string } | null {
  if (isLater(task, today)) {
    if (!task.later_until) return { shown: 'Later', said: 'Later' };
    const until = untilWords(task.later_until, today);
    // untilWords' own words, inside a line.
    const mid = (s: string) => `Later ${s.replace('Until', 'until')}`;
    return { shown: mid(until.text), said: mid(until.spoken) };
  }
  return taskWhen(task, today);
}

/** The line a match is on, from its start, or from a few words before the match in a long line. */
export function excerpt(text: string, query: Query): string | null {
  const [first] = marks(text, query);
  if (!first) return null;
  const start = text.lastIndexOf('\n', first[0] - 1) + 1;
  const end = text.indexOf('\n', first[0]);
  const from = first[0] - start > 40 ? text.lastIndexOf(' ', first[0] - 24) + 1 : start;
  return `${from > start ? '…' : ''}${text.slice(from, end < 0 ? undefined : end).trim()}`;
}

const firstLine = (text: string | null | undefined) => (text ?? '').split('\n').find((l) => l.trim())?.trim() || null;

/** Where a task lives, as its row says it: the Inbox, One offs, or its project, a goal's backlog by its goal. */
function taskHome(task: Task, names: ReadonlyMap<string, string>): string | null {
  if (task.kind === 'inbox') return 'Inbox';
  if (task.kind === 'one_off') return 'One offs';
  const project = task.project_id ?? '';
  if (isBacklog({ id: project })) {
    const goal = names.get(backlogGoal({ id: project }));
    return goal ? backlogTitle(goal) : null;
  }
  return names.get(project) ?? null;
}

/** Each hit as its row, those whose record is no longer here left out. */
export function resultRows(hits: readonly Hit[], records: RowRecords, query: Query, zone: string, today: LocalDate): ResultRow[] {
  /** 'Done Mon Oct 26', said 'Done Monday, October 26'; the word alone with no day. */
  const on = (word: string, at: Instant | LocalDate | null | undefined) =>
    at ? doneWords(at.length > 10 ? localDate(Date.parse(at), zone) : at, today, word) : { shown: word, said: word };
  const shownTags = (tags: unknown) => tagsOf(tags).filter((t) => !query.tags.includes(t));
  return hits.flatMap((hit): ResultRow[] => {
    const key = `${hit.kind}:${hit.id}`;
    if (hit.kind === 'place') {
      const place = records.places.get(hit.id);
      if (!place) return [];
      const mark: RowMark = place.type === 'Goal' ? 'objective' : place.type.startsWith('Practice') ? 'practice' : 'project';
      return [{ key, hit, mark, title: place.title, meta: [place.type], tags: [], context: null, said: `${place.title}, ${place.type.replace(' · ', ', ')}` }];
    }
    if (hit.kind === 'note') {
      const note = records.notes.get(hit.id);
      if (!note) return [];
      const context = (!hit.inTitle && note.body && excerpt(note.body, query)) || firstLine(note.body);
      const home = note.home ? records.names.get(note.home.id) : undefined;
      const saved = on('Saved', note.saved_on);
      const meta = [saved.shown, ...(home ? [home] : [])];
      const tags = shownTags(note.tags);
      const said = [note.title, 'note', saved.said, ...(home ? [home] : []), ...(tags.length ? [`tags: ${tags.join(', ')}`] : []), ...(context ? [context] : [])].join(', ');
      return [{ key, hit, mark: 'note', title: note.title, meta, tags, context, said }];
    }
    const task = records.tasks.get(hit.of ?? hit.id);
    if (!task) return [];
    const home = taskHome(task, records.names);
    const context = hit.inTitle || !task.notes ? null : excerpt(task.notes, query);
    const tags = shownTags(task.tags);
    const tagsSaid = tags.length ? [`tags: ${tags.join(', ')}`] : [];
    const contextSaid = context ? [`description: ${context}`] : [];
    if (hit.kind === 'done') {
      const state = on(hit.state === 'cancelled' ? 'Dropped' : 'Done', hit.day);
      const meta = [state.shown, ...(home ? [home] : [])];
      const said = [task.title, `${hit.state === 'cancelled' ? 'dropped' : 'done'} task`, state.said, ...(home ? [home] : []), ...tagsSaid, ...contextSaid].join(', ');
      return [{ key, hit, mark: hit.state === 'cancelled' ? 'cancelled' : 'done', title: task.title, meta, tags, context, said }];
    }
    const left = task.estimate_min != null || task.remaining_min != null ? minutesLeft(task) : 0;
    const when = whenOf(task, today);
    const meta = [...(home ? [home] : []), ...(when ? [when.shown] : []), ...(left > 0 ? [formatMinutes(left)] : [])];
    const said = [task.title, task.kind === 'inbox' ? 'Inbox task' : 'task', ...(home && task.kind !== 'inbox' ? [home] : []), ...(when ? [when.said] : []), ...(left > 0 ? [spokenMinutes(left)] : []), ...tagsSaid, ...contextSaid].join(', ');
    return [{ key, hit, mark: task.kind === 'inbox' ? 'inbox' : task.kind === 'one_off' ? 'oneoff' : 'project', title: task.title, meta, tags, context, said }];
  });
}

/** The status line: "3 tasks, 2 notes, 6 done, 1 project", by what each group holds. */
export function countWords(counts: { task: number; note: number; done: number; places: readonly PlaceInfo[] }): string {
  const n = (k: number, one: string, many = `${one}s`) => (k ? [`${k} ${k === 1 ? one : many}`] : []);
  const placeCount = (kind: string) => counts.places.filter((p) => p.type.split(' · ')[0] === kind).length;
  const parts = [
    ...n(counts.task, 'task'),
    ...n(counts.note, 'note'),
    ...(counts.done ? [`${counts.done} done`] : []),
    ...n(placeCount('Goal'), 'goal'),
    ...n(placeCount('Project'), 'project'),
    ...n(placeCount('Practice'), 'practice'),
  ];
  return parts.length ? parts.join(', ') : 'No matches';
}
