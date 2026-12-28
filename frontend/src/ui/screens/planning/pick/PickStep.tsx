// Pick tasks: add the week's work from projects and One offs. Nothing is picked until added, and suggestions only
// say what to offer. Does it fit, above every step, shows what each change does to the week. What needs a new time
// first, in one group, then a card per project, with its overdue question inside it, or with two or more overdue one
// line for them all above; and the week's shape beside them on desktop and as a tab on phone. The tag filter's
// slot after the title shows only the tasks with the chosen tags; the week's shape still counts every one.

import { useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Clock } from '../../../../core/clock';
import { addDays, addWeeks, blockMinutes, formatDate, formatMinutes, formatWeekday, formatWeekRange, instantMs, nowInstant, today } from '../../../../core/dates';
import { removeBlock, skipPractice } from '../../../../core/blocks';
import { betweenOf, dayFields } from '../../../../core/dayList';
import { hours } from '../../../../core/dayWords';
import { numbersWords } from '../../../../core/weekNumbers';
import { inputNow, perf } from '../../../../core/perf';
import { applyPlanChange, dropMilestone, markMilestoneDone, minutesLeft, moveMilestone } from '../../../../core/plan';
import type { PlanChange, ProjectPlan, RecordWrite } from '../../../../core/plan';
import { getRecord, newId, setWeekPick, weekPickId, weekPlanId } from '../../../../core/records';
import type { Writer } from '../../../../core/records';
import { withStatusLine } from '../../../../core/status';
import { colourOf } from '../../../../core/tags';
import type { TagColour, TagFilter as Filter } from '../../../../core/tags';
import { dropWork } from '../../../../core/queue';
import { closeTask, scheduledWork, tickOneOff } from '../../../../core/tasks';
import { ONE_OFFS_BUCKET } from '../../../../core/types';
import type { Fields, LocalDate, Milestone, Minutes, Objective, Task } from '../../../../core/types';
import { recorded } from '../../../../core/undo';
import type { Recorded } from '../../../../core/undo';
import { bringBack } from '../../../../core/later';
import { useLater } from '../../../app/laterSetting';
import type { BlockKind } from '../../../components/blocks/describe';
import type { WeekChoice } from '../../../components/ds/WeekPills';
import { placedMessage, placeSetTimes } from '../../../../core/setTimes';
import { placeBlock } from '../../../../core/blocks';
import { slotInstants } from '../../../../core/slots';
import type { Slot } from '../../../../core/slots';
import type { Layout } from '../../../app/registry';
import { useDrawn } from '../../../app/drawn';
import { useApp, useMutation } from '../../../app/store';
import { useToast } from '../../../components/Toast';
import type { ToastStep } from '../../../components/Toast';
import { SheetSays } from '../../../components/SheetSays';
import { addedToWeek } from '../../../components/week/ownAdd';
import { nothingTagged, TagFilter, useFilterTags, useTagFilter } from '../../../components/ds';
import type { PlanningData, WeekModel } from '../model';
import { aimWords, holdOrder, pickModel } from './model';
import type { PickTask, PickView } from './model';
import { PickDesktop } from './PickDesktop';
import { PickPhone } from './PickPhone';
import { useUnpickAsk } from './UnpickAsk';
import type { DayChange } from './TimePopover';
import './pick.css';

/** A task's time in Add suggested, which Open the day draws on its day in Schedule. */
export interface SuggestedTime {
  title: string;
  kind: BlockKind;
  slot: Slot;
}

interface AimSetting {
  bucket: string;
  name: string;
  /** This week's aim, and the one it has every week. */
  value: Minutes;
  usual: Minutes;
  canSkip: boolean;
  skipped: boolean;
}

/** A pick put in, changed or taken out, with what puts it back. Schedule's Remove from this week takes one out too. */
export async function pickChange(w: Writer, week: LocalDate, taskId: string, minutes: Minutes | null, clock: Clock): Promise<PlanChange> {
  const id = weekPickId(week, taskId);
  const had = await getRecord(w.sql, 'week_pick', id);
  if (!had || had.deleted_at) {
    if (minutes === null) return { writes: [] };
    await setWeekPick(w, week, taskId, minutes);
    return { writes: [{ type: 'week_pick', id, fields: { deleted_at: nowInstant(clock) } }] };
  }
  return applyPlanChange(w, { writes: [{ type: 'week_pick', id, fields: minutes === null ? { deleted_at: nowInstant(clock) } : { minutes } }] });
}

/** Everything a layout needs: the rows, the figures, and the actions. */
export interface PickProps {
  week: LocalDate;
  model: WeekModel;
  view: PickView;
  /** What the live region last said. */
  said: string;
  aims: AimSetting[];
  /** Adds the suggested part, or all that's left, at once. */
  add(row: PickTask): void;
  /** The time popover's Save: this week's share and the time the task takes, its time left when it has some recorded,
   * else its estimate, and its day and time range where they changed, as one change with Undo. */
  saveTime(row: PickTask, week: Minutes, estimate: Minutes, when?: DayChange): void;
  /** Takes it out of the week, and its day in the week with it, with Undo; focusUndo when what was pressed has gone. */
  dropFromWeek(row: PickTask, focusUndo?: boolean): void;
  /** Finished here, so the row stays, struck through. */
  isDone(row: PickTask): boolean;
  /** Finishes it, with a toast to undo it; focusUndo when what was pressed has gone. */
  markDone(row: PickTask, focusUndo?: boolean): void;
  undoDone(row: PickTask): void;
  /** Several at once, each as one change with one toast and Undo, which takes focus since what was pressed has gone. */
  pickMany(rows: PickTask[]): void;
  /** Add suggested's Add N: each into the week and onto the calendar at the times shown, as one change with one toast and Undo. */
  addSuggested(items: { row: PickTask; slots: Slot[] }[]): void;
  /** The week planned and the week after, by their dates, as planning names them: 'Nov 16 to 22', 'Nov 23 to 29'. */
  weekNames: readonly [string, string];
  /**
   * Into the week after, as one change with one toast and Undo: a task in the week planned moves all its minutes there,
   * any other adds what adding it here would. focusUndo when what was pressed has gone.
   */
  toNextWeek(rows: PickTask[], focusUndo?: boolean): void;
  doneMany(rows: PickTask[]): void;
  dropMany(rows: PickTask[]): void;
  /** Update date on an overdue milestone: its new date, and the open tasks to add with it. */
  keepMilestone(plan: ProjectPlan, milestone: Milestone, date: LocalDate, add: PickTask[]): void;
  milestoneDone(plan: ProjectPlan, milestone: Milestone): void;
  dropMilestone(plan: ProjectPlan, milestone: Milestone): void;
  /** Update dates: each overdue milestone ticked to its new date, as one change with one toast and Undo. */
  moveMilestones(items: { plan: ProjectPlan; milestone: Milestone; date: LocalDate }[]): void;
  /** A week pill on a task that needs a new time: into the week planned at its time left, into the week after, or out. */
  carriedWeek(row: PickTask, to: WeekChoice): void;
  /** Drop on a task that needs a new time: it's cancelled, or for a repeating one off, just that missed time. */
  dropTask(row: PickTask): void;
  /** Dropped here, so the row stays, struck through, with its own Undo. */
  isDropped(row: PickTask): boolean;
  undoDrop(row: PickTask): void;
  saveAims(aims: Record<string, Minutes>, skipped: string[]): void;
  /** The row open in Planned, by its key, and what opens one or closes it. */
  plannedOpen: string | null;
  openPlanned(key: string | null): void;
  /** Leaves a practice out of this week, as Schedule's Skip this week does, with Undo. */
  skipPractice(id: string, title: string): void;
  /** Goals a new project can go under. */
  goals: Objective[];
  /** Adding while you pick: each saves at once, with a toast whose Undo deletes it, and resolves to its id. A task or one
   * off can start in the week planned or the week after. A task added out of sight, to a folded milestone, keeps its toast
   * until the next action. */
  addTask(plan: ProjectPlan, fields: Fields<'task'>, week: WeekChoice, folded?: boolean): Promise<string | undefined>;
  addMilestone(plan: ProjectPlan, title: string, due: LocalDate | null): Promise<string | undefined>;
  addProject(fields: Fields<'project'>): Promise<string | undefined>;
  addOneOff(fields: Fields<'task'>, week: WeekChoice): Promise<string | undefined>;
  skipPastEnd(projectId: string): void;
  /** What Continue says: on to Schedule, or to Review once every pick is on the calendar. */
  next: string;
  onNext(): void;
  /** Back to step 1, where what's still in the Inbox is sorted. */
  onInbox(): void;
  /** Phone: Add suggested's Open the day, to Schedule on the time's day with the time drawn there dashed, keeping what the
   * sheet has unticked. */
  onOpenDay?(time: SuggestedTime, unticked: readonly string[]): void;
  /** Back from Open the day: Add suggested opens again with what was unticked, and done() once it closes. */
  back?: { unticked: readonly string[]; done(): void } | null;
  /**
   * The tag filter: its slot, which goes after the title; the id of its status, which the title points at with
   * aria-describedby while the slot shows; what an empty result says; and the colours rows draw their tags in.
   */
  tags: { filter: Filter | null; slot: ReactNode; statusId: string | undefined; nothing: string | null; colourOf(tag: string): TagColour };
}

type StepProps = Pick<PickProps, 'week' | 'onNext' | 'onInbox' | 'onOpenDay' | 'back'> & { data: PlanningData | undefined; model: WeekModel | undefined; layout: Layout; next: string };

/** data and model: the week as planning read it for every step. next: what Continue says, as it goes on to Schedule or past it. */
export function PickStep(props: StepProps) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    // A row of Planned's sheet, on phone, stays open as things change in it, so it says them itself.
    <SheetSays on={!!open}>
      <PickBody {...props} plannedOpen={open} openPlanned={setOpen} />
    </SheetSays>
  );
}

function PickBody(props: StepProps & Pick<PickProps, 'plannedOpen' | 'openPlanned'>) {
  const { week, data, model } = props;
  const { clock } = useApp();
  const known = useFilterTags(!!data)?.known;
  const { filter, setFilter, notice } = useTagFilter(known);
  const statusId = useId();
  const toast = useToast();
  const [said, setSaid] = useState('');
  const later = useLater();

  const pickWrite = useMutation((w, id: string, minutes: Minutes) => setWeekPick(w, week, id, minutes));
  const planWrite = useMutation((w, fields: Fields<'week_plan'>) => w.create('week_plan', { week_start: week, ...fields }, weekPlanId(week)));
  // The aims as they were go back on the week's plan, which stays.
  const aimsWrite = useMutation(async (w, fields: Pick<Fields<'week_plan'>, 'aims' | 'skipped_aims'>) => {
    const id = weekPlanId(week);
    const was = await getRecord(w.sql, 'week_plan', id);
    await w.create('week_plan', { week_start: week, ...fields }, id);
    return recorded(w.sql, { writes: [{ type: 'week_plan', id, fields: { aims: was?.aims ?? {}, skipped_aims: was?.skipped_aims ?? [] } }] });
  });
  // Each change comes back with what it wrote, for the undo history.
  const taskWrite = useMutation(async (w, fn: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await fn(w)));
  const unpickAsk = useUnpickAsk();
  // What each Mark done here wrote, so Undo puts back the picks and blocks it freed, and a repeating one off's date.
  const [doneHere, setDoneHere] = useState<Record<string, PlanChange>>({});
  // Each task dropped from Needs a new time here, with what puts it back, so its row stays until the step is left.
  const [droppedHere, setDroppedHere] = useState<Record<string, { row: PickTask; reverse: PlanChange }>>({});

  // Pick as the step was entered: its rows keep that order, and the groups they were in, until it's entered again.
  const entered = useRef<PickView | null>(null);

  // It reads the whole history, so it's worked out only when the data changes or the tag filter does, not on every
  // render: a live region line, a card opening or a save's pending state. On a five-year account it took about 200 ms.
  const view = useMemo(() => {
    if (!data || !model) return null;
    const live = pickModel(data, model, clock, filter, later);
    entered.current ??= live;
    return holdOrder(
      live,
      entered.current,
      Object.values(droppedHere).map((x) => x.row),
    );
  }, [data, model, clock, filter, later, droppedHere]);
  // plan.step's end: a pick, an estimate or the step just opened, drawn.
  useDrawn('plan.step', !!view, view);
  if (!data || !model || !view) return null;
  const { open, use, weekPlan, numbers } = model;

  // The week's time once a change is made, as Does it fit says it: '7h 5m planned, 22h 55m free of 30h', '25h 20m
  // planned, 1h 20m over'.
  const fitWords = (after: Minutes) => Object.values(numbersWords({ planned: { total: after }, free: open - after, available: numbers.available })).join(', ');
  // Adding and removing are said aloud, from the time used before. A slider's steps aren't, since the slider says its
  // own value, and a change with a toast isn't, since the toast says it.
  const changeBy = (title: string, delta: Minutes, verb: 'added' | 'removed') => setSaid(`${title} ${verb}. ${fitWords(use.used + delta)}.`);
  const freeWords = (free: Minutes) => numbersWords({ planned: { total: open - free }, free, available: numbers.available }).rest;
  const undoable = (
    done: Recorded | undefined,
    message: string,
    step: Omit<ToastStep, keyof Recorded>,
    options: { spoken?: string; focusUndo?: boolean; stay?: boolean } = {},
  ) => {
    if (done) toast.show(message, { ...options, step: { ...step, ...done } });
  };
  /** Once an add to the week is saved, shows it on the larger week-fit ring. */
  const added = <T,>(done: T) => {
    if (done) addedToWeek(week);
    return done;
  };
  const ofTask = (row: PickTask) => ({ type: 'task' as const, id: row.c.task.id });
  const ofMilestone = (ms: Milestone) => ({ type: 'milestone' as const, id: ms.id });
  const aimsNow = weekPlan?.aims ?? {};
  const skipped = weekPlan?.skipped_aims ?? [];
  const aimRows = model.aimRows(model.planned);
  const aimSetting = (bucket: string, name: string, usual: Minutes | null | undefined): AimSetting => {
    const row = aimRows.find((r) => r.bucket === bucket);
    return { bucket, name, value: aimsNow[bucket] ?? usual ?? 0, usual: usual ?? 0, canSkip: !!row && aimWords(row).canSkip, skipped: skipped.includes(bucket) };
  };
  const tasks = (n: number) => `${n} ${n === 1 ? 'task' : 'tasks'}`;
  const tagColour = (tag: string) => colourOf(tag, data.settings);
  const many = async (rows: readonly PickTask[], fn: (w: Writer, row: PickTask) => Promise<PlanChange>) =>
    taskWrite.run(async (w) => {
      const writes = [];
      for (const r of rows) writes.unshift(...(await fn(w, r)).writes);
      return { writes };
    });
  const finish = (w: Writer, t: PickTask['c']['task']) => (t.kind === 'one_off' ? tickOneOff(w, t.id, clock) : closeTask(w, t.id, 'done', clock));
  // A new record, and with it, for a task in this week, its pick; Undo deletes both.
  /** Adds a record, picked for the week or not. A one off at a time of day lands then too, which its message says. */
  const after = addWeeks(week, 1);
  const afterName = formatWeekRange(after);
  const create = async <T extends 'task' | 'milestone' | 'project'>(type: T, fields: Fields<T>, pick: Minutes | null, message: string, stay = false, into = week) => {
    const id = newId(clock);
    let placed = '';
    const done = await taskWrite.run(async (w) => {
      await w.create(type, fields, id);
      const picked = pick === null ? { writes: [] } : await pickChange(w, into, id, pick, clock);
      const timed = type === 'task' ? await placeSetTimes(w, clock, { ...(fields as Fields<'task'>), id } as Task) : { writes: [], placed: [] };
      placed = timed.placed.length ? ` ${placedMessage(timed.placed, clock)}` : '';
      return { writes: [...timed.writes, ...picked.writes, { type, id, fields: { deleted_at: nowInstant(clock) } }] };
    });
    if (!done) return undefined;
    if (pick !== null && into === week) added(done);
    undoable(done, `${message}${placed}`, { name: 'Add', subject: { type, id }, ...(placed ? { words: message } : {}) }, {
      ...(pick === null || into !== week ? {} : { spoken: `${fitWords(use.used + pick)}.` }),
      ...(stay ? { stay } : {}),
    });
    return id;
  };
  /** A pick of a task set to Later brings it back: the mark goes in the same change, so Undo puts back both. */
  const bringingBack = async (w: Writer, t: Task, picked: PlanChange): Promise<PlanChange> =>
    later && t.later_on && picked.writes.length ? { writes: [...(await bringBack(w, [t.id])).writes, ...picked.writes] } : picked;
  /** Out of the week, and a day in the week with it: that day is what picked it, and the day's list would keep it. */
  const unpick = async (w: Writer, row: PickTask): Promise<PlanChange> => {
    const t = row.c.task;
    const unpicked = await pickChange(w, week, t.id, null, clock);
    const s = t.schedule?.type === 'once' ? t.schedule : null;
    const inWeek = !!s?.from && s.from <= addDays(week, 6) && (s.to ?? s.from) >= week;
    const dated = inWeek ? await applyPlanChange(w, { writes: [{ type: 'task', id: t.id, fields: dayFields(null) }] }) : { writes: [] };
    return { writes: [...dated.writes, ...unpicked.writes] };
  };
  const inWeekWords = (minutes: Minutes, choice: WeekChoice) => (choice ? `, ${formatMinutes(minutes)} in ${choice === 'next' ? afterName : 'this week'}` : '');
  /** A task's minutes into the week after, on top of any it has there: from the week planned, or what adding it adds. */
  const intoNext = async (w: Writer, r: PickTask): Promise<PlanChange> => {
    const had = await getRecord(w.sql, 'week_pick', weekPickId(after, r.c.task.id));
    const there = had && !had.deleted_at ? had.minutes : 0;
    const added = await bringingBack(w, r.c.task, await pickChange(w, after, r.c.task.id, there + (r.c.picked ? r.c.week : r.adds), clock));
    const dropped = r.c.picked ? await unpick(w, r) : { writes: [] };
    return { writes: [...dropped.writes, ...added.writes] };
  };

  /**
   * Takes tasks out of the week, with Undo. Any with blocks still to come this week asks once whether they go too, as
   * the Schedule step's Remove from this week takes them; Esc leaves everything as it was.
   */
  const outOfWeek = async (rows: readonly PickTask[], focusUndo: boolean) => {
    const ids = new Set(rows.map((r) => r.c.task.id));
    const ahead = data.blocks.filter((b) => b.task_id && ids.has(b.task_id) && instantMs(b.start) > clock.now());
    const what = rows.length === 1 ? rows[0]!.title : tasks(rows.length);
    // One that asks isn't timed, since the answer is a person's time.
    if (!ahead.length) perf.start('plan.step', inputNow());
    const answer = ahead.length ? await unpickAsk.ask(what, ahead.length, rows.length > 1) : 'keep';
    if (answer === 'cancel') return;
    const off = answer === 'take' ? ahead : [];
    const done = await taskWrite.run(async (w) => {
      const writes: RecordWrite[] = [];
      for (const b of off) writes.unshift(...(await removeBlock(w, b.id)).writes);
      for (const r of rows) writes.unshift(...(await unpick(w, r)).writes);
      return { writes };
    });
    // Blocks kept still take their time, as any task's on the calendar does.
    const kept = answer === 'keep' ? ahead.reduce((s, b) => s + blockMinutes(b), 0) : 0;
    const freed = rows.reduce((s, r) => s + r.c.week, 0) - kept;
    const blocks = off.length === 1 ? `${rows.length > 1 ? 'their' : 'its'} block` : `${rows.length > 1 ? 'their' : 'its'} ${off.length} blocks`;
    undoable(done, `Removed ${what} from this week${off.length ? `, and removed ${blocks} from the calendar` : ''}.`, { name: 'Remove from this week', subject: ofTask(rows[0]!) }, {
      spoken: `${freeWords(use.free + Math.max(0, freed))}.`,
      focusUndo,
    });
  };

  const pickProps: PickProps = {
    week,
    model,
    view,
    said,
    aims: [
      ...model.ranked.map((p) => aimSetting(p.project.id, p.project.title, p.project.weekly_aim)),
      aimSetting(ONE_OFFS_BUCKET, 'One offs', data.settings.one_offs_weekly_aim),
    ],
    add: async (row) => {
      perf.start('plan.step', inputNow());
      if (!(later && row.c.task.later_on)) {
        changeBy(row.title, row.adds, 'added');
        added(await pickWrite.run(row.c.task.id, row.adds));
        return;
      }
      // Back from Later, which only Undo puts back, so it says so with a toast.
      const done = added(await taskWrite.run(async (w) => bringingBack(w, row.c.task, await pickChange(w, week, row.c.task.id, row.adds, clock))));
      undoable(done, `Added ${row.title}, ${formatMinutes(row.adds)}.`, { name: 'Add to this week', subject: ofTask(row) }, { spoken: `${fitWords(use.used + row.adds)}.` });
    },
    pickMany: async (rows) => {
      const sum = rows.reduce((s, r) => s + r.adds, 0);
      const done = added(await many(rows, async (w, r) => bringingBack(w, r.c.task, await pickChange(w, week, r.c.task.id, r.adds, clock))));
      undoable(done, `Added ${rows.length === 1 ? rows[0]!.title : tasks(rows.length)}, ${formatMinutes(sum)}.`, { name: 'Add to this week', subject: ofTask(rows[0]!) }, {
        spoken: `${fitWords(use.used + sum)}.`,
        focusUndo: true,
      });
    },
    addSuggested: async (items) => {
      const sum = items.reduce((s, x) => s + x.row.adds, 0);
      const done = await taskWrite.run(async (w) => {
        const writes: RecordWrite[] = [];
        for (const { row, slots } of items) {
          writes.unshift(...(await pickChange(w, week, row.c.task.id, row.adds, clock)).writes);
          for (const slot of slots) writes.unshift(...(await placeBlock(w, row.c.task.id, slotInstants(slot, clock.zone()), clock)).writes);
        }
        return { writes };
      });
      added(done);
      const what = items.length === 1 ? items[0]!.row.title : tasks(items.length);
      const placed = items.filter((x) => x.slots.length).length;
      const message = placed === items.length ? `Added and placed ${what}, ${formatMinutes(sum)}.` : `Added ${what}, ${formatMinutes(sum)}, and placed ${placed}.`;
      undoable(done, message, { name: 'Add to this week', subject: ofTask(items[0]!.row) }, { spoken: `${fitWords(use.used + sum)}.`, focusUndo: true });
    },
    weekNames: [formatWeekRange(week), afterName],
    toNextWeek: async (rows, focusUndo = true) => {
      const sum = rows.reduce((s, r) => s + (r.c.picked ? r.c.week : r.adds), 0);
      const freed = rows.reduce((s, r) => s + (r.c.picked ? r.c.week : 0), 0);
      const done = await many(rows, intoNext);
      const one = rows.length === 1 ? rows[0]! : null;
      const message = one?.c.picked ? `Moved ${one.title} to ${afterName}.` : `Added ${one ? one.title : tasks(rows.length)} to ${afterName}, ${formatMinutes(sum)}.`;
      undoable(done, message, { name: one?.c.picked ? 'Move' : 'Add to next week', subject: ofTask(rows[0]!) }, {
        ...(freed ? { spoken: `${freeWords(use.free + freed)}.` } : {}),
        focusUndo,
      });
    },
    dropMany: (rows) => outOfWeek(rows, true),
    doneMany: async (rows) => {
      const freed = rows.reduce((s, r) => s + (r.c.picked ? r.c.week : 0), 0);
      const each: Record<string, PlanChange> = {};
      const done = await many(rows, async (w, r) => (each[r.c.task.id] = await finish(w, r.c.task)));
      if (!done) return;
      setDoneHere((d) => ({ ...d, ...each }));
      const ids = Object.keys(each);
      const words = rows.length === 1 ? `${rows[0]!.title} done.` : `${tasks(rows.length)} done.`;
      undoable(
        done,
        `${words}${freed ? ` ${formatMinutes(freed)} freed.` : ''}`,
        {
          name: 'Mark done',
          subject: ofTask(rows[0]!),
          ...(freed ? { words } : {}),
          after: () => setDoneHere((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !ids.includes(id)))),
        },
        { spoken: `${freeWords(use.free + freed)}.`, focusUndo: true },
      );
    },
    keepMilestone: async (plan, ms, date, add) => {
      const sum = add.reduce((s, r) => s + r.c.left, 0);
      const done = await taskWrite.run(async (w) => {
        const moved = await applyPlanChange(w, withStatusLine(plan, moveMilestone(plan, ms.id, date, model.ctx), model.ctx));
        const picks: RecordWrite[] = [];
        for (const r of add) picks.unshift(...(await pickChange(w, week, r.c.task.id, r.c.left, clock)).writes);
        return { writes: [...picks, ...moved.writes] };
      });
      if (sum) added(done);
      const words = `Kept ${ms.title}, due ${formatDate(date)}.`;
      undoable(done, `${words}${sum ? ` Added ${formatMinutes(sum)}.` : ''}`, { name: 'Update date', subject: ofMilestone(ms), ...(sum ? { words } : {}) }, {
        spoken: `${fitWords(use.used + sum)}.`,
        focusUndo: true,
      });
    },
    milestoneDone: async (plan, ms) => {
      const open = plan.tasks.filter((t) => t.milestone_id === ms.id && !t.done_at && !t.cancelled_at).map((t) => t.id);
      const done = await taskWrite.run(async (w) => {
        const work = open.length ? await scheduledWork(w.sql, open, clock) : {};
        return applyPlanChange(w, withStatusLine(plan, markMilestoneDone(plan, ms.id, work, model.ctx), model.ctx));
      });
      undoable(done, `Marked ${ms.title} done${open.length ? `, and ticked ${tasks(open.length)}` : ''}.`, { name: 'Mark done', subject: ofMilestone(ms) }, { focusUndo: true });
    },
    dropMilestone: async (plan, ms) => {
      const done = await taskWrite.run((w) => applyPlanChange(w, withStatusLine(plan, dropMilestone(plan, ms.id, { cancelOpen: false }, model.ctx), model.ctx)));
      undoable(done, `Dropped ${ms.title}.`, { name: 'Drop', subject: ofMilestone(ms) }, { focusUndo: true });
    },
    moveMilestones: async (items) => {
      const done = await taskWrite.run(async (w) => {
        const writes: RecordWrite[] = [];
        for (const { plan, milestone, date } of items) writes.unshift(...(await applyPlanChange(w, withStatusLine(plan, moveMilestone(plan, milestone.id, date, model.ctx), model.ctx))).writes);
        return { writes };
      });
      const one = items.length === 1 ? items[0]! : null;
      const date = items.every((x) => x.date === items[0]!.date) ? `, due ${formatDate(items[0]!.date)}` : '';
      undoable(done, `Kept ${one ? one.milestone.title : `${items.length} milestones`}${date}.`, { name: 'Update date', subject: ofMilestone(items[0]!.milestone) }, { focusUndo: true });
    },
    carriedWeek: async (row, to) => {
      const id = row.c.task.id;
      const from: WeekChoice = row.c.picked ? 'this' : view.inNext.has(id) ? 'next' : null;
      const done = await taskWrite.run(async (w) => {
        const out = from === 'this' ? await pickChange(w, week, id, null, clock) : from === 'next' ? await pickChange(w, after, id, null, clock) : { writes: [] };
        const into = to === 'this' ? await pickChange(w, week, id, row.c.left, clock) : to === 'next' ? await pickChange(w, after, id, row.c.left, clock) : { writes: [] };
        return { writes: [...into.writes, ...out.writes] };
      });
      if (to === 'this') added(done);
      const name = (choice: WeekChoice) => (choice === 'next' ? afterName : 'this week');
      const message = !to
        ? `Removed ${row.title} from ${name(from)}.`
        : from
          ? `Moved ${row.title} to ${name(to)}.`
          : `Added ${row.title} to ${name(to)}, ${formatMinutes(row.c.left)}.`;
      const step = !to ? 'Remove from this week' : from ? 'Move' : to === 'next' ? 'Add to next week' : 'Add to this week';
      undoable(done, message, { name: step, subject: ofTask(row) }, {
        ...(to === 'this' ? { spoken: `${fitWords(use.used + row.c.left)}.` } : {}),
      });
    },
    dropTask: async (row) => {
      const item = model.queue.find((q) => q.id === row.c.task.id);
      const done = await taskWrite.run((w) => (item ? dropWork(w, item, clock) : closeTask(w, row.c.task.id, 'cancelled', clock)));
      if (!done) return;
      setDroppedHere((d) => ({ ...d, [row.c.task.id]: { row, reverse: done.reverse } }));
      undoable(done, `Dropped ${row.title}.`, { name: 'Drop', subject: ofTask(row), after: () => setDroppedHere(({ [row.c.task.id]: _, ...rest }) => rest) });
    },
    isDropped: (row) => !!droppedHere[row.c.task.id],
    undoDrop: async (row) => {
      const was = droppedHere[row.c.task.id];
      if (!was || !(await taskWrite.run((w) => applyPlanChange(w, was.reverse)))) return;
      setDroppedHere(({ [row.c.task.id]: _, ...rest }) => rest);
    },
    // The week's plan has no title, so a refusal says "it".
    saveAims: async (aims, skippedNow) => {
      const done = await aimsWrite.run({ aims, skipped_aims: skippedNow });
      undoable(done, 'Changed the aims for this week.', { name: 'Save', subject: { type: 'week_plan', id: weekPlanId(week) } });
    },
    plannedOpen: props.plannedOpen,
    openPlanned: props.openPlanned,
    skipPractice: async (id, title) => {
      const done = await taskWrite.run((w) => skipPractice(w, week, id, true, clock));
      const off = done?.reverse.writes.filter((x) => x.type === 'time_block').length ?? 0;
      const removed = off ? `, and removed its ${off === 1 ? 'session' : `${off} sessions`} from the calendar` : '';
      undoable(done, `Skipped ${title} this week${removed}.`, { name: 'Skip', subject: { type: 'practice', id } });
    },
    skipPastEnd: (id) => void planWrite.run({ skipped_past_end: [...(weekPlan?.skipped_past_end ?? []), id] }),
    goals: data.records.objectives,
    addTask: (plan, fields, choice, folded = false) => {
      const minutes = fields.estimate_min ?? 0;
      const where = plan.milestones.find((m) => m.id === fields.milestone_id)?.title ?? plan.project.title;
      return create('task', fields, choice ? minutes : null, `Added ${fields.title} to ${where}${inWeekWords(minutes, choice)}.`, folded, choice === 'next' ? after : week);
    },
    // Tagged to this stretch, so one with no date reads "by" its end and is never outside it as soon as it's made.
    addMilestone: (plan, title, due) =>
      create('milestone', { project_id: plan.project.id, title, due, stretch: view.stretch?.start ?? null, added_on: today(clock) }, null, `Added milestone ${title} to ${plan.project.title}.`),
    addProject: (fields) =>
      create('project', { ...fields, added_on: today(clock) }, null, `Added project ${fields.title}, ${formatDate(fields.start!)} to ${formatDate(fields.end!)}.`),
    addOneOff: (fields, choice) => {
      const minutes = fields.estimate_min ?? 0;
      return create('task', fields, choice ? minutes : null, `Added ${fields.title} to One offs${inWeekWords(minutes, choice)}.`, false, choice === 'next' ? after : week);
    },
    saveTime: async (row, minutes, estimate, when) => {
      perf.start('plan.step', inputNow());
      const t = row.c.task;
      const left = t.remaining_min != null;
      const estChanged = estimate !== minutesLeft(t);
      // An estimate that's all on the calendar already leaves nothing to add.
      const weekChanged = row.c.picked ? minutes !== row.c.week : !(minutes === 0 && estimate > 0);
      const done = await taskWrite.run(async (w) => {
        const back = estChanged
          ? await applyPlanChange(w, { writes: [{ type: 'task', id: t.id, fields: left ? { remaining_min: estimate || null } : { estimate_min: estimate || null } }] })
          : { writes: [] };
        // A new day keeps its deadline or time range, unless a time range was chosen too; no day takes them with it.
        const dated = when
          ? await applyPlanChange(w, { writes: [{ type: 'task', id: t.id, fields: dayFields((when.day ?? (t.schedule?.type === 'once' ? t.schedule.from : null)) || null, null, { deadline: t.deadline === true, between: when.between !== undefined ? when.between : betweenOf(t) }) }] })
          : { writes: [] };
        const changed = weekChanged ? await pickChange(w, week, t.id, minutes, clock) : { writes: [] };
        const picked = minutes > 0 ? await bringingBack(w, t, changed) : changed;
        return { writes: [...picked.writes, ...dated.writes, ...back.writes] };
      });
      if (weekChanged) added(done);
      const parts = [
        when?.day !== undefined && (when.day ? formatWeekday(when.day) : 'no day'),
        when?.between !== undefined && (when.between ? hours(when.between).shown : 'no time'),
        weekChanged && `${formatMinutes(minutes)} this week`,
        estChanged && (estimate ? `${formatMinutes(estimate)} ${left ? 'left' : 'estimate'}` : 'no estimate'),
      ].filter(Boolean);
      undoable(done, `${t.title}, ${parts.join(', ')}.`, { name: 'Save', subject: ofTask(row) });
    },
    dropFromWeek: (row, focusUndo = false) => outOfWeek([row], focusUndo),
    isDone: (row) => row.done || !!doneHere[row.c.task.id],
    markDone: async (row, focusUndo = false) => {
      const t = row.c.task;
      const done = await taskWrite.run((w) => finish(w, t));
      if (!done) return;
      setDoneHere((d) => ({ ...d, [t.id]: done.reverse }));
      // Its pick goes with it, so say what that freed. The toast is the announcement; its spoken words end with the fit.
      const freed = row.c.picked ? row.c.week : 0;
      const words = `${row.title} done.`;
      undoable(
        done,
        freed ? `${words} ${formatMinutes(freed)} freed.` : words,
        { name: 'Mark done', subject: ofTask(row), ...(freed ? { words } : {}), after: () => setDoneHere(({ [t.id]: _, ...rest }) => rest) },
        { spoken: `${freeWords(use.free + freed)}.`, focusUndo },
      );
    },
    undoDone: async (row) => {
      const t = row.c.task;
      const reverse = doneHere[t.id] ?? { writes: [{ type: 'task', id: t.id, fields: { done_at: null } }] };
      if (!(await taskWrite.run((w) => applyPlanChange(w, reverse)))) return;
      setDoneHere(({ [t.id]: _, ...rest }) => rest);
    },
    next: props.next,
    onNext: props.onNext,
    onInbox: props.onInbox,
    onOpenDay: props.onOpenDay,
    back: props.back,
    tags: {
      filter,
      slot: (
        <TagFilter
          filter={filter}
          onChange={setFilter}
          known={known ?? []}
          here={view.tagged.here}
          shown={view.tagged.shown}
          total={view.tagged.total}
          colourOf={tagColour}
          phone={props.layout === 'phone'}
          statusId={statusId}
          notice={notice}
        />
      ),
      statusId: (known?.length ?? 0) > 0 || filter ? statusId : undefined,
      nothing: filter && view.tagged.total > 0 && !view.tagged.shown ? nothingTagged('your projects or One offs', filter) : null,
      colourOf: tagColour,
    },
  };
  return (
    <>
      {props.layout === 'phone' ? <PickPhone {...pickProps} /> : <PickDesktop {...pickProps} />}
      {unpickAsk.asking}
    </>
  );
}
