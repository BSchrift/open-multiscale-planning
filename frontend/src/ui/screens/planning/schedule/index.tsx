// Schedule: the week's practices, then its picked work, one at a time, most pressing first. Sessions already at their
// set times are a ticked group below, each of which can be taken off; one whose set time is taken asks first, with why.
// Each can be placed, left unscheduled, removed from this week or placed later, after the rest; for a practice, Skip for
// its day or this week stands for removing it. Each waits as a block at its best time with other suggested times; it
// drags anywhere on a 15-minute grid and snaps to a suggestion. Place here puts it on the week, taking any block it lands on off to place again, and a shorter block leaves the rest to place.
// Desktop places on the week grid beside the list, with the current task pinned above it under Now; phone compares days
// in a strip over one day, with the current task in a dock. A task can be taken out of this week from the list, and a
// placed task's block can finish the task, as Done does in Today's block popup. A task's row, block or name opens its
// popup, and a row or block is chosen behind it; nothing moves until it's dragged or placed. A new task can be made
// while one waits, by a hold on empty time as on Today and Week, on desktop also by a mouse dragged on it or a right-click,
// on phone also from + in the step's bar; the one waiting stays where it is. The tag filter's slot at the top keeps to the
// list only the picked tasks with the chosen tags, and the week's blocks without them go under the veil, as on Week.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { moveBlock, nextBlock, placeBlock, placeSession, placeWeekPractices, removeBlock, skipPractice, skipSession, unscheduleBlock } from '../../../../core/blocks';
import { addDays, formatMinutes, formatTimeOfDay, formatWeekday, localDate, weekday, weekDates, weekRange } from '../../../../core/dates';
import type { PlanChange, RecordWrite } from '../../../../core/plan';
import { weekPractices } from '../../../../core/queries';
import { followMessage, keepSetTime, setTime, whySaid } from '../../../../core/setTimes';
import type { FollowChange } from '../../../../core/setTimes';
import { sessionDay } from '../../../../core/records';
import type { Writer } from '../../../../core/records';
import { colourOf, tagsOf } from '../../../../core/tags';
import { closestFit, defaultSlot, DRAFT_MIN, DRAWN_DAY, GRID, isTaken, offers, otherOffers, placeRest, practiceSlots, slotInstants, slotNotes } from '../../../../core/slots';
import { SLIDER_STEP } from '../../../components/EstimateSlider';
import type { Slot, SlotContext, Work } from '../../../../core/slots';
import type { LocalDate, Minutes } from '../../../../core/types';
import { recorded } from '../../../../core/undo';
import type { Layout } from '../../../app/registry';
import { useDrawn } from '../../../app/drawn';
import { useNav } from '../../../app/nav';
import { useApp, useMutation, useQuery } from '../../../app/store';
import { undoMessage, useUndoHistory } from '../../../app/undoHistory';
import type { HeldStep } from '../../../app/undoHistory';
import { isTaskBlock } from '../../../components/blocks/describe';
import { KeepAsk } from '../../../components/editors/KeepAsk';
import { useBothAsk } from '../../../components/blocks/BothAsk';
import { useBlockCommands } from '../../../components/blocks/useBlockCommands';
import { shortened, SplitAsk } from '../../../components/editors/SplitAsk';
import type { Shortened } from '../../../components/editors/SplitAsk';
import { DAY_NAMES, keepQuestion } from '../../../components/editors/PracticeSchedule';
import type { KeepChoice } from '../../../components/editors/PracticeSchedule';
import { Popover } from '../../../components/Popover';
import { Sheet } from '../../../components/Sheet';
import { onTaps, ToastWords, useFromKeys, useToast } from '../../../components/Toast';
import type { Say, ToastStep } from '../../../components/Toast';
import { TaskName, useOpenTask } from '../../../components/task/TaskName';
import { useFocusLanding } from '../../../components/useFocusLanding';
import { dayName, slotRange } from '../../../components/weekgrid';
import { HoldWeekGrid } from '../../../components/weekgrid/HoldWeekGrid';
import type { GridBlock, GridGhost, PlacedBlock } from '../../../components/weekgrid';
import { DayStrip, PackedDay } from '../../../components/week/DayStrip';
import { DragDay } from '../../week/DragDay';
import type { PlanningData, WeekModel } from '../model';
import { useNewTask } from '../WeekFit';
import { pickChange } from '../../../../core/weekPick';
import type { SuggestedTime } from '../pick/PickStep';
import { queued, scheduleModel, waits } from './model';
import type { Choices, SchedRow } from './model';
import './schedule.css';
import { Button, Fold, nothingTagged, TagFilter, useFilterTags, useTagFilter } from '../../../components/ds';
import { Icon } from '../../../components/ds/Icon';

interface ScheduleStepProps {
  /** The Monday being planned. */
  week: LocalDate;
  /** The week as planning read it for every step. */
  data: PlanningData | undefined;
  model: WeekModel | undefined;
  layout: Layout;
  /** Phone: the day to show first, when Review opened it on one. */
  day?: LocalDate;
  /** Phone: from Open the day in Pick's Add suggested, the time whose day to open on, drawn there dashed. */
  opened?: SuggestedTime | undefined;
  /** What was put off or left unscheduled, kept while planning is open. */
  choices: Choices;
  onChoices(change: (was: Choices) => Choices): void;
  /** Moves on to Review. */
  onContinue(): void;
  /** On phone, whether a block is being placed or changed, whose own button is then the one filled. */
  onPlacing?(on: boolean): void;
}

const { from: DAY_FROM, to: DAY_TO } = DRAWN_DAY;
const same = (a: Slot, b: Slot) => a.date === b.date && a.start === b.start && a.end === b.end;
/** '4 to place · 1 unscheduled' and what's at a set time under it, where phone has no room for all three in a line. */
const lines = (parts: string) => parts.replace(/( · .*) · /, '$1\n');
/** 'A', 'A and B', 'A, B and C' */
const listed = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** Drawn while the phone's dock has a filled button of its own, to say so. */
function Placing(props: { tell: ((on: boolean) => void) | undefined }) {
  const { tell } = props;
  useLayoutEffect(() => {
    tell?.(true);
    return () => tell?.(false);
  }, [tell]);
  return null;
}

export function ScheduleStep(props: ScheduleStepProps) {
  const { week, layout, data, model, choices, onChoices } = props;
  const phone = layout === 'phone';
  const { clock } = useApp();
  const toast = useToast();
  const zone = clock.zone();
  const known = useFilterTags(!!data)?.known;
  const { filter, setFilter, notice } = useTagFilter(known);
  const statusId = useId();
  const sessions = useQuery((sql) => weekPractices(sql, weekRange(week, zone)), [week]).data;
  // Each change comes back with what it wrote, for the undo history.
  const { run } = useMutation(async (w, fn: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await fn(w)));
  const history = useUndoHistory();

  /** The task chosen from the list, else the first with time to place. */
  const [selected, setSelected] = useState<string | null>(null);
  /** A placed block being changed. */
  const [editId, setEditId] = useState<string | null>(null);
  // Where each task's block was moved before it's placed, by task and what's left to place, so choosing another task or
  // block, or the same one again, never sends it back to its suggested time.
  const [drafts, setDrafts] = useState<Readonly<Record<string, Slot | undefined>>>({});
  /** The suggested time a task waited at when a new one was made, by the same key, which holds while it's free. */
  const [kept, setKept] = useState<{ key: string; slot: Slot } | null>(null);
  const [ask, setAsk] = useState<{ blockId: string; wasMin: Minutes } | null>(null);
  const both = useBothAsk();
  // A task's block made shorter asks what about the rest, until answered or another block is chosen.
  const [split, setSplit] = useState<Shortened | null>(null);
  /** Phone: the day looked at, while it differs from the current block's. */
  const [look, setLook] = useState<{ key: string; date: LocalDate } | null>(
    props.opened ? { key: '', date: props.opened.slot.date } : props.day ? { key: 'review', date: props.day } : null,
  );
  const [listOpen, setListOpen] = useState(false);
  const [practicesOpen, setPracticesOpen] = useState(false);
  /** The sessions at their set times, listed one by one. */
  const [setOpen, setSetOpen] = useState(false);
  /** The task whose Remove from this week is asking first, and whether from the task being placed rather than its row. */
  const [removing, setRemoving] = useState<{ id: string; current?: boolean } | null>(null);
  const lenFrom = useRef<PlacedBlock | null>(null);
  const lenId = useId();
  const groupId = useId();
  const land = useFocusLanding();
  const nowRef = useRef<HTMLHeadingElement>(null);
  const noneRef = useRef<HTMLHeadingElement>(null);
  const nowBox = useRef<HTMLElement>(null);
  const listBox = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  // Desktop: a row focused while scrolled under the pinned Now stops clear of it, so focus is never hidden behind it.
  useLayoutEffect(() => listBox.current?.style.setProperty('--now-h', `${nowBox.current?.offsetHeight ?? 0}px`));
  // The app's toast sits under a phone flow, so phone says it above the dock, as Pick tasks does.
  const [flash, setFlash] = useState<{ text: string; undo?: () => unknown; stay?: boolean; key: number } | null>(null);
  const flashes = useRef(0);
  const fromKeys = useFromKeys();
  useEffect(() => {
    if (!flash) return;
    // A tap elsewhere puts it away, as it does the app's toast, so the day under it is soon clear.
    const stop = onTaps((target) => {
      if (!target.closest?.('.pktoast')) setFlash(null);
    });
    // In the iPhone tests that ask, only that does, as with the app's toast there (Toast.tsx): on CI's Simulator, finding
    // and tapping its Undo has taken longer than its five seconds.
    const timer = window.multiscaleToastsStay || flash.stay ? undefined : setTimeout(() => setFlash(null), flash.undo ? 5000 : 3500);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [flash]);
  // At the accessibility text sizes the step scrolls whole, so what it says, above the dock, is brought into sight from
  // the buttons below, and again once focus has landed under it.
  const flashRef = useRef<HTMLDivElement>(null);
  const showFlash = () => flashRef.current?.scrollIntoView?.({ block: 'nearest' });
  useEffect(showFlash, [flash]);
  const dockFocus = (event: FocusEvent) => event.target === event.currentTarget && requestAnimationFrame(showFlash);
  // A change is recorded in the undo history, as the app's toast records it, and Undo here undoes it from there.
  const say = useCallback<Say>(
    (text, o) => {
      const show = (message: string, undo?: () => unknown, stay = false) => setFlash({ text: message, ...(undo ? { undo } : {}), stay, key: ++flashes.current });
      if (o?.step && history) {
        history.push({ ...o.step, words: o.step.words ?? text });
        const undo = async (step?: HeldStep) => {
          const outcome = await history.undo({ showing: true, step });
          // Tried again it's the one that failed, as a change can have come since.
          if (outcome.kind === 'failed') show(undoMessage(outcome), () => undo(outcome.step), fromKeys.current);
          else if (outcome.kind !== 'done') show(undoMessage(outcome));
        };
        show(text, () => undo(), fromKeys.current);
      } else show(text, o?.undo);
    },
    [history, fromKeys],
  );
  const notify = (text: string, step?: ToastStep, focusUndo = false) => (phone ? say : toast.show)(text, step ? { step, focusUndo } : {});
  // Mark done says what it did as Today's block popup does, in the step's own toast on phone.
  const commands = useBlockCommands(phone ? say : undefined);
  const nav = useNav();
  const openTask = useOpenTask();
  /** Phone: New task's hour, which the day shown drafts and opens Capture on. */
  const [newAt, setNewAt] = useState<{ date: LocalDate; minute: number } | null>(null);
  // The phone's + in the step's bar is New task here, read from the latest render.
  const newTaskRef = useRef<() => void>(() => {});
  useNewTask(phone ? () => newTaskRef.current() : undefined);

  useDrawn('plan.step', !!data && !!model && !!sessions, model);
  if (!data || !model || !sessions) return null;
  const s = scheduleModel(data, model, sessions, clock, filter);
  const rows = queued(s.rows, choices);
  const ctx = model.slot;
  const blockOf = (id: string | null) => (id ? s.blocks.find((b) => b.id === id) : undefined);
  /** The row a block belongs to: its task's or its practice's. */
  const rowId = (x: PlacedBlock) => x.task_id ?? x.practice_id;
  // What the undo history names a change by.
  const ofRow = (r: SchedRow) => ({ type: r.practice ? ('practice' as const) : ('task' as const), id: r.id });
  const ofBlock = (x: PlacedBlock) => ({ type: 'time_block' as const, id: x.id });

  // On phone, a block outside the list, such as a practice session, can be selected too.
  const edited = blockOf(editId);
  const other = phone && edited && !s.rows.some((r) => r.id === rowId(edited)) ? edited : undefined;
  const cur = other ? undefined : (rows.find((r) => r.id === selected) ?? rows.find((r) => waits(r, choices)));
  const editB = other ?? (cur && (edited && rowId(edited) === cur.id ? edited : cur.toPlace <= 0 ? cur.blocks[cur.blocks.length - 1] : undefined));
  const work: Work = cur?.work ?? { kind: editB?.kind === 'one_off' ? 'one_off' : 'project' };
  // While a block changes, its own time is free.
  const ctxOut: SlotContext = editB ? { ...ctx, placed: ctx.placed.filter((p) => p.id !== editB.id) } : ctx;
  const draftKey = cur && !editB ? `${cur.id}:${cur.toPlace}` : '';
  // A practice is suggested on its own days at its usual time, as Place the rest would put it.
  const usual = cur?.practice && !editB ? practiceSlots(cur.practice, ctx, model.weekPlan?.skipped_sessions ?? []) : null;
  // A new task fills its day a little, which would move the suggested time to an emptier one, so the task waiting stays
  // where it was drawn, unless the new one took its time.
  const stays = kept?.key === draftKey && !isTaken(kept.slot.date, kept.slot.start, kept.slot.end, ctx) ? kept.slot : null;
  const draftSlot = !cur || editB ? null : (drafts[draftKey] ?? stays ?? usual?.[0] ?? defaultSlot(Math.min(cur.toPlace, cur.length), cur.work, ctx));
  const setDraft = (slot: Slot) => setDrafts((d) => ({ ...d, [draftKey]: slot }));
  const b: Slot | null = editB ?? draftSlot;
  // Placing takes what the draft overlaps off the calendar, to place again. Until then it only floats over them, and
  // what's under way or done with stays.
  const bumped = !draftSlot ? [] : s.blocks.filter((x) => !x.past && x.date === draftSlot.date && x.start < draftSlot.end && draftSlot.start < x.end);
  const len = b ? b.end - b.start : 0;
  // A session placed keeps its time of day on another, or the nearest free, wherever a task would be suggested.
  const sameTime = editB?.practice_id
    ? weekDates(week).flatMap((date) => {
        const start = ctx.keptFree?.includes(date) ? null : closestFit(date, editB.start, len, work.kind, ctxOut);
        return start === null ? [] : [{ date, start, end: start + len }];
      })
    : null;
  const atTimes = usual?.map((x) => ({ ...x, end: x.start + len })) ?? sameTime;
  const found = !b ? [] : (atTimes ?? offers(len, work, ctxOut));
  const others = !b ? [] : atTimes ? found.filter((x) => !same(x, b)).slice(0, 4) : otherOffers(b, work, ctxOut);
  const curKey = editB ? `b${editB.id}` : cur ? `c${cur.id}` : 'none';
  // Opened on a day by Open the day: that day, for the block shown first.
  if (look?.key === '') setLook({ key: curKey, date: look.date });
  const firstDay = ctx.earliest.date > week ? ctx.earliest.date : week;
  // The day Review opened it on holds until another day or block is chosen.
  const day = look?.key === curKey || look?.key === 'review' ? look.date : (b?.date ?? look?.date ?? (firstDay > addDays(week, 6) ? week : firstDay));
  const rest = rows.filter((r) => waits(r, choices));
  const placedCount = rows.filter((r) => r.toPlace <= 0).length;
  const unscheduled = rows.length - placedCount - rest.length;
  const progress = [
    s.atSetTimes ? (rest.length ? `${rest.length} to place` : 'Nothing left to place') : `${placedCount} of ${rows.length} placed`,
    ...(unscheduled ? [`${unscheduled} unscheduled`] : []),
    ...(s.atSetTimes ? [`${s.atSetTimes} at their set times`] : []),
  ].join(' · ');

  const reset = () => {
    setAsk(null);
    setLook(null);
  };
  /** Rows left unscheduled wait for a time again. */
  const askAbout = (ids: readonly (string | null | undefined)[]) => onChoices((c) => ({ ...c, unscheduled: c.unscheduled.filter((id) => !ids.includes(id)) }));
  /**
   * A row chooses its task or practice, and a task's opens its popup over it too, as a task does anywhere it shows. On
   * phone, All tasks closes first, so the popup opens from the task's name in the dock, and focus comes back there.
   */
  const pick = (r: SchedRow) => {
    flushSync(() => {
      reset();
      setListOpen(false);
      setSelected(r.id);
      setEditId(r.toPlace <= 0 ? (r.blocks[r.blocks.length - 1]?.id ?? null) : null);
      askAbout([r.id]);
    });
    if (!r.task) return;
    if (phone) dockRef.current?.querySelector<HTMLElement>('.taskname')?.focus();
    openTask(r.id);
  };
  /** A click, tap or Enter on a block chooses it, and a task's block opens the task's popup over it, as on Week. */
  const selectBlock = (x: PlacedBlock) => {
    if (x.task_id && isTaskBlock(x.kind)) openTask(x.task_id);
    if (split?.blockId !== x.id) setSplit(null);
    if (!phone && !s.rows.some((r) => r.id === rowId(x))) return;
    setSelected(rowId(x));
    setEditId(x.id);
    setLook(null);
  };
  // Each choice for a task, or finishing with it, moves on to the next, so focus lands on it: its name at the top on
  // desktop, or its part of the dock on phone.
  const landOnCurrent = () => land(() => (phone ? dockRef.current : (nowRef.current ?? noneRef.current)));
  /**
   * As a new task is drafted, the one waiting and the day in view are kept where they are. Once the draft has gone, saved
   * or not, the one waiting is current again, and takes the focus a press on empty time leaves on the page or its pane.
   */
  const onNewDraft = () => {
    if (draftSlot) setKept({ key: draftKey, slot: draftSlot });
    setLook({ key: curKey, date: day });
    return () => {
      if (!phone) landOnCurrent();
      const place = (phone ? dockRef : nowRef.current ? nowRef : noneRef).current;
      if (place && document.activeElement?.contains(place)) place.focus({ preventScroll: true });
    };
  };
  const moveOn = () => {
    setSelected(null);
    setEditId(null);
    reset();
  };
  /** For Undo: the row is the one being placed again. */
  const backTo = (id: string) => () => {
    landOnCurrent();
    askAbout([id]);
    setSelected(id);
    setEditId(null);
    reset();
  };
  /** Leave unscheduled and Place later change only what the step asks about, so there's nothing to write, or to undo there. */
  const choose = (r: SchedRow, name: string, change: Partial<Choices>, text: string) => {
    const { later } = choices;
    landOnCurrent();
    onChoices((c) => ({ ...c, ...change }));
    moveOn();
    const after = () => {
      onChoices((c) => ({ ...c, later }));
      backTo(r.id)();
    };
    notify(text, { name, subject: ofRow(r), reverse: { writes: [] }, wrote: [], apply: async () => null, after });
  };
  const leave = (r: SchedRow) => choose(r, 'Leave unscheduled', { unscheduled: [...choices.unscheduled, r.id] }, `Left ${r.title} unscheduled.`);
  const placeLater = (r: SchedRow) => choose(r, 'Place later', { later: [...choices.later.filter((id) => id !== r.id), r.id] }, `Moved ${r.title} to the end of the list.`);
  const done = () => {
    landOnCurrent();
    setEditId(null);
    setSelected(cur && waits(cur, choices) ? cur.id : null);
    reset();
  };

  const place = async () => {
    if (!cur || !draftSlot) return;
    // Landing on placed blocks asks first: keep both, send them back to place again, or leave it.
    const under = s.blocks.filter((x) => x.now && x.date === draftSlot.date && x.start < draftSlot.end && draftSlot.start < x.end);
    const on = [...bumped, ...under];
    const answer = on.length ? await both.ask(cur.title, on.map((x) => ({ id: x.id, title: x.title, fixed: !!x.now }))) : 'keep';
    if (answer === 'cancel') return;
    const off = answer === 'replace' ? bumped.filter((x) => !x.now) : [];
    const offNames = listed([...new Set(off.map((x) => x.title))]);
    landOnCurrent();
    const times = slotInstants(draftSlot, zone);
    let refused = false;
    const done = await run(async (w) => {
      const placed = await (cur.practice ? placeSession(w, cur.id, times, clock) : placeBlock(w, cur.id, times, clock));
      // A practice has one session a day, so a day with one refuses another, and nothing else moves either.
      if (!placed.writes.length) {
        refused = true;
        return { writes: [] };
      }
      const writes: RecordWrite[] = [];
      for (const x of off) writes.unshift(...(await unscheduleBlock(w, x.id, week, clock)).writes);
      return { writes: [...placed.writes, ...writes] };
    });
    if (refused) return notify(`${cur.title} is already on ${DAY_NAMES[weekday(draftSlot.date)]}.`);
    if (!done) return;
    // Placed, it waits nowhere: after Undo, or taken off the calendar again, it starts from its suggested time.
    setDrafts((d) => ({ ...d, [draftKey]: undefined }));
    askAbout(off.map(rowId));
    notify(off.length ? `Removed ${offNames} from the calendar to place again` : `Placed ${cur.title}, ${formatWeekday(draftSlot.date)} ${formatTimeOfDay(draftSlot.start)}.`, {
      name: 'Place here',
      subject: ofRow(cur),
      ...done,
      after: backTo(cur.id),
    });
    reset();
    setEditId(null);
    setSelected(cur.toPlace - len > 0 ? cur.id : null);
  };
  /**
   * Mark done finishes the block's task as Done in Today's block popup does: one still to come comes off the calendar with
   * the task's later blocks, and one under way ends now. On desktop its toast's Undo takes focus, as what was pressed has
   * gone; phone's toast above the dock has no focus to give, as with the step's other messages.
   */
  const markDone = async (x: PlacedBlock) => {
    const row = data.blocks.find((r) => r.id === x.id);
    if (!row) return;
    const sameDay = data.blocks.filter((r) => r.id !== row.id && localDate(r.start, zone) === x.date);
    await commands.done(row, nextBlock(sameDay, clock));
    setEditId(null);
    setSelected(null);
    reset();
  };
  /** A practice's session waits in Unscheduled for its day, so it says where it was. */
  const tookOffWords = (x: PlacedBlock) => `Removed ${x.title} from ${formatWeekday(x.date)} ${formatTimeOfDay(x.start)}.`;
  const tookOff = (x: PlacedBlock) => `${tookOffWords(x)} It's in Unscheduled.`;
  const remove = async (x: PlacedBlock) => {
    const done = await run((w) => removeBlock(w, x.id));
    if (!done) return;
    if (x.practice_id) notify(tookOff(x), { name: 'Remove from calendar', words: tookOffWords(x), subject: ofBlock(x), ...done });
    else notify(`Removed ${x.title}`, { name: 'Remove from calendar', subject: ofBlock(x), ...done });
    setEditId(null);
    const row = rows.find((r) => r.id === rowId(x));
    if (row) setSelected(choices.unscheduled.includes(row.id) ? null : row.id);
    reset();
  };
  /**
   * Saves a placed block's new time, and after a practice with a set time moves, asks whether that's for every week. The task being
   * placed stays current: only a tap or click selects a block.
   */
  const changeBlock = (x: PlacedBlock, slot: Slot) => {
    if (same(x, slot)) return;
    // A session moved to another day is for this week only; a day with another of its sessions refuses it.
    if (x.practice_id && slot.date !== x.date) {
      setAsk(null);
      if (s.blocks.some((o) => o.id !== x.id && o.practice_id === x.practice_id && o.date === slot.date)) {
        return notify(`${x.title} is already on ${DAY_NAMES[weekday(slot.date)]}.`);
      }
      const day = sessionDay(x.id, x.practice_id) ?? x.date;
      const text = `Moved ${DAY_NAMES[weekday(day)]}'s ${x.title} to ${formatWeekday(slot.date)} ${formatTimeOfDay(slot.start)}, this week only.`;
      return run((w) => moveBlock(w, x.id, slotInstants(slot, zone))).then((done) => done && notify(text, { name: 'Move', subject: ofBlock(x), ...done }));
    }
    // A failed save resolves to nothing, so the block goes back, and nothing asks about a change that didn't happen.
    return run((w) => moveBlock(w, x.id, slotInstants(slot, zone))).then((saved) => {
      if (!saved) return undefined;
      setAsk(x.practice_id ? { blockId: x.id, wasMin: ask?.blockId === x.id ? ask.wasMin : x.end - x.start } : null);
      setSplit(shortened(x, slot, { task: isTaskBlock(x.kind), underWay: !!x.now, week, title: x.title, open: split }));
      return saved;
    });
  };
  const moveTo = (o: { date: LocalDate; start: number }) => {
    const slot = { date: o.date, start: o.start, end: o.start + len };
    if (editB) changeBlock(editB, slot);
    else setDraft(slot);
    setLook({ key: curKey, date: o.date });
  };
  const keepPractice = async (choice: KeepChoice) => {
    const a = ask;
    const x = blockOf(a?.blockId ?? null);
    setAsk(null);
    if (!a || !x?.practice_id) return;
    // Its other sessions at the old set time follow, in the same Undo.
    const done = await run((w) => keepSetTime(w, a.blockId, choice.keep, clock));
    if (!done) return;
    const followed = followMessage(done.reverse as FollowChange);
    const words = choice.done && followed ? { words: choice.done } : {};
    notify([choice.done, followed].filter(Boolean).join(' '), { name: 'Use in future weeks', subject: { type: 'practice', id: x.practice_id }, ...words, ...done });
  };
  const togglePractice = (id: string, off: boolean) => {
    if (!off) askAbout([id]);
    void run((w) => skipPractice(w, week, id, off, clock));
  };
  /** A session at its set time, off the calendar from the group's list: it waits in Unscheduled. */
  const takeOff = async (x: PlacedBlock) => {
    const done = await run((w) => removeBlock(w, x.id));
    if (done) notify(tookOff(x), { name: 'Remove from calendar', words: tookOffWords(x), subject: ofBlock(x), ...done }, true);
  };
  // A set day's session, as Place the rest would put it, is for its own day, which Skip skips this week. With no time
  // open on any of its days, it's the first of them whose set time is taken.
  const skipDay = !cur?.practice || !usual ? null : !usual[0] ? (cur.why?.date ?? null) : setTime(cur.practice, usual[0].date) !== null ? usual[0].date : null;
  const skipThatDay = async () => {
    if (!cur || !skipDay) return;
    landOnCurrent();
    const done = await run((w) => skipSession(w, week, cur.id, skipDay, true));
    if (done) notify(`Skipped ${cur.title} on ${DAY_NAMES[weekday(skipDay)]} this week.`, { name: 'Skip', subject: ofRow(cur), ...done, after: backTo(cur.id) });
    reset();
  };
  /** Any other practice is skipped for the week, as Skip a practice this week does, its sessions still to come with it. */
  const skipThisWeek = async () => {
    if (!cur?.practice) return;
    landOnCurrent();
    const done = await run((w) => skipPractice(w, week, cur.id, true, clock));
    if (!done) return;
    const off = done.reverse.writes.filter((x) => x.type === 'time_block').length;
    moveOn();
    const removed = off ? `, and removed its ${off === 1 ? 'session' : `${off} sessions`} from the calendar` : '';
    notify(`Skipped ${cur.title} this week${removed}.`, { name: 'Skip', subject: ofRow(cur), ...done, after: backTo(cur.id) });
  };
  /**
   * Takes a task out of this week's plan: its pick, as Pick's Remove from this week does, and its blocks still to come,
   * which would otherwise stay on the week with no row. Blocks under way or gone by stay, and the task stays where it is.
   */
  const removeFromWeek = async (r: SchedRow) => {
    const current = !!removing?.current;
    setRemoving(null);
    if (current) landOnCurrent();
    const ahead = r.blocks.filter((x) => !x.past);
    const done = await run(async (w) => {
      const writes: RecordWrite[] = [];
      for (const x of ahead) writes.unshift(...(await removeBlock(w, x.id)).writes);
      return { writes: [...(await pickChange(w, week, r.id, null, clock)).writes, ...writes] };
    });
    if (!done) return;
    if (cur?.id === r.id) moveOn();
    setListOpen(false);
    const blocks = ahead.length === 1 ? 'its block' : `its ${ahead.length} blocks`;
    // What was pressed has gone with its row, so focus goes to Undo; from the task being placed, to the next one's name.
    notify(
      `Removed ${r.title} from this week${ahead.length ? `, and removed ${blocks} from the calendar` : ''}.`,
      { name: 'Remove from this week', subject: ofRow(r), ...done, ...(current ? { after: backTo(r.id) } : {}) },
      !current,
    );
  };
  /** Tasks at their suggested times, then the practices around them. */
  const placeTheRest = async () => {
    const { placed } = placeRest(
      rest.filter((r) => r.task).map((r) => ({ id: r.id, title: r.title, minutes: r.toPlace, ...r.work })),
      ctx,
    );
    let count = placed.length;
    const done = await run(async (w) => {
      const writes: RecordWrite[] = [];
      for (const p of placed) writes.unshift(...(await placeBlock(w, p.id, slotInstants(p, zone), clock)).writes);
      if (rest.some((r) => r.practice)) {
        const sessions = await placeWeekPractices(w, week, clock, choices.unscheduled);
        count += sessions.writes.filter((x) => x.type === 'time_block').length;
        writes.unshift(...sessions.writes);
      }
      return { writes };
    });
    if (!done) return;
    if (!count) return notify('No open time is left for the rest.');
    landOnCurrent();
    setSelected(null);
    setEditId(null);
    reset();
    // Named by a block it placed, so a refusal names that block's task or practice.
    const first = done.reverse.writes.find((x) => x.type === 'time_block');
    notify(`Placed ${count} ${count === 1 ? 'block' : 'blocks'}`, first ? { name: 'Place the rest', subject: { type: 'time_block', id: first.id }, ...done } : undefined);
  };

  // What the current task or block says about itself.
  const title = cur?.title ?? editB?.title ?? '';
  // Selecting places it; its name opens the task's popup, as a task's name does anywhere it shows, filling its line so
  // it's a whole tap target on phone.
  const taskId = cur ? cur.task?.id : editB && isTaskBlock(editB.kind) ? editB.task_id : null;
  const name = taskId ? <TaskName className="rowname" id={taskId} title={title} /> : title;
  const when = b ? `${dayName(b.date)}, ${slotRange(b)} (${formatMinutes(len)})` : '';
  const context = cur ? cur.context : editB?.kind === 'practice' ? 'Practice' : editB?.kind === 'one_off' ? 'One offs' : editB?.kind === 'inbox' ? 'Inbox' : 'Project';
  const amount =
    !cur || editB || !draftSlot
      ? ''
      : cur.estimateLeft != null && len > cur.estimateLeft
        ? `${formatMinutes(len - cur.estimateLeft)} over your estimate`
        : len < cur.toPlace
          ? `${formatMinutes(cur.toPlace - len)} more of this ${cur.practice ? 'practice' : 'task'} stays to place`
          : '';
  const notes = b ? slotNotes({ ...b, id: editB?.id ?? 'draft' }, work, { ...ctx, placed: ctx.placed.filter((p) => !bumped.some((x) => x.id === p.id)) }) : [];
  if (bumped.length) notes.push(`Overlaps ${listed(bumped.map((x) => `${x.title}, ${formatTimeOfDay(x.start)} to ${formatTimeOfDay(x.end)}`))}.`);
  const none = !b && !(cur && !draftSlot);
  // Show all is in the slot, right above, so nothing else is said.
  const untagged = !!filter && !s.rows.length && s.tagged.total > 0;
  const noneTitle = untagged ? nothingTagged("this week's picks", filter) : unscheduled ? 'Nothing left to place' : s.rows.length ? 'All tasks are placed' : 'Nothing is picked yet';
  const noneText = untagged ? '' : s.rows.length ? `${phone ? 'Tap' : 'Click'} any task or block to change it.` : "Go back to Pick to add tasks, or carry on with what's placed.";
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known ?? []}
      here={s.tagged.here}
      shown={s.rows.length}
      total={s.tagged.total}
      colourOf={(tag) => colourOf(tag, data.settings)}
      phone={phone}
      statusId={statusId}
      notice={notice}
    />
  );
  const askBlock = blockOf(ask?.blockId ?? null);
  const askPractice = askBlock && data.records.practices.find((p) => p.id === askBlock.practice_id);
  // Phone draws it in a sheet, so it's only here when there's something to ask.
  const keepAsk = askBlock && askPractice && ask && keepQuestion(askPractice, askBlock, weekday(askBlock.date), ask.wasMin) && (
    <KeepAsk sheet={phone} practice={askPractice} slot={askBlock} day={weekday(askBlock.date)} wasMin={ask.wasMin} onKeep={(c) => void keepPractice(c)} onNo={() => setAsk(null)} />
  );
  // A practice's other sessions this week, as Place the rest would put them.
  const also = cur?.practice && !editB && usual && usual.length > 1 ? usual.filter((x) => !same(x, usual[0]!)) : [];
  const alsoText = also.length ? `Also this week: ${new Intl.ListFormat('en-GB').format(also.map((x) => `${formatWeekday(x.date)} ${formatTimeOfDay(x.start)}`))}.` : '';
  const oneOffCls = (cur?.oneOff ?? editB?.kind === 'one_off') ? 'mhead' : '';
  const curKind = cur?.practice ? 'practice' : cur?.oneOff ? 'one_off' : 'project';

  const rowParts = (r: SchedRow) => {
    const on = r === cur;
    const last = r.blocks[r.blocks.length - 1];
    const left = r.toPlace > 0 && !waits(r, choices);
    const placed = last ? `${formatWeekday(last.date)} ${formatTimeOfDay(last.start)}${r.blocks.length > 1 ? `, and ${r.blocks.length - 1} more` : ''}` : '';
    const sub = left ? (placed ? `${placed}, rest unscheduled` : 'Unscheduled') : placed;
    // A day whose set time is taken says so, under the warning, even while it's the one being placed.
    if (r.why && !left) return { on, sub: `${dayName(r.why.date)} · ${whySaid(r.why.why, false)}`, mark: <Icon name="warning" size={16} /> };
    return { on, sub: on ? '' : sub, mark: on ? '▸' : r.toPlace <= 0 ? '✓' : left ? '–' : r.practice ? '↻' : String(tasks.indexOf(r) + 1) };
  };
  // Practices are up first, then tasks, each a list of its own, and one placed later starts another below if it isn't
  // like the row before it. Tasks are numbered in the order they come up.
  const tasks = rows.filter((r) => !r.practice);
  const groups: { key: string; name: 'Practices' | 'Tasks'; later: boolean; rows: SchedRow[] }[] = [];
  for (const r of rows) {
    const name = r.practice ? 'Practices' : 'Tasks';
    const last = groups[groups.length - 1];
    if (last?.name === name) last.rows.push(r);
    else groups.push({ key: `list${groups.length}`, name, later: groups.some((g) => g.name === name), rows: [r] });
  }
  // The second list of a kind says why to a screen reader, which hears two of the same name.
  const groupName = (g: (typeof groups)[number]) => (
    <>
      {g.name}
      {g.later && <span className="sr"> placed later</span>}
    </>
  );
  /** Drawn as Week draws its blocks: each kind's edge in its colour, a practice's double. */
  const kindCls = (r: SchedRow) => (r.oneOff ? ' is-maint' : r.practice ? ' is-practice' : '');
  const removeAction = (r: SchedRow) => (
    <button
      className="schedx"
      type="button"
      aria-haspopup="dialog"
      aria-expanded={removing?.id === r.id && !removing.current}
      aria-label={`Remove ${r.title} from this week`}
      onClick={() => setRemoving({ id: r.id })}
    >
      <Icon name="close" />
    </button>
  );
  const removingRow = s.rows.find((r) => r.id === removing?.id && r.task);
  // Cancel takes focus, so Enter alone keeps the task.
  const confirm = removingRow && (
    <Popover label={`Remove ${removingRow.title} from this week`} title={`Remove ${removingRow.title} from this week?`} onClose={() => setRemoving(null)}>
      <p>{`It stays in ${removingRow.oneOff ? 'One offs' : 'its project'}.`}</p>
      <div className="row">
        <Button className={phone ? 'grow' : 'sm'} type="button" autoFocus onClick={() => setRemoving(null)}>
          Cancel
        </Button>
        <Button variant="primary" className={phone ? 'grow' : 'sm'} type="button" onClick={() => void removeFromWeek(removingRow)}>
          Remove
        </Button>
      </div>
    </Popover>
  );

  /** The sessions at their set times: one ticked row a practice, and Show to list each session with Remove from calendar. */
  const setGroup = s.setTimes.length > 0 && (
    <div className="setgroup">
      <div className="between">
        <h3 id={`${groupId}set`} className={phone ? undefined : 'schedgh'}>
          {`At their set times · ${s.atSetTimes}`}
        </h3>
        <button
          className="link small"
          type="button"
          aria-expanded={setOpen}
          aria-label={`${setOpen ? 'Hide' : 'Show'} sessions at their set times`}
          onClick={() => setSetOpen(!setOpen)}
        >
          {setOpen ? 'Hide' : 'Show'}
        </button>
      </div>
      <ul className={phone ? 'schsheet' : 'schedlist'} aria-labelledby={`${groupId}set`}>
        {s.setTimes.map((g) => (
          <li key={g.id} className="schedrow setrow">
            <span className={phone ? 'small schmark setmark' : 'schedmark setmark'} aria-hidden="true">
              <Icon name="done" size={16} />
            </span>
            <span className="setbody">
              <span className="subline">{g.title}</span>
              <span className="subline small">{g.line}</span>
              <Fold open={setOpen}>
                <ul className="setsessions">
                  {g.sessions.map((x) => (
                    <li key={x.id} className="between small">
                      <span>{`${dayName(x.date)}, ${formatTimeOfDay(x.start)}`}</span>
                      {!x.past && (
                        <button
                          className="link small"
                          type="button"
                          aria-label={`Remove from calendar: ${g.title}, ${formatWeekday(x.date)} ${formatTimeOfDay(x.start)}`}
                          onClick={() => void takeOff(x)}
                        >
                          Remove from calendar
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Fold>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

  // Phone's are marked for the app's toast to keep clear of where the whole step scrolls (Toast.tsx).
  const choice = { variant: phone ? 'secondary' : 'quiet', className: phone ? 'grow' : 'sm', type: 'button', 'data-dock': phone || undefined } as const;
  const buttons = (cls: string) =>
    editB ? (
      <div className="row schacts">
        {/* Not Done: that marks a task done wherever else a block offers it, and this only stops changing the block. */}
        <Button variant="primary" className={cls} type="button" onClick={done}>
          Done editing
        </Button>
        {editB.task_id && isTaskBlock(editB.kind) && !editB.ended && (
          <Button className={cls} type="button" onClick={() => void markDone(editB)}>
            <Icon name="done" size={16} />
            Mark done
          </Button>
        )}
        <Button className={cls} type="button" onClick={() => void remove(editB)}>
          Remove from calendar
        </Button>
      </div>
    ) : (
      // Drawn again for each one asked about, so a press never lands on the next one's button and focus moves to its name.
      <div key={`${cur?.id} ${skipDay}`} className="row schchoices">
        {draftSlot && (
          <Button {...choice} variant="primary" data-tour="schedule-place" onClick={() => void place()}>
            Place here
          </Button>
        )}
        <Button {...choice} data-tour="schedule-other" onClick={() => cur && leave(cur)}>
          Leave unscheduled
        </Button>
        {cur?.practice ? (
          <Button {...choice} data-tour="schedule-remove" data-tour-kind="practice" onClick={() => void (skipDay ? skipThatDay() : skipThisWeek())}>
            {/* Phone's narrow buttons break every label in two. */}
            <span>
              Skip {phone && <br />}
              {skipDay ? DAY_NAMES[weekday(skipDay)] : 'this week'}
            </span>
          </Button>
        ) : (
          <Button {...choice} data-tour="schedule-remove" aria-haspopup="dialog" aria-expanded={!!removing?.current} onClick={() => cur && setRemoving({ id: cur.id, current: true })}>
            Remove from this week
          </Button>
        )}
        {rest.some((r) => r !== cur) && (
          <Button {...choice} onClick={() => cur && placeLater(cur)}>
            Place later
          </Button>
        )}
      </div>
    );
  const said = (
    <>
      {amount && <div className="small">{amount}</div>}
      {alsoText && <div className="small">{alsoText}</div>}
      {cur?.practice && !editB && usual?.[0]?.note && (
        <div className="small schnote schwarn">
          <Icon name="warning" size={16} />
          <span>{usual[0].note}</span>
        </div>
      )}
      {notes.map((n) => (
        <div key={n} className="small schnote">
          {n}
        </div>
      ))}
      {cur && !draftSlot && !editB && <div className="small schnote">There's no free time left this week.</div>}
    </>
  );

  if (!phone) {
    // A task's block opens its popup, which its name says Enter does.
    const taskTags = new Map(data.records.tasks.map((t) => [t.id, tagsOf(t.tags)]));
    const gridBlocks: GridBlock[] = s.blocks.map((x) => ({ ...x, tags: taskTags.get(x.task_id ?? '') ?? [], popup: !!x.task_id && isTaskBlock(x.kind), ...(x.id === editB?.id ? { draft: true } : { fixed: x.past }) }));
    if (cur && draftSlot) gridBlocks.push({ ...draftSlot, id: 'draft', title: cur.title, kind: curKind, draft: true });
    const ghosts: GridGhost[] = others.map((o) => ({ ...o, label: `${dayName(o.date)}, ${formatTimeOfDay(o.start)}`, onAccept: () => moveTo(o) }));
    return (
      <>
        {/* The slot takes the step's width, above the list and the week, so its pills have room. */}
        {slot}
        <div className="planlay">
          <div className="planleft">
            <div className="planstick stack">
              {keepAsk}
              {both.asking}
              {split && <SplitAsk ask={split} onDone={() => setSplit(null)} />}
              {none && (
                <div className="stack8">
                  <h2 ref={noneRef} tabIndex={-1}>
                    {noneTitle}
                  </h2>
                  {noneText && <p className="small quiet">{noneText}</p>}
                  <div>
                    <Button variant="primary" type="button" onClick={props.onContinue}>
                      Continue to review
                    </Button>
                  </div>
                </div>
              )}
              <div className="stack8">
                <div className="small quiet">{progress}</div>
                {/* A copy of the current row, pinned at the top so its controls are in reach however long the list. Only Place
                    later, up here, moves a row below, so nothing moves under the pointer and a row clicked keeps focus. */}
                {cur && (
                  <section key={cur.id} ref={nowBox} className={`schednow card${kindCls(cur)}`} aria-labelledby={`${groupId}now`}>
                    <h3 id={`${groupId}now`} className="schedgh">
                      Now
                    </h3>
                    <div className="scheddetail stack8">
                      <h4 ref={nowRef} className="schedtitle" tabIndex={-1}>
                        {name}
                      </h4>
                      <div className="small quiet">{context}</div>
                      {b && (
                        <div className="strong" data-tour="schedule-time">
                          {when}
                        </div>
                      )}
                      {said}
                      {buttons('sm')}
                      {removing?.current && confirm}
                      <p className="small quiet holdhint">Hold the block, then drag it anywhere, or click a suggested time. Hold its bottom edge and drag to change the time.</p>
                    </div>
                  </section>
                )}
                {(groups.length > 0 || setGroup) && (
                  <div ref={listBox} className="schedcard card">
                    {groups.map((g) => {
                      const List = g.name === 'Tasks' ? 'ol' : 'ul';
                      return (
                        <div key={g.key}>
                          <h3 id={`${groupId}${g.key}`} className="schedgh">
                            {groupName(g)}
                          </h3>
                          <List className="schedlist" aria-labelledby={`${groupId}${g.key}`}>
                            {g.rows.map((r) => {
                              const { on, sub, mark } = rowParts(r);
                              return (
                                <li key={r.id} className={`schedrow editrow${on ? ' cur' : ''}${kindCls(r)}`}>
                                  <button className="schedbtn" type="button" aria-current={on ? 'step' : undefined} aria-haspopup={r.task ? 'dialog' : undefined} onClick={() => pick(r)}>
                                    <span className="schedmark" aria-hidden="true">
                                      {mark}
                                    </span>
                                    <span>
                                      <span className={`subline${on ? ' strong' : ''}`}>{r.title}</span>
                                      {sub && <span className="subline small">{sub}</span>}
                                    </span>
                                  </button>
                                  {r.task && removeAction(r)}
                                  {removing?.id === r.id && !removing.current && confirm}
                                </li>
                              );
                            })}
                          </List>
                        </div>
                      );
                    })}
                    {setGroup}
                  </div>
                )}
                {rest.length > 0 && (
                  <div>
                    <Button size="compact" type="button" onClick={() => void placeTheRest()}>
                      Place the rest at suggested times
                    </Button>
                  </div>
                )}
              </div>
              {s.practices.length > 0 && (
                <div className="stack8">
                  <button className="link small schlinkbtn" type="button" aria-expanded={practicesOpen} onClick={() => setPracticesOpen(!practicesOpen)}>
                    Skip a practice this week
                  </button>
                  <Fold open={practicesOpen} className="card stack8">
                      {s.practices.map((p) => (
                        <div key={p.id} className="small">
                          <div className="between">
                            <span>{p.title}</span>
                            <span className="quiet">{p.meta}</span>
                          </div>
                          <button className="link small" type="button" aria-label={`${p.skipped ? 'Include this week' : 'Skip this week'}, ${p.title}`} onClick={() => togglePractice(p.id, !p.skipped)}>
                            {p.skipped ? 'Include this week' : 'Skip this week'}
                          </button>
                        </div>
                      ))}
                  </Fold>
                </div>
              )}
            </div>
          </div>
          <div className="planright card">
            <HoldWeekGrid
              ctx={ctx}
              blocks={gridBlocks}
              tags={{ filter, colourOf: (tag) => colourOf(tag, data.settings) }}
              // The context's earliest time is now, read on each of the screen's ticks.
              now={ctx.earliest}
              ghosts={ghosts}
              editing
              lockPast
              // Hold to create, and New task here, even while the step's task waits: one nearly always does.
              newTaskMenu
              onDraft={onNewDraft}
              onChange={(id, slot) => {
                const x = blockOf(id);
                if (id === 'draft') setDraft(slot);
                else if (x) return changeBlock(x, slot);
              }}
              onRemove={(id) => {
                const x = blockOf(id);
                if (x) void remove(x);
              }}
              onOpen={(id) => {
                const x = blockOf(id);
                if (id === 'draft') void place();
                else if (x) selectBlock(x);
              }}
            />
          </div>
        </div>
      </>
    );
  }

  // Phone
  const kind = work.kind;
  const floorOf = (date: LocalDate) =>
    date > ctx.earliest.date ? DAY_FROM : date < ctx.earliest.date ? DAY_TO : Math.max(DAY_FROM, Math.ceil(ctx.earliest.minutes / GRID) * GRID);
  const away = !!b && b.date !== day;
  const here = found.find((o) => o.date === day);
  const lenMax = b ? Math.max(len, Math.min(480, DAY_TO - b.start)) : 0;
  const setLength = (minutes: number) => {
    if (!b) return;
    const slot = { ...b, end: b.start + minutes };
    if (!editB) return setDraft(slot);
    lenFrom.current ??= editB;
    void run((w) => moveBlock(w, editB.id, slotInstants(slot, zone)));
  };
  /** New task: the day shown's first free hour, else the next day's with one, else Capture with no time. */
  const newTask = () => {
    for (let d = day; d <= addDays(week, 6); d = addDays(d, 1)) {
      const start = closestFit(d, 0, DRAFT_MIN, 'project', ctx);
      if (start === null) continue;
      if (d !== day) setLook({ key: curKey, date: d });
      return setNewAt({ date: d, minute: start });
    }
    nav.openOverlay('capture');
  };
  newTaskRef.current = newTask;
  // A practice asks once the slider is let go.
  const lengthDone = () => {
    const was = lenFrom.current;
    lenFrom.current = null;
    if (was?.practice_id) setAsk({ blockId: was.id, wasMin: was.end - was.start });
  };

  return (
    <>
      <div className="scroll">
        <div className="stack8">
          {slot}
          <div className="weektop">
            <div className="card stack8">
              {/* Each key keeps its words together when the legend wraps. */}
              <div className="small wkkeys" aria-hidden="true">
                {[
                  ['free', 'free'],
                  ['planned', 'planned'],
                  ['busy', 'busy'],
                  ['closed', 'unavailable'],
                  ['draft', 'this task'],
                  ['sug', 'suggested'],
                ].map(([look, words]) => (
                  <span key={look} className="keyitem">
                    <span className={`skey ${look}`} />
                    {words}
                  </span>
                ))}
              </div>
              <DayStrip
                week={week}
                label="Compare days"
                selected={day}
                ctx={ctx}
                placed={ctxOut.placed}
                draft={b}
                hint={(date) => {
                  const o = found.find((x) => x.date === date);
                  return { suggested: o, noFit: !!cur && !o && b?.date !== date && !!b && closestFit(date, b.start, len, kind, ctxOut) === null };
                }}
                suggestions
                onPick={(date) => setLook({ key: curKey, date })}
              />
            </div>
          </div>
          <PackedDay date={day} ctx={ctx} />
          <h3 className="schday">{dayName(day)}</h3>
          <p className="small quiet holdhint">Hold the block, then drag it anywhere, or tap a suggested time. Hold its bottom edge and drag to change the time.</p>
          <BringIntoView watch={`${curKey}|${day}`} opened={!!props.opened}>
            <DragDay
              date={day}
              ctx={ctx}
              info={[]}
              floor={floorOf(day)}
              blocks={s.blocks.filter((x) => x.date === day)}
              moving={cur && draftSlot && draftSlot.date === day ? { title: cur.title, kind: curKind, slot: draftSlot } : null}
              suggested={props.opened}
              editing
              ghosts={others
                .filter((o) => o.date === day)
                .map((o) => ({ ...o, end: o.start + len, label: `${dayName(o.date)}, ${formatTimeOfDay(o.start)}`, onAccept: () => moveTo(o) }))}
              selected={editB?.id ?? null}
              // Even while the step's task waits: one nearly always does.
              holdToCreate
              newAt={newAt}
              onDraft={onNewDraft}
              onMoving={setDraft}
              onDone={() => void place()}
              onChange={changeBlock}
              onOpen={(id) => {
                const x = blockOf(id);
                if (x) selectBlock(x);
              }}
            />
          </BringIntoView>
        </div>
      </div>
      <div className="pksum">
        {/* Mounted throughout, so a screen reader announces what appears inside it. */}
        <div role="status">
          {flash && (
            <div ref={flashRef} className="pktoast">
              <ToastWords key={flash.key}>{flash.text}</ToastWords>
              {flash.undo && (
                <button
                  type="button"
                  onClick={() => {
                    void flash.undo?.();
                    setFlash(null);
                  }}
                >
                  Undo
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flowdock stack8" data-dock={phone || undefined}>
          {b && <Placing tell={props.onPlacing} />}
          <button className="flowsum schsum" type="button" aria-label={`All picked tasks, ${progress}`} onClick={() => setListOpen(true)}>
            <span className="small quiet schlines">{lines(progress)}</span>
            <span className="small strong schlink">All tasks <Icon name="chevron-right" size={16} /></span>
          </button>
          {none ? (
            <div ref={dockRef} role="group" aria-label={noneTitle} tabIndex={-1} onFocus={dockFocus}>
              <div className="strong">{noneTitle}</div>
              {noneText && <p className="small quiet">{noneText}</p>}
            </div>
          ) : (
            <>
              <div ref={dockRef} className={oneOffCls} role="group" aria-label={title} tabIndex={-1} data-tour="schedule-time" onFocus={dockFocus}>
                <div className="strong">{name}</div>
                <div className="small quiet">{context}</div>
                {b && (
                  <div className="small strong" role="status">
                    {when}
                  </div>
                )}
                {said}
              </div>
              {b && (
                <div className="row schlen">
                  <label className="small quiet" htmlFor={lenId}>
                    Length
                  </label>
                  <input
                    id={lenId}
                    type="range"
                    min={GRID}
                    max={lenMax}
                    step={SLIDER_STEP}
                    value={len}
                    aria-valuetext={formatMinutes(len)}
                    onChange={(e) => setLength(Number(e.target.value))}
                    onPointerUp={lengthDone}
                    onKeyUp={lengthDone}
                  />
                  <span className="small strong">{formatMinutes(len)}</span>
                </div>
              )}
              {away && b ? (
                <div className="row">
                  <Button variant="primary" className="grow" type="button" onClick={() => moveTo({ date: day, start: here?.start ?? closestFit(day, b.start, len, kind, ctxOut) ?? b.start })}>
                    Move to {dayName(day)}
                  </Button>
                  <Button className="grow" type="button" onClick={() => setLook({ key: curKey, date: b.date })}>
                    Back to {dayName(b.date)}
                  </Button>
                </div>
              ) : (
                buttons('grow')
              )}
            </>
          )}
        </div>
      </div>
      {listOpen && (
        <Sheet label="All picked tasks" title="All tasks" under={<div className="small quiet schlines">{lines(progress)}</div>} tall onClose={() => setListOpen(false)}>
          {s.rows.length === 0 && <p className="small quiet">Nothing is picked yet.</p>}
          {groups.map((g) => {
            const List = g.name === 'Tasks' ? 'ol' : 'ul';
            return (
              <div key={g.key}>
                <h3 id={`${groupId}${g.key}`}>{groupName(g)}</h3>
                <List className="schsheet" aria-labelledby={`${groupId}${g.key}`}>
                  {g.rows.map((r) => {
                    const { on, sub, mark } = rowParts(r);
                    return (
                      <li key={r.id} className={r.practice ? 'is-practice' : undefined}>
                        <button className="projbtn morerow" type="button" aria-current={on ? 'step' : undefined} aria-haspopup={r.task ? 'dialog' : undefined} onClick={() => pick(r)}>
                          <span className="small schmark" aria-hidden="true">
                            {mark}
                          </span>
                          <span className={`schname${r.oneOff ? ' mhead' : ''}`}>
                            <span className={`block${on ? ' strong' : ''}`}>{r.title}</span>
                            {sub && <span className="small quiet block">{sub}</span>}
                          </span>
                        </button>
                        {r.task && removeAction(r)}
                      </li>
                    );
                  })}
                </List>
              </div>
            );
          })}
          {setGroup}
          {rest.length > 0 && (
            <Button type="button" onClick={() => void placeTheRest().then(() => setListOpen(false))}>
              Place the rest at suggested times
            </Button>
          )}
          {s.practices.length > 0 && (
            <div className="stack8">
              <h3>Skip a practice this week</h3>
              {s.practices.map((p) => (
                <div key={p.id} className="rowline">
                  <div className="between">
                    <span>{p.title}</span>
                    <span className="small quiet">{p.meta}</span>
                  </div>
                  <div>
                    <Button type="button" aria-label={`${p.skipped ? 'Include this week' : 'Skip this week'}, ${p.title}`} onClick={() => togglePractice(p.id, !p.skipped)}>
                      {p.skipped ? 'Include this week' : 'Skip this week'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Sheet>
      )}
      {/* Beside All tasks rather than in it, so the two sheets don't share focus or Esc. */}
      {confirm}
      {both.asking}
      {keepAsk}
      {phone && split && <SplitAsk ask={split} sheet onDone={() => setSplit(null)} />}
    </>
  );
}

/**
 * A new task or day brings its block, or else a suggested time, into view once, at the top of the step: the week over the
 * day scrolls away. Opened by Open the day, Add suggested's time comes first, on the task and day it opened on.
 * Scrolling after that stays with the person.
 */
function BringIntoView(props: { watch: string; opened: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(props.watch);
  useEffect(() => {
    const opened = props.opened && props.watch === first.current ? ref.current?.querySelector('.sugblock') : null;
    const target = opened ?? ref.current?.querySelector('.dragblock:not(.calm), .ghost');
    const scroller = ref.current?.closest('.scroll');
    if (!target || !scroller) return;
    // Half an hour label, which sits across its line, keeps the opened time's hour clear of the top.
    scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (opened ? 8 : 24);
  }, [props.watch]);
  return (
    <div ref={ref} className="card">
      {props.children}
    </div>
  );
}
