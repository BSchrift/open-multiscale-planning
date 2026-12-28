// The tasks you have that a time drafted on a calendar can take instead of a new one, for Capture's search. First this
// week's Unscheduled, the same work Week's card lists: the ones that fit the free time from the draft, soonest due
// first and then in Unscheduled's own order, then the longer ones, least over first, and last a practice that already
// has its session that day, which can't go there. A practice with a session waiting on several days lists once, for
// the draft's own day's if it's waiting. Then, once something is typed, every other open task in a project, One offs
// or the Inbox, under where it lives. A task with time left gets a new block; one whose time is all placed has its next
// block moved. Goal backlogs, planning tasks and notes aren't searched. Pure, from Week's data.
// Capture on its own, with no time to fill, searches the same open tasks, those in goals' backlogs, and the active
// practices, to open one instead of making a new one. Either way practices come after everything else, in the order
// they had. A row leaves out what its heading says: the Inbox's, One offs' and practices' rows don't say their kind,
// which a screen reader hears in its name instead.

import { backlogGoal, backlogTitle, isBacklog } from '../../../core/backlog';
import { formatMinutes, formatTimeOfDay, weekday } from '../../../core/dates';
import { FIRST_BLOCK_MIN, minutesLeft, NO_ESTIMATE_MIN } from '../../../core/plan';
import { matcher, words } from '../../../core/search';
import type { Slot } from '../../../core/slots';
import { tagsOf } from '../../../core/tags';
import type { LocalDate, Minutes, Objective, Practice, Project, Task } from '../../../core/types';
import { KIND_WORD } from '../../components/blocks/describe';
import type { BlockKind } from '../../components/blocks/describe';
import { DAY_NAMES, practiceRule } from '../../components/editors/PracticeSchedule';
import type { PlacedBlock } from '../../components/weekgrid';
import type { Placeable, WeekData, WeekModel } from '../week/data';
import type { FoundTask } from '.';

/**
 * A task or practice in Capture's search, under its group's heading, with the name typing finds it by besides its own:
 * its project's, or its backlog's goal's. The Inbox's, One offs' and the practices' names would find most of what's
 * typed, so none is given. A task's description and tags find it too. A project's when, such as This stretch, follows its
 * name in the heading.
 */
export type Listed = FoundTask & { group: string; when?: string | undefined; place?: string | undefined; text?: string | null | undefined; tags?: readonly string[] | undefined };

/** A task the time can take, with its block's length: placed there as a new block, or its next block moved there. */
export type Found = Listed & { length: Minutes } & ({ item: Placeable } | { block: PlacedBlock });

export interface Findable<T extends Listed = Found> {
  /** Minutes free from the draft's start to the next block that day, or to the day's end. */
  free: Minutes;
  todo: T[];
  other: T[];
}

export const TO_SCHEDULE = 'Unscheduled';
export const PRACTICES = 'Practices';
/** A project Capture searches the tasks of: its heading, the name typing finds it by, and whether it's a goal's backlog. */
interface Home {
  group: string;
  place: string;
  backlog?: boolean;
  when?: string | undefined;
}

interface Homed {
  task: Task;
  group: string;
  place?: string | undefined;
  when?: string | undefined;
  /** What a screen reader hears for where it lives, which the heading shows. */
  where: string;
  /** Its kind, for under the title, where its heading doesn't say it: a project's task's. */
  word?: string | undefined;
  /** Its group's place in the list. */
  rank: number;
}

/**
 * The open tasks Capture searches, under where each lives: the Inbox, One offs, then the projects and then the goals'
 * backlogs given, each by name, and by title within each.
 */
function homed(tasks: readonly Task[], homes: ReadonlyMap<string, Home>): Homed[] {
  const rank = (task: Task, home?: Home) => (task.kind === 'inbox' ? 0 : task.kind === 'one_off' ? 1 : home?.backlog ? 3 : 2);
  return tasks
    .flatMap((task) => {
      if (task.done_at || task.cancelled_at) return [];
      if (task.kind === 'inbox' || task.kind === 'one_off') return [{ task, group: task.kind === 'inbox' ? 'Inbox' : 'One offs', where: KIND_WORD[task.kind], rank: rank(task) }];
      const home = task.kind === 'project' ? homes.get(task.project_id ?? '') : undefined;
      return home ? [{ task, group: home.group, place: home.place, when: home.when, where: home.when ? `${home.group}, ${home.when}` : home.group, word: home.backlog ? undefined : KIND_WORD.project, rank: rank(task, home) }] : [];
    })
    .sort((a, b) => a.rank - b.rank || a.group.localeCompare(b.group) || a.task.title.localeCompare(b.task.title));
}

/** Under a row's title: its parts that have something to say, joined. */
const line = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');

/** Free minutes from a time's start to the next block that day, or to `to`, the day's end. */
export function freeFrom(slot: Slot, blocks: readonly PlacedBlock[], to: Minutes): Minutes {
  const next = blocks.filter((b) => b.date === slot.date && b.end > slot.start).reduce((m, b) => Math.min(m, Math.max(b.start, slot.start)), to);
  return Math.max(0, next - slot.start);
}

const dayTime = (date: LocalDate, start: Minutes, from: LocalDate) => `${date === from ? '' : `${DAY_NAMES[weekday(date)]} `}${formatTimeOfDay(start)}`;

export function findable(data: WeekData, model: WeekModel, slot: Slot, to: Minutes, whens: ReadonlyMap<string, string> = new Map()): Findable {
  const free = freeFrom(slot, model.blocks, to);
  const fit = (length: Minutes) => (length > free ? { hint: `Longer by ${formatMinutes(length - free)}`, quiet: true } : { hint: 'Fits' });

  // shortcut: free time counts only this app's blocks, not other calendars' events; add them if a fit misleads.
  const sorted = model.unscheduled
    .filter((x) => x.kind !== 'planning')
    .map((x, order) => {
      const had = x.practice && model.blocks.find((b) => b.practice_id === x.practice!.id && b.date === slot.date);
      // A set day's session waiting for another day says which, since it's moved here for this week only.
      const detail = x.practice && x.dates && x.dates.from !== slot.date ? `${DAY_NAMES[weekday(x.dates.from)]}'s session · ${x.line}` : x.line;
      const found: Found & { item: Placeable } = {
        key: x.id,
        title: x.title,
        kind: x.kind,
        // A practice lists under Practices, which says what it is.
        ...(x.practice ? { meta: detail, where: KIND_WORD.practice } : { meta: `${KIND_WORD[x.kind]} · ${detail}` }),
        ...(had ? { off: `Already on ${DAY_NAMES[weekday(slot.date)]}, ${formatTimeOfDay(had.start)}` } : fit(x.length)),
        group: TO_SCHEDULE,
        length: x.length,
        item: x,
      };
      return { found, order, due: x.dates?.from ?? '~', rank: had ? 2 : x.length > free ? 1 : 0 };
    })
    .sort((a, b) => a.rank - b.rank || (a.rank === 1 ? a.found.length - b.found.length : before(a.due, b.due)) || a.order - b.order)
    .map((x) => x.found);
  // A practice once, for the session waiting on the draft's own day, or else its first: a daily one has a week of them.
  const session = new Map<string, Found & { item: Placeable }>();
  for (const x of sorted) {
    const id = x.item.practice?.id;
    const had = id && session.get(id);
    if (id && (!had || (x.item.dates?.from === slot.date && had.item.dates?.from !== slot.date))) session.set(id, x);
  }
  const todo = sorted.filter((x) => !x.item.practice || session.get(x.item.practice.id) === x);

  const listed = new Set(todo.map((x) => x.key));
  const homes = new Map(data.records.projects.filter((p) => p.state === 'active' && !isBacklog(p)).map((p): [string, Home] => [p.id, { group: p.title, place: p.title, when: whens.get(p.id) }]));
  const other = homed(data.records.tasks, homes)
    .filter(({ task }) => !listed.has(task.id))
    .map(({ task: t, group, place, when, where, word }): Found => {
      const kind: BlockKind = t.kind;
      // Its blocks still to come this week, soonest first: the time already placed.
      const ahead = model.blocks.filter((b) => b.task_id === t.id && !b.past).sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
      const estimated = t.estimate_min != null || t.remaining_min != null;
      const left = Math.max(0, minutesLeft(t) - ahead.reduce((sum, b) => sum + b.end - b.start, 0));
      const next = ahead[0];
      if (estimated && left === 0 && next) {
        const length = next.end - next.start;
        return { key: `move:${next.id}`, title: t.title, kind, meta: line(word, `${formatMinutes(length)}, all placed`), where, hint: `Moves from ${dayTime(next.date, next.start, slot.date)}`, quiet: true, group, when, place, text: t.notes, tags: tagsOf(t.tags), length, block: next };
      }
      const length = Math.min(estimated && left ? left : NO_ESTIMATE_MIN, FIRST_BLOCK_MIN);
      const meta = estimated ? formatMinutes(left || NO_ESTIMATE_MIN) : `No estimate, so ${formatMinutes(NO_ESTIMATE_MIN)}`;
      const item: Placeable = { id: t.id, title: t.title, kind: t.kind === 'one_off' ? 'one_off' : 'project', work: { kind: 'project' }, task: t };
      return { key: t.id, title: t.title, kind, meta: line(word, meta), where, ...fit(length), group, when, place, text: t.notes, tags: tagsOf(t.tags), length, item };
    });
  return { free, todo, other };
}

/**
 * For Capture on its own: the open tasks it searches, under where they live, then the active practices, by name. Given
 * the open tasks, the projects, the goals that aren't archived, and the practices. A row says the time left, if any,
 * and a practice its schedule.
 */
export function openFindable(tasks: readonly Task[], projects: readonly Project[], goals: readonly Pick<Objective, 'id' | 'title'>[], practices: readonly Practice[], whens: ReadonlyMap<string, string> = new Map()): Findable<Listed> {
  const homes = new Map<string, Home>();
  for (const p of projects.filter((x) => x.state === 'active')) {
    const goal = isBacklog(p) ? goals.find((g) => g.id === backlogGoal(p)) : undefined;
    if (goal) homes.set(p.id, { group: backlogTitle(goal.title), place: goal.title, backlog: true });
    else if (!isBacklog(p)) homes.set(p.id, { group: p.title, place: p.title, when: whens.get(p.id) });
  }
  const other: Listed[] = homed(tasks, homes).map(({ task: t, group, place, when, where, word }) => {
    const left = t.estimate_min != null || t.remaining_min != null ? minutesLeft(t) : 0;
    return { key: t.id, title: t.title, kind: t.kind, meta: left > 0 ? line(word, formatMinutes(left)) : '', where, group, when, place, text: t.notes, tags: tagsOf(t.tags) };
  });
  const active = practices.filter((p) => p.state === 'active').sort((a, b) => a.title.localeCompare(b.title));
  return {
    free: 0,
    todo: [],
    other: [...other, ...active.map((p): Listed => ({ key: p.id, title: p.title, kind: 'practice', meta: practiceRule(p), where: KIND_WORD.practice, group: PRACTICES }))],
  };
}

/** Earlier days first, and no day ('~') after every day: by code point, where localeCompare puts '~' first. */
const before = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Each text folded, kept from one opening of Capture to the next, whose tasks are read again and nearly all as they were.
const MAX_FOLDED = 20_000;
const folded = new Map<string, string>();
function fold(text: string | null | undefined): string {
  if (!text) return '';
  const held = folded.get(text);
  if (held !== undefined) return held;
  if (folded.size >= MAX_FOLDED) folded.clear();
  const made = words(text);
  folded.set(text, made);
  return made;
}
// Each task's texts, found once: every key typed searches all of them again.
const wordsOf = new WeakMap<Listed, string[]>();
function searched(x: Listed): string[] {
  const held = wordsOf.get(x) ?? [x.title, x.place, x.text, x.tags?.join(' ')].map(fold);
  wordsOf.set(x, held);
  return held;
}

/**
 * What matches the words typed (core/search.ts), in Capture's groups: Unscheduled, then the other tasks, only once
 * something is typed, and last the practices from either. Each word must start a word of its title, description or tags,
 * or of its project's or goal's name. A draft's free time heads the first group. A form that adds to one place lists
 * that place's group first.
 */
export function search<T extends Listed>(f: Findable<T>, typed: string, first?: string): { label: string; tasks: T[] }[] {
  const m = matcher(typed);
  const has = (x: T) => m.among(searched(x));
  const groups: { label: string; group?: string; tasks: T[] }[] = [];
  const todo: T[] = [];
  const practices: T[] = [];
  for (const x of f.todo) if (has(x)) (x.kind === 'practice' ? practices : todo).push(x);
  if (todo.length) groups.push({ label: TO_SCHEDULE, tasks: todo });
  for (const x of m.empty ? [] : f.other) {
    if (x.kind === 'practice') {
      if (has(x)) practices.push(x);
    } else if (has(x)) {
      const last = groups[groups.length - 1];
      const label = x.when ? `${x.group} · ${x.when}` : x.group;
      if (last && last.label === label) last.tasks.push(x);
      else groups.push({ label, group: x.group, tasks: [x] });
    }
  }
  const here = groups.findIndex((g) => g.group === first);
  if (here > 0) groups.unshift(...groups.splice(here, 1));
  if (practices.length) groups.push({ label: PRACTICES, tasks: practices });
  const [top] = groups;
  if (f.free && top) top.label = `${top.label} · ${formatMinutes(f.free)} free here`;
  return groups;
}
