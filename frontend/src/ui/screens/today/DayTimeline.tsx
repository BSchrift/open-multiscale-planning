// The day's timeline: a calendar column that zooms (buttons, or pinching on phone), or a list. Blocks are coloured
// by kind; calendar events are grey stripes. A block that clashes with an event is drawn beside it and says so, and
// blocks at the same time sit side by side.
// The phone's list (list.ts) is the day by time, with free time between as rows that add a task there and a Now row on
// today; the selected block is its card in its row, as on the calendar, and only a tap grows it.
// On the calendar, blocks still to start drag and resize as on Week, at once with a mouse and once held with a finger,
// so a click stays a click and a swipe still scrolls, and the one under way changes its end. A click or tap on a block, on the calendar or the list, opens
// its popup with the block's own section at its top: its task's, or its practice's or planning's (BlockPopup). A press
// held on empty time drafts an hour there and opens Capture on it.
// A task's block or a practice's session also has a quick menu of what can be done to it now, the popup's own actions:
// a right-click, or Shift-F10 or the menu key on desktop, and on phone a hold let go without moving. The Mac app has
// macOS draw it.

import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { HTMLAttributes, KeyboardEvent, ReactNode, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, TouchEvent } from 'react';
import { currentBlock, isPaused, nextBlock } from '../../../core/blocks';
import { inputNow, perf } from '../../../core/perf';
import { formatTime, formatTimeOfDay, instantMs, localDate, localMinutes, today, weekStart } from '../../../core/dates';
import type { BlockRow } from '../../../core/queries';
import { dayOffer, dragResult, DRAWN_DAY, freeSlot, GRID, slotContext, slotNotes } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import type { CalendarEvent } from '../../../core/types';
import { useNav } from '../../app/nav';
import { requestPrompt } from '../../app/reminders';
import { requestShowBlock, useShowBlockRequest } from '../../app/showBlock';
import { useApp, useStickyState } from '../../app/store';
import { popFor } from '../../components/blocks/BlockName';
import type { PopFor } from '../../components/blocks/BlockName';
import { BlockSection } from '../../components/blocks/BlockSection';
import { WORDS } from '../../components/blocks/MissedSheet';
import { stageOf, useBlockCommands } from '../../components/blocks/useBlockCommands';
import { dayName, describeBlock, formatRange, isTaskBlock, KIND_WORD, OUTCOME_WORD } from '../../components/blocks/describe';
import { KeptFree } from '../week/shift';
import type { BlockKind } from '../../components/blocks/describe';
import { OutcomeTag } from '../../components/blocks/Outcome';
import { blockClass, blockLead, BlockMarks, blockState, LOOK } from '../../components/ds/Block';
import { BlockTags, blockTagLook } from '../../components/blocks/BlockTags';
import type { BlockTagLook, CalendarTags } from '../../components/blocks/BlockTags';
import { tagsOf } from '../../../core/tags';
import { shortened, SplitAsk } from '../../components/editors/SplitAsk';
import type { Shortened } from '../../components/editors/SplitAsk';
import { Menu, nativeMenu } from '../../components/Menu';
import type { MenuChoice, MenuEntry } from '../../components/Menu';
import { useToast } from '../../components/Toast';
import { NowLine, PastTime } from '../../components/NowLine';
import { columnStyle, holdToDrag, moreInset, MORE_PX, overlapGroups, overlapNote, overlapsText, shownColumns, useWidth } from '../../components/weekgrid';
import { edgeScroll, swallowClick, timeDrop } from '../../components/weekgrid/drop';
import { MoreButton } from '../../components/weekgrid/MoreButton';
import { DraftBlock, HoldRing, overlapWords, SECOND_LINE, useHoldToCreate } from '../../components/weekgrid/holdCreate';
import { drawnHeight, reach } from '../../components/crowd/press';
import { useLift } from '../../components/crowd/useLift';
import type { ByCard } from '../../components/crowd/useLift';
import { DraftCapture } from '../capture/DraftCapture';
import { BlockPopup } from '../practice';
import { DeleteTask } from '../task';
import type { DayData } from './data';
import type { Offered } from './PlanToday';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { ZoomButtons } from '../../components/CalendarZoom';
import { rangesOn } from '../../../core/dayList';
import { RangeRail } from '../../components/day/RangeRail';
import { useDayTick } from '../../components/day/useDayTick';
import { hourHeight, hourLabelStep, ZOOM as LEVELS } from '../../components/zoom';
import { Segmented } from '../../components/ds/Controls';
import { CardBody, InLane, minutesWords, Raised, Settling } from './Raised';
import { listRows } from './list';
import { raiseOf, toAnswer } from './selection';
import { EarlierToAnswer } from './EarlierToAnswer';

/** Phone's zoom: big enough for a block's name and time on two lines, as the day opens at the right hour. */
export const PHONE_ZOOM = 72;
/** An hour's height at the first zoom. */
const HOUR_PX = 30;
/** An hour's height at each of the zoom buttons' steps: 30, 48, 72 and 96px. */
export const ZOOM = LEVELS.map((z) => hourHeight(HOUR_PX, z));
/** Desktop's hour until a zoom is chosen: each hour labelled, and half an hour tall enough for a block's name. */
const OPEN_ZOOM = ZOOM[1]!;
/**
 * What the phone's Today hands its day: the header's view and zoom, the block raised out of its lane and how a tap
 * changes it, where today opens, and Start something.
 */
export interface PhoneDay {
  view: 'calendar' | 'list';
  /** Text at an accessibility size, where the list puts each row's time above it. */
  big?: boolean;
  ph: number;
  setPh(ph: number): void;
  /** The block raised as a card; select(null) hands the selection back to the one Today picks. */
  selected: string | null;
  /**
   * Whether the selected block was tapped. Until it is, the block Today selected (in progress, just ended or next) is
   * drawn within its own times and lane, raised and a little wider, so the hours beside it show; only a tap grows it
   * into the card with its actions.
   */
  tapped: boolean;
  select(id: string | null): void;
  /** The minute today opens at, scrolled to the top of the day under the strip, the morning above it; null on another day. */
  open: number | null;
  /** Start something in the free time you're in, which runs until `until`, or to the end of the day. */
  startSomething(until: string | null): void;
  /** Choose another time for a block: on the phone's Today, it waits on the day, ready to drag or carry to another day. */
  choose?(id: string): void;
  /** A hold's draft is waiting on the day for Capture, so swiping to another day would take it away. */
  onDrafting?(on: boolean): void;
  /** A block's Length slider and what its time means, for its popup's section, as Week's popup had them. */
  length?(id: string): ReactNode;
  /** Pinching the day (usePinchZoom), in place of the steps between the zoom buttons' sizes. */
  pinch?: Pick<HTMLAttributes<HTMLDivElement>, 'onTouchStart' | 'onTouchMove' | 'onTouchEnd' | 'onTouchCancel'>;
}

/** Where a block's menu opens: on phone, this far below the block held; from the keys, this far in from its left. */
const MENU_GAP = 8;
const MENU_INSET = 24;
const DAY_FROM = 7 * 60;
const DAY_TO = 22 * 60;
/** How far the raised card stands out past its block's time, above and below. */
const RAISE_PX = 6;
/** A block in its lane shorter than this has no room for a button on its line, so the button is a chip. */
const MINI_PX = 32;
/** A time range's row at the top of its rail: a check circle's height. */
const RAIL_ROW_PX = 28;

const same = (a: Slot, b: Slot) => a.start === b.start && a.end === b.end;
const range = (s: Slot) => `${formatTimeOfDay(s.start)} to ${formatTimeOfDay(s.end)}`;

interface Item {
  id: string;
  start: string;
  from: number;
  to: number;
  title: string;
  time: string;
  block?: BlockRow;
  kind?: BlockKind;
  word?: string;
  path?: string;
  note?: string;
  clash?: boolean;
  cur?: boolean;
  /** Its task's tags, how the tag filter draws it, and what its name says of them. */
  tags?: BlockTagLook;
}

const touchGap = (e: TouchEvent) => Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);

/**
 * tags: the tag filter, which veils the blocks without its tags, and each tag's colour, for the blocks' pills.
 * offered: the times Plan today offers beside it, drawn dashed (PlanToday.tsx).
 */
export function DayTimeline(props: { data: DayData; events: readonly CalendarEvent[]; phoneDay?: PhoneDay; tags?: CalendarTags; offered?: readonly Offered[] }) {
  const { data, events } = props;
  const cal = props.tags;
  const filtering = !!cal?.filter?.tags.length;
  const { clock, layout, platform, text } = useApp();
  const zone = clock.zone();
  const phone = layout === 'phone';
  const pd = phone ? props.phoneDay : undefined;
  const [stickyView, setView] = useStickyState<'calendar' | 'list'>('today.view', 'calendar');
  // Its own key: the phone's pinch keeps 'today.zoom', as a multiple.
  const [localPh, setLocalPh] = useStickyState('today.desktopZoom', OPEN_ZOOM);
  const view = pd?.view ?? stickyView;
  // The zoom chosen, and an hour as it's drawn: a computer's larger text has taller hours, so a block holds the same words.
  const zoom = pd?.ph ?? localPh;
  const ph = Math.round(zoom * text);
  const setPh = pd?.setPh ?? setLocalPh;
  /** The card that was raised, settling back into its lane, and each card's last height for it. */
  const [settling, setSettling] = useState<string | null>(null);
  const heights = useRef(new Map<string, number>());
  const raisedId = useRef<string | null>(null);
  const pinch = useRef<{ gap: number; ph: number } | null>(null);
  const toast = useToast();
  const ticks = useDayTick();
  // Its ask, when a drag or Move to lands a block on another: keep both, replace it, or leave it.
  const actions = useBlockCommands();
  const nav = useNav();
  /** A block opened in its popup. */
  const [pop, setPop] = useState<PopFor | null>(null);
  /** A block's quick menu, open at a point, and what had focus when it opened, to give it back. */
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number }; from: HTMLElement } | null>(null);
  /** Delete task from a block's menu, asking first. */
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  // A task's block made shorter asks what about the rest, under the timeline, until answered.
  const [split, setSplit] = useState<Shortened | null>(null);
  const helpId = useId();
  // Where a block being dragged, or just dropped, is drawn, and the suggested time it snaps to.
  // held: still under the pointer, drawn lifted; one let go is put down where it landed while it saves.
  const [drag, setDrag] = useState<{ id: string; slot: Slot; ghost: Slot | null; held?: boolean } | null>(null);
  // Each run of arrow steps is one control to the undo history, so a run after focus left is a change of its own.
  const steps = useRef<{ id: string; at: Slot; run: number } | null>(null);
  const runs = useRef(0);
  // Arrow steps save one after another, each from where the last one put the block, since the day can redraw from a
  // step's save while the next is still saving and show the block a step behind.
  const stepping = useRef(Promise.resolve());
  // A dropped block stays where it landed until the saved position comes back. One grabbed again before that save
  // lands stays lifted, as on Week: its own drop, cancel or tap puts it down.
  const positions = data.blocks.map((b) => `${b.id} ${b.start} ${b.end}`).join();
  useEffect(() => setDrag((d) => (d?.held ? d : null)), [positions]);
  // A widget's link to a block: once it's drawn, it comes into view with focus on it.
  const show = useShowBlockRequest();
  useEffect(() => {
    if (!show) return;
    const el = document.querySelector<HTMLElement>(`[data-block="${show}"]`);
    if (!el) return;
    el.scrollIntoView?.({ block: 'center' });
    el.focus({ preventScroll: true });
    requestShowBlock(null);
  }, [show, positions]);
  // A hold on empty time drafts an hour there, and a mouse dragged on it draws one, never while a block is open, moving
  // or just dropped. Its day and minutes come from the drawn day, which grows to fit the draft.
  const holdNew = useHoldToCreate({
    at: (_x, py) => ({ date: data.date, minute: from + (py / ph) * 60 }),
    move: (s, _dx, dy, _el, mode = 'move') => dragResult(s, mode, 0, (dy * 60) / ph, [], { from: floor, to: DRAWN_DAY.to }),
    earliest: { date: today(clock), minutes: localMinutes(clock.now(), zone) },
    off: !!drag || !!pop,
    draws: true,
    edges: !!pd,
  });
  const held = holdNew.draft?.slot;
  const drafting = !!holdNew.draft;
  const onDrafting = pd?.onDrafting;
  useEffect(() => onDrafting?.(drafting), [drafting, onDrafting]);

  // Minutes after today's midnight, kept within the day, so an event over midnight still draws.
  const minutesOf = (at: string, edge: number) => (localDate(at, zone) === data.date ? localMinutes(at, zone) : edge);
  const cur = currentBlock(data.blocks, clock);
  const nextUp = nextBlock(data.blocks, clock);
  /** On phone with nothing under way, the next block says so on itself, as the now line says the time free till then. */
  // Another day of the week, on the phone's Today, has no now: nothing under way, next or free till then.
  const isToday = data.date === today(clock);
  const nextTagged = !!pd && isToday && !cur && !!nextUp && localDate(nextUp.start, zone) === data.date ? nextUp.id : null;
  // What the tour says to tap to start: this one or the next, and none once one's going.
  const toStart = cur ? (cur.started_at ? null : cur.id) : nextTagged;
  const records = {
    tasks: new Map(data.tasks.map((t) => [t.id, t])),
    projects: new Map(data.projects.map((p) => [p.id, p])),
    objectives: new Map(data.objectives.map((o) => [o.id, o])),
    practices: new Map(data.practices.map((p) => [p.id, p])),
  };
  // Answered, stopped or over, as Week has it: drawn muted, with how it went.
  const ended = (b: BlockRow) => !!b.result || !!b.ended_at || instantMs(b.end) <= clock.now();
  const clashOf = (b: BlockRow) =>
    !b.result && instantMs(b.end) > clock.now() ? events.find((e) => instantMs(e.start) < instantMs(b.end) && instantMs(b.start) < instantMs(e.end)) : undefined;

  // On the phone, a block still to answer asks only on itself, so it says so to a screen reader there too.
  const answering = pd ? toAnswer(data.blocks, data.away, clock).map((b) => b.id) : [];
  const blockItems = data.blocks.map((b): Item => {
    const task = records.tasks.get(b.task_id ?? '');
    const practice = records.practices.get(b.practice_id ?? '');
    const project = records.projects.get(task?.project_id ?? '');
    const objective = records.objectives.get(practice?.objective_id ?? project?.objective_id ?? '');
    const info = describeBlock(b, { task, practice, project, objective });
    const clash = clashOf(b);
    const isCur = b.id === cur?.id;
    const at = drag?.id === b.id ? drag.slot : null;
    return {
      id: b.id,
      start: b.start,
      from: at ? at.start : minutesOf(b.start, 0),
      to: at ? at.end : minutesOf(b.end, 1440),
      title: b.title ?? 'Time block',
      time: at ? range(at) : formatRange(b.start, b.end, zone),
      block: b,
      kind: info.kind,
      word: info.word,
      path: info.path,
      clash: !!clash,
      cur: isCur,
      tags: blockTagLook(tagsOf(task?.tags), cal, isCur),
      note: b.result ? OUTCOME_WORD[b.result] : clash ? `Conflicts with ${clash.title}` : isCur ? 'Now' : answering.includes(b.id) ? 'Ended, to answer' : '',
    };
  });
  // Blocks at the same time sit side by side, laid out where they're saved, so one being dragged keeps its column.
  const lanes = overlapGroups(blockItems.map((i) => ({ id: i.id, title: i.title, kind: i.kind!, start: minutesOf(i.block!.start, 0), end: minutesOf(i.block!.end, 1440) })));
  const laneOf = new Map(lanes.flatMap((group) => group.items.map((c) => [c.item.id, { col: c.col, with: c.with, group }] as const)));
  // By start, an event before a block, and blocks at the same time by column: the order they're read in.
  const items: Item[] = [
    ...events.map((e): Item => ({ id: `event:${e.id}`, start: e.start, from: minutesOf(e.start, 0), to: minutesOf(e.end, 1440), title: e.title, time: formatRange(e.start, e.end, zone) })),
    ...blockItems,
  ].sort((a, b) => a.from - b.from || (a.block ? 1 : 0) - (b.block ? 1 : 0) || (laneOf.get(a.id)?.col ?? 0) - (laneOf.get(b.id)?.col ?? 0));

  const drawn = held ? [...items, { from: held.start, to: held.end }] : items;
  const from = Math.min(DAY_FROM, ...drawn.map((i) => Math.floor(i.from / 60) * 60));
  // On phone, today opens scrolled to an hour before its selected block, else now (Phone.tsx), the morning above, where a
  // scroll up reaches. Where it opens is marked on the day, never before its start.
  const opensAt = pd && pd.open !== null && data.date === today(clock) ? Math.max(pd.open, from) : null;
  const to = Math.max(DAY_TO, ...drawn.map((i) => Math.ceil(i.to / 60) * 60));
  const y = (m: number) => ((m - from) * ph) / 60;
  const nowMin = localMinutes(clock.now(), zone);
  const hours: number[] = [];
  for (let h = from / 60; h < to / 60; h += hourLabelStep(zoom)) hours.push(h);
  const others = (i: Item) => laneOf.get(i.id)?.with ?? [];
  // A block's name holds the words on it in the order they're shown (WCAG 2.5.3 Label in Name): Now, Partly or Not done,
  // its title, then its time, which an Inbox item's block shows after the word Inbox.
  const alt = (i: Item) => {
    const lead = i.block ? blockLead(blockState({ result: i.block.result, ended: ended(i.block), now: i.cur }), i.block.result) : '';
    const shown = i.kind === 'inbox' ? `${i.title}, Inbox, ${i.time}` : `${i.title}, ${i.time}, ${KIND_WORD[i.kind!]}`;
    return `${lead ? `${lead}, ` : ''}${shown}${i.tags?.said ?? ''}.${i.note && i.note !== lead ? ` ${i.note}.` : ''}${overlapNote(others(i))}`;
  };
  /** A block's classes for its tags: veiled outside the filter, and tagged when it has pills to show. */
  const tagCls = (i: Item) => `${i.tags?.veiled ? ' veiled' : ''}${i.tags?.shown.length ? ' tagged' : ''}`;
  const pills = (i: Item) => cal && i.tags && <BlockTags tags={i.tags.shown} colourOf={cal.colourOf} />;
  const overlaps = (i: Item) => items.some((o) => o !== i && !o.block !== !i.block && o.from < i.to && i.from < o.to);
  // The day's time ranges, as rails across their hours with a row at the top; blocks across one keep clear of its rail,
  // and a row whose time a block shares keeps to the rail's side.
  const rails = rangesOn(data.tasks, data.date, clock).map((r) => {
    const start = Math.max(from, r.between.from ?? from);
    const end = Math.min(to, r.between.to ?? to);
    const rowEnd = Math.min(end, start + (RAIL_ROW_PX * text * 60) / ph);
    const beside = items.some((o) => o.block && o.from < rowEnd && start < o.to);
    return { range: r, start, end, beside };
  });
  const railed = (i: Item) => rails.some((r) => i.from < r.end && r.start < i.to);
  // Each group of blocks at the same time shares the room left of any event one of them overlaps, in as many columns
  // as stay readable there, then +N more.
  const [measure, width] = useWidth<HTMLDivElement>();
  const shapes = new Map(
    lanes
      .filter((group) => group.cols > 1)
      .map((group) => {
        const clash = group.items.some((c) => overlaps(blockItems.find((i) => i.id === c.item.id)!));
        const room = width && (clash ? width * 0.6 : width - 4) - 4;
        return [group, { right: clash ? '40%' : '4px', shown: shownColumns(group.cols, room && room / text, MORE_PX) }] as const;
      }),
  );
  // A block opens its popup, as its task or practice does anywhere else, with the block's section at its top.
  const openItem = (i: Item) => {
    if (!i.block) return;
    const opens = popFor(i.block);
    if ('task' in opens) perf.start('popup.open', inputNow());
    setPop(opens);
  };
  // On phone the first tap selects a block, raising it as a card, and a second opens its popup.
  const tap = (i: Item) => (pd && (pd.selected !== i.id || inLane(i)) ? pd.select(i.id) : openItem(i));
  /** Where the block just tapped was drawn as a card of its own (useLift), for its raised card to grow from. */
  const grown = useRef<{ id: string; from: DOMRect } | null>(null);
  const [moveMenu, setMoveMenu] = useState<{ id: string; at: { x: number; y: number }; from: HTMLElement } | null>(null);
  const popBlock = pop && data.blocks.find((b) => b.id === pop.block);
  // One not yet started can come off the calendar, as Have you started's Skip takes it.
  const removable = (b: BlockRow) => !b.started_at && !b.result && !b.ended_at && instantMs(b.end) > clock.now();
  const opens = { 'aria-haspopup': 'dialog' as const };

  // Week's rules: an answered block stays put, one under way keeps its start, and nothing moves into time gone by.
  // shortcut: a block not drawn whole, running past midnight, stays put; until the timeline draws the next day too.
  const whole = (b: BlockRow) => instantMs(b.end) - instantMs(b.start) === (minutesOf(b.end, 1440) - minutesOf(b.start, 0)) * 60_000;
  const resizable = (b: BlockRow) => !b.result && !b.ended_at && instantMs(b.end) > clock.now() && whole(b);
  const movable = (b: BlockRow) => resizable(b) && instantMs(b.start) >= clock.now();
  const ctx = slotContext({ week: weekStart(data.date), availability: data.settings.availability, avoided: data.settings.avoided_slots, sources: data.sources, calendar: data.calendar, blocks: data.blocks, clock });
  // Nothing moves into time gone by: all of a past day, and today up to now.
  const floor = data.date > today(clock) ? DRAWN_DAY.from : data.date < today(clock) ? DRAWN_DAY.to : Math.max(DRAWN_DAY.from, Math.ceil(nowMin / GRID) * GRID);
  const bounds = (s: Slot) => ({ from: floor, to: Math.max(DRAWN_DAY.to, s.end) });
  const slotOf = (i: Item): Slot => ({ date: data.date, start: i.from, end: i.to });
  const workOf = (i: Item) => ({ kind: i.kind === 'one_off' ? ('one_off' as const) : ('project' as const) });

  /** Resolves to true once it's saved. */
  const save = async (i: Item, from: Slot, to: Slot, key = false) => {
    const off = await actions.landing(i, data.blocks, from, to);
    if (!off) {
      steps.current = null;
      return setDrag(null);
    }
    const done = await actions.moveOver(i.id, to, off);
    if (!done) return setDrag(null);
    // Arrow steps in a row are one change, so Undo takes the block back to before the first.
    const prev = steps.current;
    const continues = key && prev?.id === i.id && same(prev.at, from);
    const run = continues && prev ? prev.run : ++runs.current;
    steps.current = key ? { id: i.id, at: to, run } : null;
    const notes = slotNotes({ ...to, id: i.id }, workOf(i), ctx);
    const moved = `${i.title} is now ${range(to)}.`;
    toast.show([moved, ...actions.tookOff(off), ...notes].join(' '), {
      step: {
        name: 'Move',
        words: moved,
        subject: { type: 'time_block', id: i.id },
        ...(key ? { control: `timeline:${run}`, continues } : {}),
        ...done,
        // Undo can put the block back where the day last drew it, before it drew the steps, which wouldn't redraw it.
        after: () => setDrag(null),
      },
    });
    const b = { id: i.id, task_id: i.block?.task_id ?? null, start: from.start, end: from.end };
    setSplit(shortened(b, to, { task: !!i.kind && isTaskBlock(i.kind), underWay: !!i.cur, week: weekStart(data.date), title: i.title, open: split }));
    return true;
  };

  const press = (i: Item, mode: 'move' | 'resize', by?: ByCard) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = by?.block ?? (e.currentTarget as HTMLElement);
    const slot = slotOf(i);
    const len = slot.end - slot.start;
    const start = mode === 'move' ? dayOffer(data.date, len, workOf(i), { ...ctx, placed: ctx.placed.filter((s) => s.id !== i.id) }) : null;
    const ghost = start === null ? null : { date: data.date, start, end: start + len };
    const perPx = 60 / ph;
    let last = slot;
    let moved = 0;
    // On the phone's Today, held near the top or bottom of the screen, the day scrolls, and the block keeps to the
    // finger.
    const follow = () => {
      last = dragResult(slot, mode, 0, (moved + (edges?.scrolled() ?? 0)) * perPx, ghost ? [ghost] : [], bounds(slot));
      setDrag({ id: i.id, slot: last, ghost, held: true });
    };
    const edges = pd ? edgeScroll(el, follow) : null;
    // Pressed on the raised card, the block moves under the finger, so the click that comes with letting go lands on
    // the block: it's swallowed there too, or it would open the block.
    const under = () => {
      if (el.classList.contains('raised')) swallowClick(el.closest('.day')?.querySelector(`[data-block="${i.id}"]`) ?? el);
    };
    // A click, or a tap let go without dragging, opens the block by its own click.
    holdToDrag(e, {
      lift: () => {
        by?.lifted();
        setDrag({ id: i.id, slot, ghost, held: true });
      },
      drag: (_dx, dy, ev) => {
        moved = dy + (by?.off ?? 0);
        edges?.follow(ev.clientY);
        follow();
      },
      drop: (ev) => {
        edges?.stop();
        under();
        if (same(last, slot)) return setDrag(null);
        setDrag({ id: i.id, slot: last, ghost: null });
        void timeDrop(ev, () => save(i, slot, last));
      },
      cancel: () => {
        edges?.stop();
        under();
        setDrag(null);
      },
      ...(phone && mode === 'move' ? { held: () => void openMenu(i, below(el), el) } : {}),
      ...(platform.haptic ? { haptic: platform.haptic } : {}),
    });
  };
  // On phone a block that doesn't move still lifts when held, so letting go opens its menu as on one that does.
  const hold = (i: Item, by?: ByCard) => (e: ReactPointerEvent) => {
    const el = by?.block ?? (e.currentTarget as HTMLElement);
    holdToDrag(e, {
      lift: () => {
        by?.lifted();
        setDrag({ id: i.id, slot: slotOf(i), ghost: null, held: true });
      },
      drag: () => undefined,
      drop: () => setDrag(null),
      cancel: () => setDrag(null),
      held: () => void openMenu(i, below(el), el),
      ...(platform.haptic ? { haptic: platform.haptic } : {}),
    });
  };

  const step = (i: Item, move: boolean) => (e: KeyboardEvent) => {
    // On phone that's a slider, with no click of its own for a keyboard, so Enter and Space open it as a tap does.
    if ((e.key === 'Enter' || e.key === ' ') && phone && move) {
      e.preventDefault();
      return tap(i);
    }
    const delta = ({ ArrowUp: -GRID, ArrowDown: GRID } as Record<string, number>)[e.key];
    if (!delta || !(move || e.shiftKey)) return;
    e.preventDefault();
    const mode = e.shiftKey ? 'resize' : 'move';
    stepping.current = stepping.current.then(async () => {
      const last = steps.current;
      const from = last?.id === i.id ? last.at : slotOf(i);
      const next = dragResult(from, mode, 0, delta, [], bounds(from));
      if (same(next, from)) return;
      setDrag({ id: i.id, slot: next, ghost: null });
      await save(i, from, next, true);
    });
  };

  // The popup's Move… choices, so both move it alike; Choose a time moves it by hand, on Week on desktop.
  const moveTo = (b: BlockRow): MenuChoice[] => {
    const entries = actions.moveChoices(b, ctx);
    return entries.length ? [{ id: 'move', label: 'Move to', icon: 'calendar', submenu: entries }] : [];
  };
  const chooseOnWeek = (b: BlockRow) => {
    setPop(null);
    if (pd?.choose) pd.choose(b.id);
    else nav.go('week', { move: b.id });
  };
  // What can be done to a block where it is in its day: the popup's own actions, with "Did it" and "Remove from calendar"
  // for a practice. None for a planning block, which has its own flow, nor for another calendar's event.
  const menuOf = (i: Item): MenuEntry[] | null => {
    const b = i.block;
    const practice = i.kind === 'practice';
    if (!b || !i.kind || (!isTaskBlock(i.kind) && !practice)) return null;
    const words = WORDS[practice ? 'practice' : 'task'];
    const done: MenuChoice = { id: 'done', label: words.done, icon: 'done', tone: 'ok' };
    const open: MenuChoice = { id: 'open', label: 'Open', icon: 'notes' };
    const remove: MenuChoice[] = !removable(b) ? [] : [{ id: 'remove', label: 'Remove from calendar', icon: 'close' }];
    const del: MenuChoice[] = practice ? [] : [{ id: 'delete', label: 'Delete task…', icon: 'bin', tone: 'danger' }];
    const after = (rest: MenuChoice[]): MenuEntry[] => (rest.length ? ['separator', ...rest] : []);
    switch (stageOf(b, clock.now())) {
      case 'later':
        return [done, { id: 'start', label: 'Start now', icon: 'clock' }, ...moveTo(b), open, ...after([...remove, ...del])];
      case 'now': {
        const timer: MenuChoice = !b.started_at ? { id: 'start', label: 'Start', icon: 'clock' } : isPaused(b) ? { id: 'resume', label: 'Resume', icon: 'clock' } : { id: 'pause', label: 'Pause', icon: 'clock' };
        return [done, timer, ...moveTo(b), open, ...after([...remove, ...del])];
      }
      case 'gone':
        return [done, { id: 'partly', label: `${words.partly}…`, icon: 'partly' }, { id: 'not', label: words.not, icon: 'not-done' }, ...after([open, ...del])];
      case 'answered':
        return [open, ...after(del)];
    }
  };
  const act = (i: Item, id: string) => {
    const b = i.block!;
    if (id.startsWith('move:')) return void actions.moveTo(b, id, ctx, () => chooseOnWeek(b));
    switch (id) {
      case 'done':
        return void actions.done(b, nextBlock(data.blocks.filter((x) => x.id !== b.id), clock));
      case 'start':
        return void actions.startNow(b);
      case 'pause':
        return void actions.pause(b);
      case 'resume':
        return void actions.resume(b);
      // Partly asks how much is left, or for a practice how much was done, as the end of a block does.
      case 'partly':
        return requestPrompt(b.id);
      case 'not':
        return void actions.answer(b, 'not');
      case 'open':
        return openItem(i);
      case 'remove':
        return void actions.skip(b);
      case 'delete':
        return setDeleting({ id: b.task_id!, title: records.tasks.get(b.task_id!)?.title ?? i.title });
    }
  };
  const below = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.bottom + MENU_GAP };
  };
  /** Opens a block's menu, the Mac app's own or the page's, and says whether it has one. */
  const openMenu = (i: Item, at: { x: number; y: number }, from: HTMLElement) => {
    const entries = menuOf(i);
    if (!entries) return false;
    if (platform.showMenu) void platform.showMenu(nativeMenu(entries)).then((id) => id && act(i, id));
    else setMenu({ id: i.id, at, from });
    return true;
  };
  const closeMenu = () => {
    menu?.from.focus({ preventScroll: true });
    setMenu(null);
  };
  const menuItem = menu && items.find((i) => i.id === menu.id);
  const menuItemOf = (id: string) => items.find((i) => i.id === id && i.block);
  const menuKeys = (i: Item) => (e: KeyboardEvent) => {
    if (!phone && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      const r = e.currentTarget.getBoundingClientRect();
      if (openMenu(i, { x: r.left + MENU_INSET, y: r.bottom }, e.currentTarget as HTMLElement)) e.preventDefault();
      return;
    }
    if (resizable(i.block!)) step(i, movable(i.block!))(e);
  };

  // What a block says it does: one still to come moves, and the one under way only changes its end. A short block has
  // no edge or handle to drag, since on desktop it would take most of the block, and a press there would change the
  // length instead of moving it.
  // On the phone's Today a first tap selects it, raising it with what it can do now, and a second opens it.
  const tapWords = pd ? 'Tap to select it, and again to open it.' : 'Tap to open it.';
  const help: Record<string, string> = phone
    ? {
        move: `${tapWords} Hold it, then drag to move it, or hold its handle and drag to change its length.`,
        'move-short': `${tapWords} Hold it, then drag to move it.`,
        end: 'Hold its handle and drag to change its length.',
      }
    : {
        move: 'Drag it to move it, or drag its bottom edge to change its length. Up and down arrow keys move it, and Shift and arrows change its length.',
        'move-short': 'Drag it to move it. Up and down arrow keys move it, and Shift and arrows change its length.',
        end: 'Drag its bottom edge, or use Shift and the up and down arrow keys, to change its length.',
        'end-short': 'Use Shift and the up and down arrow keys to change its length.',
      };
  const helpOf = (move: boolean, resize: boolean, short: boolean) => {
    const key = move ? 'move' : resize ? 'end' : '';
    const full = `${key}${short ? '-short' : ''}`;
    return key && full in help ? `${helpId}-${full}` : undefined;
  };

  // On a day with nothing left to do, free time is drawn as such, dashed: the stretch you're in offers Start something,
  // and a later one adds a task there.
  const emptyToday = !!pd && isToday && !cur && !nextUp && (!data.planned || !data.blocks.some((b) => b.task_kind !== 'planning'));
  const emptyDay = emptyToday && view === 'calendar';
  const gaps: { start: number; end: number; now: boolean; until: string | null }[] = [];
  if (emptyDay && nowMin < to) {
    let at = Math.max(nowMin, from);
    const busy = items.filter((i) => !i.block).sort((a, b) => a.from - b.from);
    for (const e of [...busy, null]) {
      const end = e ? e.from : to;
      if (end - at >= (gaps.length || at > nowMin ? 30 : 15)) gaps.push({ start: at, end, now: !gaps.length && at === Math.max(nowMin, from), until: e?.start ?? null });
      if (e) at = Math.max(at, e.to);
    }
  }
  // A block selected by Today rather than a tap keeps to its own times and lane.
  const inLane = (i: Item) => !!pd && !pd.tapped && pd.selected === i.id && !!i.block;
  // The card that was raised settles back into its lane as the next one grows, from where it was drawn.
  const shownRaised = pd && view === 'calendar' ? pd.selected : null;
  const raisedInLane = !!shownRaised && items.some((i) => i.id === shownRaised && inLane(i));
  const wasInLane = useRef(false);
  const settledInLane = useRef(false);
  useLayoutEffect(() => {
    const was = raisedId.current;
    raisedId.current = shownRaised;
    if (was && was !== shownRaised) {
      settledInLane.current = wasInLane.current;
      setSettling(was);
    }
    wasInLane.current = raisedInLane;
  }, [shownRaised, raisedInLane]);

  // How each block is drawn: never over the one after it, and pressed from no further than halfway to its neighbours.
  const slots = blockItems.map((i) => ({ start: i.from, end: i.to }));
  const boxOf = (i: Item) => ({ top: y(i.from), bottom: y(i.from) + (i.block ? drawnHeight({ start: i.from, end: i.to }, slots, y, 13 * text, 1) : Math.max(13 * text, y(i.to) - y(i.from) - 1)) });
  const boxes = blockItems.map(boxOf);
  // Where short blocks are close together, a press brings up the ones it could have meant (useLift).
  const lift = useLift({
    phone,
    card: (id) => {
      const i = blockItems.find((x) => x.id === id);
      if (!i) return null;
      const b = i.block!;
      const state = blockState({ result: b.result, ended: ended(b), now: i.cur });
      const look = LOOK[i.kind!];
      const lead = blockLead(state, b.result);
      const note = b.result || !i.clash ? undefined : i.note;
      return {
        id,
        lead,
        title: i.title,
        time: look === 'inbox' ? `Inbox, ${i.time}` : i.time,
        note,
        also: `${KIND_WORD[i.kind!]}${i.tags?.said ?? ''}.${i.note && i.note !== lead && i.note !== note ? ` ${i.note}.` : ''}${overlapNote(others(i))}`,
        cls: blockClass(look, state),
        marks: (
          <>
            <BlockMarks state={state} look={look} />
            <OutcomeTag result={b.result} />
          </>
        ),
      };
    },
    open: (id, from) => {
      const i = blockItems.find((x) => x.id === id);
      if (!i) return;
      grown.current = { id, from };
      tap(i);
      setTimeout(() => (grown.current = null));
    },
    hold: (id, by) => {
      const i = blockItems.find((x) => x.id === id);
      return i && (movable(i.block!) ? press(i, 'move', by) : phone && menuOf(i) ? hold(i, by) : undefined);
    },
  });
  const clicked = (i: Item) => (e: ReactMouseEvent) => {
    if (!lift.click(e)) tap(i);
  };

  // The tour comes to a day that's planned, not one whose week is being planned now.
  const toured = cur?.task_kind === 'planning' ? undefined : 'today-day';
  const calendar = (
    <div
      className="daywrap"
      data-tour={toured}
      {...(pd?.pinch ?? {
        onTouchStart: (e: TouchEvent) => {
          if (e.touches.length === 2) pinch.current = { gap: touchGap(e), ph: zoom };
        },
        onTouchMove: (e: TouchEvent) => {
          if (pinch.current && e.touches.length === 2) setPh(Math.max(ZOOM[0]!, Math.min(ZOOM[ZOOM.length - 1]!, Math.round((pinch.current.ph * touchGap(e)) / pinch.current.gap))));
        },
        onTouchEnd: () => {
          pinch.current = null;
        },
      })}
    >
      {/* No arrow keys on phone, where VoiceOver's swipes move a block as a slider. */}
      {Object.entries(help).map(([key, text]) => (
        <span key={key} id={`${helpId}-${key}`} hidden>
          {text}
        </span>
      ))}
      <div
        ref={measure}
        className={data.kept ? 'day kept' : 'day'}
        style={{ height: y(to), background: `repeating-linear-gradient(to bottom, var(--hairline) 0, var(--hairline) 1px, var(--card) 1px, var(--card) ${ph}px)` }}
        data-drop-date={data.date}
        {...lift.day}
        data-drop-from={from}
        data-drop-to={to}
        data-open={opensAt ?? undefined}
        onPointerDown={(e) => !(e.target as Element).closest('.cev') && holdNew.press(e)}
        // A tap on empty time hands the selection back to the block Today picks.
        onClick={(e: ReactMouseEvent) => pd && !(e.target as Element).closest('.cev, .tdgap') && pd.select(null)}
      >
        {data.date <= today(clock) && <PastTime height={isToday ? Math.min(y(to), y(nowMin)) : y(to)} />}
        {hours.map((h) => (
          <span key={h} className="dayhr" style={{ top: y(h * 60) }} aria-hidden="true">
            {formatTimeOfDay(h * 60)}
          </span>
        ))}
        {/* Before the blocks, so it passes behind them and never strikes through the one under way. Only its dot is
            drawn in front. */}
        {isToday && nowMin >= from && nowMin <= to && <NowLine top={y(nowMin)} minutes={nowMin} />}
        {nextTagged && nextUp && nowMin >= from && nowMin <= to && (
          <span className="nowfree" style={{ top: y(nowMin) }}>
            {`Free until ${formatTime(nextUp.start, zone)}`}
          </span>
        )}
        {gaps.map((g) =>
          g.now ? (
            <div key={g.start} className="tdgap now blk k-info" style={{ top: y(g.start), height: y(g.end) - y(g.start) - 1 }}>
              <span>{g.until ? `Free until ${formatTimeOfDay(g.end)}` : 'Free for the rest of the day'}</span>
              <Button size="compact" type="button" onClick={() => pd!.startSomething(g.until)}>
                Start something
              </Button>
            </div>
          ) : (
            <button
              key={g.start}
              className="tdgap blk k-info"
              type="button"
              style={{ top: y(g.start), height: y(g.end) - y(g.start) - 1 }}
              aria-label={`Free, ${formatTimeOfDay(g.start)} to ${formatTimeOfDay(g.end)}. Add a task then`}
              onClick={() => holdNew.create(data.date, g.start)}
            >
              <span>Free, {minutesWords(g.end - g.start)}</span>
              <Icon name="plus" size={16} />
            </button>
          ),
        )}
        {rails.map((r) => (
          <RangeRail
            key={`range:${r.range.task.id}`}
            range={r.range}
            day={data.date}
            today={today(clock)}
            top={y(r.start)}
            height={Math.max(RAIL_ROW_PX * text, y(r.end) - y(r.start))}
            beside={r.beside}
            onToggle={(row) => void (row.done ? ticks.untick(row) : ticks.tick(row))}
          />
        ))}
        {/* Before the blocks, as the now line is, so a short block drawn taller than its time covers the outline of the
            time offered after it rather than being struck through by it. Not lifted as Week's Suggested buttons are:
            these are only a picture. */}
        {props.offered?.map((o) => (
          <div key={o.key} className={`cev strong ptoffer ${blockClass(LOOK[o.kind], 'suggested', { short: y(o.slot.end) - y(o.slot.start) < 20 })}`} style={{ top: y(o.slot.start), height: y(o.slot.end) - y(o.slot.start), left: '4px', right: '4px' }} aria-hidden="true">
            {/* Too short for words at this zoom, it's only the dashed outline; the panel beside it names the time. */}
            {y(o.slot.end) - y(o.slot.start) >= 20 && (
              <>
                <span className="strong">{o.title}</span> {formatTimeOfDay(o.slot.start)}
              </>
            )}
          </div>
        ))}
        {items.map((i) => {
          const top = i.from;
          const box = boxOf(i);
          const height = box.bottom - box.top;
          const compact = height < 24 * text ? ' compact' : '';
          // Half an hour at desktop's first size is 23px, room on its one line for its time, and an edge to drag.
          const roomy = height >= (phone ? 24 : 23 * text);
          const apart = overlaps(i);
          const lane = laneOf.get(i.id);
          const shape = lane && shapes.get(lane.group);
          // Behind +N more, which follows the last of its group that's drawn.
          if (lane && shape && lane.col >= shape.shown) return null;
          const hiding = !!lane && !!shape && shape.shown < lane.group.cols;
          const more = hiding && lane.group.items.filter((c) => c.col < shape.shown).at(-1)!.item.id === i.id && (
            <MoreButton
              key={`more${i.id}`}
              group={lane.group}
              shown={shape.shown}
              className="cev cevmore"
              style={{ top: y(Math.max(lane.group.start, from)), height: Math.max(44, y(lane.group.end) - y(Math.max(lane.group.start, from))), left: 'auto', right: shape.right, width: MORE_PX * text }}
              onOpen={(x) => openItem(items.find((o) => o.id === x.id)!)}
            />
          );
          const side =
            lane && shape
              ? columnStyle(lane.col, shape.shown, '4px', hiding ? `(${shape.right} + ${moreInset(text)})` : shape.right)
              : { left: apart && !i.block ? '62%' : '4px', right: apart && i.block ? '40%' : '4px' };
          const style = { top: y(top), height, ...side };
          // Its press area on phone, and the button's on it.
          const past = phone && i.block ? reach(box, boxes) : null;
          const area = past && { '--up': `${past.up}px`, '--down': `${past.down}px`, '--tall': `${height}px` };
          const time = (pd ? height >= SECOND_LINE[layout] * text : !phone && roomy) && <span className="time">{i.time}</span>;
          if (!i.block) {
            return (
              <div key={i.id} className={`cev ${blockClass('event', 'planned', { short: !!compact })}${compact}${filtering ? ' veiled' : ''}${railed(i) ? ' railclear' : ''}`} title={i.time} style={style}>
                <span>{i.title}</span>
                {time}
              </div>
            );
          }
          const state = blockState({ result: i.block.result, ended: ended(i.block), now: i.cur });
          const look = LOOK[i.kind!];
          const cls = blockClass(look, state, { short: !!compact });
          // An Inbox item's block says so in words, where there's room, since no kind's colour marks it.
          const said = look === 'inbox' ? height >= SECOND_LINE[layout] * text && <span className="time">Inbox, {i.time}</span> : time;
          const move = movable(i.block);
          const resize = resizable(i.block);
          const lifted = drag?.id === i.id && !!drag.held;
          // On phone a block that moves is a slider, as on Week, so VoiceOver's swipe up and down move it.
          const slider = phone && move;
          const Tag = slider ? 'div' : 'button';
          const last = bounds(slotOf(i)).to;
          const drawn = (
            <Tag
              key={i.id}
              className={`cev ${cls}${compact}${tagCls(i)}${phone ? (resize ? ' tlhold' : '') : move ? ' evdrag' : ''}${lifted ? ' lifted' : ''}${railed(i) ? ' railclear' : ''}${phone ? ' reach' : ''}${lift.risen(i.id)}`}
              {...(slider
                ? {
                    role: 'slider',
                    tabIndex: 0,
                    // The value is the time left in the day after its start, so Up raises it and moves the block up.
                    'aria-orientation': 'vertical' as const,
                    'aria-valuemin': i.to - i.from,
                    'aria-valuemax': last - floor,
                    'aria-valuenow': last - i.from,
                    'aria-valuetext': range(slotOf(i)),
                  }
                : { type: 'button' as const })}
              {...opens}
              data-block={i.block.id}
              data-tour={phone && toStart === i.id ? 'today-now' : undefined}
              title={i.time}
              style={{ ...style, ...area }}
              aria-label={pd?.selected === i.id && !inLane(i) ? `${alt(i)} Selected.` : alt(i)}
              aria-describedby={helpOf(move, resize, !roomy)}
              // The release after a drag also clicks the block; press() stops that click before it gets here.
              onClick={clicked(i)}
              onPointerDown={move ? press(i, 'move') : phone && menuOf(i) ? hold(i) : undefined}
              onKeyDown={menuKeys(i)}
              onContextMenu={(e) => {
                if (!phone && openMenu(i, { x: e.clientX, y: e.clientY }, e.currentTarget)) e.preventDefault();
              }}
              // Steps in a row undo together; once focus leaves, the next is a change of its own.
              onBlur={() => (steps.current = null)}
            >
              <span className="cevt">
                <BlockMarks state={state} short={!!compact} look={look} />
                <OutcomeTag result={i.block.result} />
                {nextTagged === i.id && pd?.selected !== i.id && <span className="nexttag">Next</span>}
                <span className="blktitle">{phone && lifted ? `${i.time}, ${i.title}` : i.title}</span>
              </span>{' '}
              {said}
              {pills(i)}
              {resize && !phone && roomy && <span className="evh" aria-hidden="true" onPointerDown={press(i, 'resize')} />}
              {resize && phone && !compact && (
                <span className="rz" aria-hidden="true" onPointerDown={press(i, 'resize')}>
                  <i />
                </span>
              )}
            </Tag>
          );
          // The selected block, raised as a card just after it, so its buttons follow it for screen readers.
          const b = i.block;
          // Kept while its block is held and dragged, out of sight, so the press stays with it.
          const lanes = inLane(i);
          const raised = pd && view === 'calendar' && pd.selected === i.id && (
            <Raised
              inLane={lanes}
              short={lanes && height < MINI_PX}
              onSelect={() => pd.select(i.id)}
              onTap={clicked(i)}
              from={grown.current?.id === i.id ? grown.current.from : undefined}
              key={`raised${i.id}`}
              away={drag?.id === i.id}
              block={b}
              raise={raiseOf(b, data.blocks, clock)}
              kind={i.kind!}
              look={look}
              state={state}
              cls={`${blockClass(look, state)}${lift.risen(i.id)}`}
              // Beside another block or an event, it keeps to its lane side to side too, clear of what's beside it.
              style={lanes ? { top: y(top), height, ...area, ...(shape || apart ? side : {}) } : { top: y(top) - RAISE_PX, minHeight: height + 2 * RAISE_PX }}
              actions={actions}
              next={nextUp}
              onMove={move && actions.moveChoices(b, ctx).length > 0 ? (from) => setMoveMenu({ id: i.id, at: below(from), from }) : undefined}
              onDetails={() => openItem(i)}
              onHold={move ? press(i, 'move') : menuOf(i) ? hold(i) : undefined}
              onHeight={(px) => heights.current.set(i.id, px)}
            />
          );
          const settle = settling === i.id && pd?.selected !== i.id && (
            <Settling key={`settle${i.id}`} id={i.id} cls={blockClass(look, state)} style={{ top: y(top) - (settledInLane.current ? 0 : RAISE_PX) }} height={heights.current.get(i.id) ?? height + 2 * RAISE_PX} onDone={() => setSettling(null)} />
          );
          // Always in a fragment keyed as the block is, so a block that moves past another, or is selected, keeps its
          // element, and with it its focus.
          return (
            <Fragment key={i.id}>
              {drawn}
              {raised}
              {settle}
              {more}
            </Fragment>
          );
        })}
        {held && <DraftBlock hold={holdNew} top={y(held.start)} height={y(held.end) - y(held.start) - 1} beside={items.some((i) => i.from < held.end && held.start < i.to)} />}
        <HoldRing ring={holdNew.ring} />
        {drag?.ghost && (
          <div className={`cev ${phone ? 'ghost' : 'ev-ghost'} ${blockClass('project', 'suggested')}`} style={{ top: y(drag.ghost.start), height: y(drag.ghost.end) - y(drag.ghost.start), left: '4px', right: '4px' }} aria-hidden="true">
            Suggested {formatTimeOfDay(drag.ghost.start)}
          </div>
        )}
      </div>
    </div>
  );
  const list = items.map((i) => {
    if (!i.block) {
      return phone ? (
        <div key={i.id} className="tl">
          <span className="small quiet">{formatTime(i.start, zone)}</span>
          <span className="quiet">{i.title}</span>
        </div>
      ) : (
        <div key={i.id} className="tlrow">
          <div className="tlbusy">
            <span className="small">{i.time}</span>
            <span>{i.title}</span>
          </div>
        </div>
      );
    }
    const titleCls = i.block.result === 'done' ? 'done' : i.cur ? 'strong' : undefined;
    // Partly and Not done are said as on the calendar; Done is struck through.
    const note = i.block.result === 'partly' || i.block.result === 'not' ? <OutcomeTag result={i.block.result} /> : i.note;
    // A list has no room to draw blocks at the same time apart, so each says what it overlaps.
    const overlap = overlapsText(others(i));
    if (phone) {
      return (
        <button key={i.id} className="tl tlbtn" type="button" aria-label={alt(i)} {...opens} onClick={() => openItem(i)}>
          <span className="small quiet">{formatTime(i.start, zone)}</span>
          <span className="tlwhat">
            <span className={titleCls}>{i.title}</span>
            <span className="small quiet">
              {i.kind === 'project' ? 'Project' : i.word}
              {i.note && <>, {note}</>}
              {overlap && `, ${overlap}`}
            </span>
          </span>
        </button>
      );
    }
    const label = i.kind === 'project' ? (i.path ?? '').split(' > ')[0] : i.word;
    return (
      <div key={i.id} className="tlrow">
        <button className="tlbtn" type="button" {...opens} onClick={() => openItem(i)}>
          <span className="small quiet">{i.time}</span>
          <span className="tlwhat">
            <span className={titleCls}>{i.title}</span>
            <span className="small quiet">{label}</span>
          </span>
          <span className="small quiet">
            {note}
            {note && overlap && ', '}
            {overlap}
          </span>
        </button>
      </div>
    );
  });

  // The phone's day as a list: free time counts from now on today and from the start of a day to come, and the Now row
  // sits where now falls when nothing's under way. Each row says the minutes it covers, up to the next row's, as the
  // calendar does, so the time being read stays put as the page changes (place.ts) and from day to day (DayPager). Where
  // today opens is its first row from then on, else its last.
  const phoneList = (() => {
    if (!pd || view !== 'list') return null;
    const rows = listRows(items, {
      now: isToday && !cur && nowMin < to ? nowMin : null,
      from: isToday ? nowMin : data.date > today(clock) ? from : null,
      to,
    });
    const minuteOf = (r: (typeof rows)[number]) => (r.kind === 'now' ? nowMin : r.kind === 'free' ? r.start : items.find((i) => i.id === r.id)!.from);
    const first = opensAt === null ? -1 : rows.findIndex((r) => minuteOf(r) >= opensAt);
    const openRow = opensAt !== null && first < 0 ? rows.length - 1 : first;
    const mark = (k: number) => ({
      'data-drop-from': minuteOf(rows[k]!),
      'data-drop-to': k + 1 < rows.length ? minuteOf(rows[k + 1]!) : to,
      ...(k === openRow ? { 'data-open': minuteOf(rows[k]!) } : {}),
    });
    const timeCol = (label: string, hidden = false) => (
      <span className="tltime" aria-hidden={hidden || undefined}>
        {label}
      </span>
    );
    return (
      <div className={`tdlist${pd.big ? ' big' : ''}`} data-tour={toured}>
        <span id={`${helpId}-list`} hidden>
          {tapWords}
        </span>
        {rows.map((r, k) => {
          if (r.kind === 'now') {
            // Drawn as the calendar draws now, an ink line with its dot, over time as the calendar draws it: free time
            // dashed, which adds a task from now as a free row does, or on a day with nothing on it offers Start
            // something, as the calendar's does.
            const end = r.until ?? to;
            const nextAt = items.find((i) => i.from === r.until)?.start ?? null;
            const words = !r.free ? `Busy until ${formatTimeOfDay(end)}` : r.until === null ? 'Free for the rest of the day' : `Free until ${formatTimeOfDay(end)}, ${minutesWords(end - nowMin)}`;
            const adds = r.free && !emptyToday && freeSlot(data.date, nowMin, end, { date: today(clock), minutes: nowMin }) !== null;
            return (
              <div key="now" className="tlrow tlnow" {...mark(k)}>
                <span className="nowline" aria-hidden="true">
                  <i />
                </span>
                {timeCol('Now')}
                {adds ? (
                  <button className="tlcard tlfree blk k-info" type="button" aria-label={`${words}, from now. Add a task then`} onClick={() => holdNew.create(data.date, nowMin, end)}>
                    <span>{words}</span>
                    <Icon name="plus" size={16} />
                  </button>
                ) : (
                  <div className={`tlcard${r.free ? ' blk k-info' : ''}`}>
                    <span>{words}</span>
                    {emptyToday && r.free && (
                      <Button size="compact" type="button" onClick={() => pd.startSomething(nextAt)}>
                        Start something
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          }
          if (r.kind === 'free') {
            const words = `Free until ${formatTimeOfDay(r.end)}, ${minutesWords(r.end - r.start)}`;
            // Named from the words it shows, so a voice command that says them finds it.
            return (
              <div key={`free${r.start}`} className="tlrow" {...mark(k)}>
                {timeCol(formatTimeOfDay(r.start), true)}
                <button className="tlcard tlfree blk k-info" type="button" aria-label={`${words}, from ${formatTimeOfDay(r.start)}. Add a task then`} onClick={() => holdNew.create(data.date, r.start, r.end)}>
                  <span>{words}</span>
                  <Icon name="plus" size={16} />
                </button>
              </div>
            );
          }
          const i = items.find((x) => x.id === r.id)!;
          if (!i.block) {
            // Said in one go, with its times, as a block or free time is; one that has ended recedes, as a block gone by
            // does, since no now line passes it here.
            const past = isToday && i.to <= nowMin;
            return (
              <div key={i.id} className="tlrow" {...mark(k)}>
                {timeCol(formatTime(i.start, zone), true)}
                <div className={`tlcard ${blockClass('event', 'planned')}${past ? ' past' : ''}`} title={i.time} aria-hidden="true">
                  <span className="blktitle">{i.title}</span>
                  <span className="time">Busy, {minutesWords(i.to - i.from)}</span>
                </div>
                <span className="sr">{`${i.title}, ${i.time}, busy.`}</span>
              </div>
            );
          }
          const b = i.block;
          const state = blockState({ result: b.result, ended: ended(b), now: i.cur });
          const look = LOOK[i.kind!];
          const sel = pd.selected === i.id;
          const lane = inLane(i);
          const raise = raiseOf(b, data.blocks, clock);
          const titleCls = b.result === 'done' ? 'done' : i.cur ? 'strong' : undefined;
          const line = [minutesWords(i.to - i.from), i.clash ? i.note : '', overlapsText(others(i))].filter(Boolean).join(', ');
          const card = {
            block: b,
            raise,
            kind: i.kind!,
            look,
            actions,
            next: nextUp,
            onMove: movable(b) && actions.moveChoices(b, ctx).length > 0 ? (from: HTMLElement) => setMoveMenu({ id: i.id, at: below(from), from }) : undefined,
            onDetails: () => openItem(i),
            onSelect: () => pd.select(i.id),
          };
          // The block's own button stays the same element as it's selected, so focus stays on it: a row's face, or over
          // its card, under the card's buttons.
          return (
            <div key={i.id} className={`tlrow${sel ? (lane ? ' tlsel tlin' : ' tlsel') : ''}`} data-tour={toStart === i.id ? 'today-now' : undefined} {...mark(k)}>
              {timeCol(formatTime(i.start, zone), true)}
              <div className={`tlcard ${blockClass(look, state)}${i.tags?.veiled ? ' veiled' : ''}${sel ? ` cev raised r-${raise}${lane ? ' inlane' : ''}` : ''}`} data-raised={sel ? b.id : undefined}>
                <button
                  className="tlbtn"
                  type="button"
                  data-block={b.id}
                  aria-label={sel && !lane ? `${alt(i)} Selected.` : alt(i)}
                  aria-describedby={`${helpId}-list`}
                  {...opens}
                  onClick={() => tap(i)}
                >
                  {!sel && (
                    <>
                      <span className="cevt">
                        <BlockMarks state={state} look={look} />
                        <OutcomeTag result={b.result} />
                        {nextTagged === i.id && <span className="nexttag">Next</span>}
                        <span className={`blktitle${titleCls ? ` ${titleCls}` : ''}`}>{i.title}</span>
                      </span>
                      <span className="time">{line}</span>
                      {pills(i)}
                    </>
                  )}
                </button>
                {sel && <div className="rcin">{lane ? <InLane {...card} /> : <CardBody {...card} />}</div>}
              </div>
            </div>
          );
        })}
      </div>
    );
  })();

  return (
    <div className={pd ? 'tdday' : phone ? 'card' : 'tl card'} role="region" aria-label="Today's timeline">
      {/* On phone the view and zoom are in Today's header menu. */}
      {!pd && (
        <div className="between tlhead">
          <h3>Timeline</h3>
          <div className="row">
            <Segmented label="Timeline view" options={[['calendar', 'Calendar'], ['list', 'List']]} value={view} onChange={setView} />
            {/* Last, so Calendar and List stay put as they come and go. */}
            {view === 'calendar' && <ZoomButtons zoom={zoom / HOUR_PX} onZoom={(z) => setPh(hourHeight(HOUR_PX, z))} />}
          </div>
        </div>
      )}
      {opensAt !== null && <EarlierToAnswer ids={answering} select={pd!.select} />}
      {data.kept && (
        <div className="keptline">
          <span className="quiet">{dayName(data.date)}</span>
          <KeptFree date={data.date} week={weekStart(data.date)} />
        </div>
      )}
      {view === 'calendar' ? calendar : (phoneList ?? <div className="tllist">{list}</div>)}
      {lift.layer}
      {actions.asking}
      {split && <SplitAsk ask={split} onDone={() => setSplit(null)} />}
      {holdNew.draft?.open && (
        <DraftCapture
          layout={layout}
          close={holdNew.close}
          slot={holdNew.slot(overlapWords(holdNew.draft.slot, items.map((i) => ({ title: i.title, start: i.from, end: i.to }))))}
        />
      )}
      {pop && (
        <BlockPopup
          pop={pop}
          close={() => setPop(null)}
          section={
            popBlock && (
              <BlockSection block={popBlock} move={{ ctx, choose: () => chooseOnWeek(popBlock) }} {...(removable(popBlock) ? { onRemove: () => void actions.skip(popBlock) } : {})}>
                {pd?.length?.(popBlock.id)}
              </BlockSection>
            )
          }
        />
      )}
      {menu && menuItem && (
        <Menu
          label={menuItem.title}
          entries={menuOf(menuItem) ?? []}
          at={menu.at}
          onClose={closeMenu}
          onChoose={(id) => {
            closeMenu();
            act(menuItem, id);
          }}
        />
      )}
      {moveMenu && menuItemOf(moveMenu.id) && (
        <Menu
          label={`Move ${menuItemOf(moveMenu.id)!.title}`}
          entries={actions.moveChoices(menuItemOf(moveMenu.id)!.block!, ctx)}
          at={moveMenu.at}
          onClose={() => {
            moveMenu.from.focus({ preventScroll: true });
            setMoveMenu(null);
          }}
          onChoose={(id) => {
            const i = menuItemOf(moveMenu.id)!;
            setMoveMenu(null);
            act(i, id);
          }}
        />
      )}
      {deleting && <DeleteTask task={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}
