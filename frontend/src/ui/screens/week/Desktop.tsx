// Week on desktop: the title row with the week's summary and its actions, the week arrows under it, each kind's time and
// Key, and the grid with To schedule above it. Its cards drag onto a day, or open with suggested times. A block opens its popup, its task's, practice's or
// planning's, with the block's section at its top. A planned week's plan changes in planning, opened on Schedule. One
// thing at a time waits on the grid to drag, resize or move with the keys, with Place here or Move here above it: a
// task from Find a time, a card's Choose a time, a block's Move… Choose a time, or planning from Choose another time,
// which the week arrows carry to another week. Zoom out and Zoom in, in the corner over the grid's hours, step them
// as Today's calendar does.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { addDays, addWeeks, diffDays, formatMinutes, formatTimeOfDay, localMinutes, today, weekStart } from '../../../core/dates';
import { FIRST_BLOCK_MIN } from '../../../core/plan';
import { defaultSlot, DRAWN_DAY, GRID, otherOffers, slotNotes } from '../../../core/slots';
import type { Slot, Work } from '../../../core/slots';
import { onceWhen } from '../../../core/schedule';
import type { Minutes } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useQuietCorner } from '../../app/cornerQuiet';
import { useApp, useQuery } from '../../app/store';
import { opensPopup, popFor } from '../../components/blocks/BlockName';
import type { PopFor } from '../../components/blocks/BlockName';
import { BlockSection } from '../../components/blocks/BlockSection';
import { PlanCard } from '../../components/planning/PlanCard';
import { PlanningTimes } from '../../components/planning/PlanningTimes';
import { cardWeek, planCard, planningWeekOf } from '../../../core/planning';
import { isTaskBlock, KIND_WORD } from '../../components/blocks/describe';
import type { BlockKind } from '../../components/blocks/describe';
import { usePlanningActions } from '../../components/planning/usePlanning';
import { SinceLine } from '../../components/planning/SincePlanned';
import { MissedSheet } from '../../components/blocks/MissedSheet';
import { missedBlocks } from '../../../core/reminders';
import { sincePlanned } from '../../../core/queue';
import { dayName, dragCard, slotRange } from '../../components/weekgrid';
import { HoldWeekGrid } from '../../components/weekgrid/HoldWeekGrid';
import type { GridBlock, GridGhost } from '../../components/weekgrid';
import { loadPlanCard } from '../today/data';
import { landOn, rowItem } from './data';
import type { LaneItem, Placeable } from './data';
import { LaneActions, LaneCard, laneCount, laneWords } from './lane';
import type { WeekProps } from './index';
import { useWeekActions } from './useWeekActions';
import { WeekArrows } from '../../components/WeekArrows';
import { PracticeAsk } from './parts';
import { ResetWeek, resetShown } from './reset';
import { KeptFree, ShiftDays } from './shift';
import type { ShiftShown } from './shift';
import { Menu, nativeMenu } from '../../components/Menu';
import { useBlockMenu } from '../today/blockMenu';
import type { MenuEntry } from '../../components/Menu';
import { WeekSum } from '../../components/week/WeekSum';
import { KindWords, PlaceBar, WeekKey } from './head';
import { useLanding } from './landing';
import { shortened, SplitAsk } from '../../components/editors/SplitAsk';
import type { Shortened } from '../../components/editors/SplitAsk';
import { BlockPopup } from '../practice';
import { Button } from '../../components/ds/Button';
import { ZoomButtons } from '../../components/CalendarZoom';
import { DayChip } from '../../components/day/DayRow';
import { DaySheet } from '../../components/day/DaySheet';
import { useDayTick } from '../../components/day/useDayTick';
import { useFocusLanding } from '../../components/useFocusLanding';
import { rangesOn } from '../../../core/dayList';
import type { DayListRow } from '../../../core/dayList';
import { RangeRail } from '../../components/day/RangeRail';
import { rowWords } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import type { SlotContext } from '../../../core/slots';

/** The grid's ids for the planning block being placed and a block being moved. */
const PLANNING = 'planning';
const MOVE = 'move';

export function DesktopWeek(props: WeekProps & { zoom: number; onZoom(zoom: number): void }) {
  const { data, model, offset } = props;
  const { clock, platform } = useApp();
  const nav = useNav();
  const act = useWeekActions();
  const planning = usePlanningActions();
  // What the card to plan reads, as Today has it.
  const cardInput = useQuery((sql, c) => loadPlanCard(sql, c), []).data;
  /** A block opened in its popup. */
  const [pop, setPop] = useState<PopFor | null>(null);
  /** A block being moved by hand, from Move…'s Choose a time, and where it waits; nothing is saved until Move here. */
  const [moving, setMoving] = useState<{ id: string; at: Slot } | null>(() => {
    const b = props.move ? model.blocks.find((x) => x.id === props.move && !x.past) : undefined;
    return b ? { id: b.id, at: { date: b.date, start: b.start, end: b.end } } : null;
  });
  const movingBlock = moving ? model.blocks.find((b) => b.id === moving.id) : undefined;
  // Once drawn, it takes focus, ready for the arrow keys.
  const focusMove = useRef(!!moving);
  useEffect(() => {
    const el = focusMove.current && right.current?.querySelector<HTMLElement>(`[data-id="${MOVE}"]`);
    if (!el) return;
    focusMove.current = false;
    el.focus();
  });
  const [openItem, setOpenItem] = useState<string | null>(null);
  /** The day whose whole list "3 more" opened. */
  const [moreDay, setMoreDay] = useState<LocalDate | null>(null);
  const ticks = useDayTick();
  const land = useFocusLanding();
  const [planningFor, setPlanningFor] = useState<string | null>(null);
  /** A card being dragged over a day, and where it would land. */
  const [dropAt, setDropAt] = useState<{ item: LaneItem; slot: Slot } | null>(null);
  const [selected, setSelected] = useState<string | null>(props.place);
  const [draft, setDraft] = useState<Slot | null>(null);
  const [ask, setAsk] = useState<{ blockId: string; wasMin: Minutes } | null>(null);
  // Landing on placed blocks asks first: keep both, replace them, or leave it.
  const { landing, takeOff, asking } = useLanding(model.blocks, data.week);
  // A task's block made shorter asks what about the rest, until answered or another block is chosen.
  const [split, setSplit] = useState<Shortened | null>(null);
  const right = useRef<HTMLDivElement>(null);
  const isThis = offset === 0;
  // Shift days, in a panel beside the grid, and what it would do, which the grid draws.
  const [shifting, setShifting] = useState(false);
  const [shown, setShown] = useState<ShiftShown | null>(null);
  const shiftBtn = useRef<HTMLButtonElement>(null);
  const closeShift = useCallback(() => {
    setShifting(false);
    shiftBtn.current?.focus();
  }, []);
  // The header's ⋯ menu, which holds Reset, and Reset's confirm opened from it.
  const [moreAt, setMoreAt] = useState<{ x: number; y: number } | null>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [resetAsking, setResetAsking] = useState(false);
  // What changed since this week was planned ends its summary card; Check in opens the missed blocks here.
  const missed = isThis ? missedBlocks(data.blocks, data.records.away, clock) : [];
  const since = isThis ? sincePlanned(data.weekPlans.find((p) => p.week_start === data.week), missed.length, data.inboxIds) : null;
  const [checking, setChecking] = useState(false);

  // Choose another time for planning: its block waits at the time it was given or carried to, on today if that day has
  // gone, beside the week's blocks, which stay put meanwhile. Focus goes to it, so keys move it at once.
  const plan = props.planning;
  const [planAt, setPlanAt] = useState<Slot | null>(() => {
    if (!plan) return null;
    const from = plan.at;
    if (!from) return defaultSlot(plan.minutes, { kind: 'project' }, model.ctx);
    const { earliest } = model.ctx;
    const date = from.date < earliest.date ? earliest.date : from.date > plan.last ? plan.last : from.date;
    return landOn(date, from, 'project', model.ctx, date === earliest.date ? Math.ceil(earliest.minutes / GRID) * GRID : DRAWN_DAY.from);
  });
  useEffect(() => {
    if (plan) right.current?.querySelector<HTMLElement>(`[data-id="${PLANNING}"]`)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const late = !!plan && !!planAt && planAt.date > plan.last;
  const placePlanning = async () => {
    if (!plan || !planAt || late || !(await planning.place(plan, planAt))) return;
    setPlanAt(null);
    // Its place param chose it, which would draft it again from To schedule once an Undo puts it back there.
    setSelected(null);
    props.donePlacing();
    if (plan.flow) props.close();
  };
  const cancelPlanning = () => {
    props.donePlacing();
    props.close();
  };

  const rows = model.addGroups.flatMap((g) => g.rows);
  // A task from Find a time, at its best time; else Choose a time on a card, such as a practice's session. Planning has
  // its own block, below.
  const cur = selected && !plan ? rows.find((r) => r.task.id === selected) : undefined;
  const curCard = selected && !plan && !cur ? model.unscheduled.find((x) => x.id === selected) : undefined;
  const drafted: Placeable | undefined = cur ? rowItem(cur) : curCard;
  // A new pick starts at its best time, which never overlaps an event or another block; a card, at its first suggested
  // time.
  useEffect(() => {
    const first = curCard?.offers[0];
    if (cur) setDraft((d) => d ?? defaultSlot(Math.min(cur.left, FIRST_BLOCK_MIN), cur.work, model.ctx));
    else if (curCard) setDraft((d) => d ?? (first ? { date: first.date, start: first.start, end: first.end } : defaultSlot(curCard.length, curCard.work, model.ctx)));
    else setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafted?.id]);
  // The block being placed goes where it can be seen and moved by keys at once, clear of the placing bar above it.
  const draftShown = !!draft;
  useEffect(() => {
    if (draftShown) land(() => right.current?.querySelector<HTMLElement>('[data-id="draft"]') ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftShown]);

  const choose = (id: string | null) => {
    setOpenItem(null);
    setMoving(null);
    setSelected(id);
    setDraft(null);
    setAsk(null);
    setSplit(null);
  };

  const onChange = (id: string, slot: Slot) => {
    if (id === 'draft') return setDraft(slot);
    if (id === PLANNING) return setPlanAt(slot);
    if (id === MOVE) return setMoving((m) => m && { ...m, at: slot });
  };
  /**
   * Saves a block's new time, asking first when it lands on another. Resolves to nothing when it was cancelled, refused
   * or failed, and nothing else changes.
   */
  const saveMove = async (b: (typeof model.blocks)[number], slot: Slot) => {
    // A day with another of a practice's sessions refuses it before anything asks.
    const refused = !!b.practice_id && slot.date !== b.date && model.blocks.some((x) => x.id !== b.id && x.practice_id === b.practice_id && x.date === slot.date);
    const { go, off } = refused ? { go: true, off: [] } : await landing(b.title, slot, b.id, b);
    if (!go) return undefined;
    // A session moved to another day is for this week only, so nothing asks about future weeks.
    if (b.practice_id && slot.date !== b.date) {
      setAsk(null);
      const moved = await act.moveSessionDay(b, slot, model.blocks);
      if (moved) takeOff(off);
      return moved;
    }
    const saved = await act.moveWithUndo(b.id, b.title, slot);
    if (!saved) return undefined;
    setAsk(b.practice_id ? { blockId: b.id, wasMin: b.end - b.start } : null);
    takeOff(off);
    setSplit(shortened(b, slot, { task: isTaskBlock(b.kind), underWay: !!b.now, week: data.week, title: b.title, open: split }));
    return saved;
  };
  // Move here stays on the calendar, focus on the block where it went.
  const moveHere = async () => {
    if (!moving || !movingBlock || !(await saveMove(movingBlock, moving.at))) return;
    const id = movingBlock.id;
    setMoving(null);
    setMovedFrom(null);
    props.donePlacing();
    land(() => right.current?.querySelector<HTMLElement>(`[data-id="${id}"]`) ?? null);
  };
  /** The block popup a move was started from, which Cancel opens again. */
  const [movedFrom, setMovedFrom] = useState<PopFor | null>(null);
  const startMoving = (b: (typeof model.blocks)[number], from?: PopFor) => {
    choose(null);
    focusMove.current = true;
    setMovedFrom(from ?? null);
    setMoving({ id: b.id, at: { date: b.date, start: b.start, end: b.end } });
  };
  // Cancel or Esc goes back to where placing started (foundation 11): another page, from Today's Choose a time, or the
  // block's popup here, open again with focus on its Move to….
  const cancelMoving = () => {
    setMoving(null);
    if (props.move) {
      props.donePlacing();
      props.close();
    } else if (movedFrom) {
      setPop(movedFrom);
      setMovedFrom(null);
      onMoveTo();
    }
  };
  // The popup loads, then puts focus on its title, maybe more than once as it fills; each time, focus goes on to its
  // Move to…, until a press or key of the person's own, or focus leaves the popup.
  const onMoveTo = () => {
    const stop = () => {
      document.removeEventListener('focusin', arrive);
      document.removeEventListener('pointerdown', stop, true);
      document.removeEventListener('keydown', stop, true);
    };
    const arrive = (e: FocusEvent) => {
      const dialog = e.target instanceof Element ? e.target.closest('[role="dialog"]') : null;
      if (!dialog) return stop();
      const moveTo = [...dialog.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.startsWith('Move to'));
      if (moveTo && e.target !== moveTo) moveTo.focus();
    };
    document.addEventListener('focusin', arrive);
    document.addEventListener('pointerdown', stop, true);
    document.addEventListener('keydown', stop, true);
  };
  /** What a card's Choose a time was pressed on, which Cancel gives focus back to. */
  const chosenFrom = useRef<HTMLElement | null>(null);
  const cancelPlacing = () => {
    choose(null);
    if (props.place) {
      props.donePlacing();
      props.close();
      return;
    }
    const back = chosenFrom.current;
    land(() => (back?.isConnected ? back : null));
  };
  // Place here stays on the calendar, focus on the placed block.
  const place = async (what: Placeable, slot: Slot) => {
    const { go, off } = await landing(what.title, slot);
    const done = go ? await act.place(what, slot) : undefined;
    if (!done) return;
    takeOff(off);
    choose(null);
    props.donePlacing();
    const id = done.writes.find((w) => w.type === 'time_block')?.id;
    if (id) land(() => right.current?.querySelector<HTMLElement>(`[data-id="${id}"]`) ?? null);
  };
  const placeItem = async (item: LaneItem, slot: Slot) => {
    setOpenItem(null);
    const { go, off } = await landing(item.title, slot);
    if (go && (await act.place(item, slot))) takeOff(off);
  };
  const toggleItem = (id: string) => {
    // Planning opens its times, as it does on Today.
    if (planningWeekOf(id)) return setPlanningFor(planningWeekOf(id));
    choose(null);
    // The card pressed, which Cancel gives focus back to once its Choose a time is placing.
    if (document.activeElement instanceof HTMLElement) chosenFrom.current = document.activeElement;
    setOpenItem(openItem === id ? null : id);
  };
  // A chip dragged onto a day's hours is placed there as To schedule's cards are; onto another day's band, it's given that day.
  const dragChip = (e: ReactPointerEvent<HTMLElement>, row: DayListRow) => {
    if ((e.target as HTMLElement).closest('input')) return;
    const item = model.itemFor(row.task);
    dragCard(e, item, model.ctx, {
      ...dragItem(item),
      band: (date) => {
        if (date !== row.day) void act.giveDay(row.task, date);
      },
    });
  };
  const dragItem = (item: LaneItem) => ({ preview: (slot: Slot | null) => setDropAt(slot && { item, slot }), drop: (slot: Slot) => placeItem(item, slot), haptic: platform.haptic });

  // One thing is placed or moved at a time, and the rest of the week holds still meanwhile.
  const placing = !!plan || !!drafted || !!movingBlock;
  const shiftOpen = shifting && isThis && !placing && !props.planning;
  // The corner card shrinks to its pill meanwhile, so it never covers the grid.
  useQuietCorner(placing || shiftOpen);
  // While Shift days is open, what it would move is drawn dashed where it would go, and what leaves its days isn't drawn.
  const preview = shiftOpen ? shown?.preview : undefined;
  const leaving = new Set(preview ? [...preview.moves, ...preview.stuck].map((x) => x.block.id).concat(preview.sessions.map((s) => s.id)) : []);
  const gridBlocks: GridBlock[] = [
    ...model.blocks.flatMap((b) => (b.id === movingBlock?.id || leaving.has(b.id) ? [] : [placing ? { ...b, fixed: true } : { ...b, popup: true }])),
    ...(preview?.moves ?? []).flatMap((m) => {
      const b = model.blocks.find((x) => x.id === m.block.id);
      return b ? [{ ...b, ...m.to, moving: true, fixed: true }] : [];
    }),
  ];
  // From today on: a day kept free that has gone by shows what happened, as any other.
  const kept = (model.ctx.keptFree ?? []).filter((d) => d >= model.ctx.earliest.date);
  const keeping = shiftOpen ? (shown?.days ?? []) : [];
  if (plan && planAt) gridBlocks.push({ ...planAt, id: PLANNING, title: plan.title, kind: 'planning', draft: true });
  if (movingBlock && moving) gridBlocks.push({ ...moving.at, id: MOVE, title: movingBlock.title, kind: movingBlock.kind, draft: true });
  let ghosts: GridGhost[] = [];
  const item = model.unscheduled.find((x) => x.id === openItem);
  if (item && isThis) {
    ghosts = item.offers.map((o) => ({ ...o, label: `${dayName(o.date)}, ${formatTimeOfDay(o.start)}`, onAccept: () => placeItem(item, o) }));
  }
  if (dropAt) gridBlocks.push({ ...dropAt.slot, id: 'drop', title: dropAt.item.title, kind: dropAt.item.kind, draft: true, fixed: true });
  if (drafted && draft) {
    gridBlocks.push({ ...draft, id: 'draft', title: drafted.title, kind: drafted.kind, draft: true });
    // A card's other suggested times keep a practice's session to its own day and usual time.
    const others = curCard ? curCard.offers.filter((o) => o.date !== draft.date || o.start !== draft.start) : otherOffers(draft, drafted.work, model.ctx);
    ghosts = others.map((o) => ({
      date: o.date,
      start: o.start,
      end: o.end,
      label: `${dayName(o.date)}, ${formatTimeOfDay(o.start)}`,
      onAccept: () => setDraft({ date: o.date, start: o.start, end: o.end }),
    }));
  }

  // A block's quick menu, Today's own (week-31): a right-click, Shift-F10 or the menu key.
  const [menuAt, setMenuAt] = useState<{ id: string; at: { x: number; y: number }; from: HTMLElement } | null>(null);
  const blockMenu = useBlockMenu({
    blocks: data.blocks,
    ctx: model.ctx,
    open: (b) => setPop(popFor(b)),
    chooseOnWeek: (b) => {
      const placed = model.blocks.find((x) => x.id === b.id);
      if (placed) startMoving(placed);
    },
    taskTitle: (id) => data.records.tasks.find((t) => t.id === id)?.title,
  });
  const entriesOf = (id: string) => {
    const row = data.blocks.find((b) => b.id === id);
    return row ? { row, entries: blockMenu.entriesOf(row, model.blocks.find((x) => x.id === id)?.kind) } : null;
  };
  const openMenu = (id: string, at: { x: number; y: number }, from: HTMLElement) => {
    const found = entriesOf(id);
    if (!found?.entries) return false;
    if (platform.showMenu) void platform.showMenu(nativeMenu(found.entries)).then((choice) => choice && blockMenu.act(found.row, choice));
    else setMenuAt({ id, at, from });
    return true;
  };
  const menuFor = menuAt && entriesOf(menuAt.id);
  const closeMenu = () => {
    menuAt?.from.focus({ preventScroll: true });
    setMenuAt(null);
  };

  const popRow = pop && data.blocks.find((b) => b.id === pop.block);
  const popPlaced = pop && model.blocks.find((b) => b.id === pop.block);
  // As on phone: from now on, this week or later, it can come off; this week, it moves, and Choose a time moves it by
  // hand.
  const popActions =
    popPlaced && offset >= 0 && !popPlaced.past
      ? {
          onRemove: () => void act.remove(popPlaced.id, popPlaced.title),
          ...(isThis
            ? {
                move: {
                  ctx: model.ctx,
                  choose: () => {
                    const from = pop;
                    setPop(null);
                    startMoving(popPlaced, from ?? undefined);
                  },
                },
              }
            : {}),
        }
      : {};
  const anyDay = model.cards.filter((x) => !x.dates);
  const on = today(clock);
  // Ticked, a chip goes, and focus goes to the next circle on its day's band, else the band's first.
  const tick = (row: DayListRow, box: HTMLInputElement) => {
    const band = box.closest('.collane');
    const circles = [...(band?.querySelectorAll<HTMLInputElement>('.dlchip input') ?? [])];
    const next = circles[circles.indexOf(box) + 1] ?? circles[circles.indexOf(box) - 1];
    const title = next?.getAttribute('aria-label');
    const date = band?.getAttribute('data-band-date');
    land(() => (title ? right.current?.querySelector<HTMLElement>(`[data-band-date="${date}"] input[aria-label="${CSS.escape(title)}"]`) : right.current?.querySelector<HTMLElement>('.collane .dlchip input')));
    void ticks.tick(row);
  };
  // Each day's time ranges, as rails across their hours; a row whose first half hour a block or an event shares keeps to
  // the rail's side, so the event's name stays readable.
  const ranges = [0, 1, 2, 3, 4, 5, 6].flatMap((n) => {
    const date = addDays(data.week, n);
    return rangesOn(data.records.tasks, date, clock).map((r) => {
      const [start, end] = [r.between.from ?? DRAWN_DAY.from, r.between.to ?? DRAWN_DAY.to];
      const beside = [...model.blocks, ...model.ctx.busy].some((b) => b.date === date && b.start < start + 30 && start < b.end);
      return {
        key: r.task.id,
        date,
        from: start,
        to: end,
        draw: (top: number, height: number) => (
          <RangeRail range={r} day={date} today={on} top={top} height={height} beside={beside} narrow onToggle={(row, box) => (row.done ? void ticks.untick(row) : tick(row, box))} />
        ),
      };
    });
  });
  // Each task given a day once, across a run's days, after planning's and practices' cards.
  const seen = new Set<string>();
  const chips = Object.values(model.days)
    .flat()
    .filter((r) => !seen.has(r.task.id) && !!seen.add(r.task.id));

  // The card to plan, over this week or the week it plans.
  const card = cardInput && !placing && !props.planning && (isThis || data.week === cardWeek(clock)) ? planCard(cardInput, clock) : null;
  // The page's own way into planning: once planned, Change. Until then the card's Start planning or Keep going stands in,
  // but for while its planning is set for later or there's no card, so one screen never shows two.
  const weekPlan = data.weekPlans.find((p) => p.week_start === data.week);
  const begun = !!weekPlan?.planning_started_at && !weekPlan.finished_at;
  const name = isThis ? 'this week' : 'next week';
  const slot =
    (offset === 0 || offset === 1) && !placing
      ? weekPlan?.finished_at
        ? { label: `Change ${name}'s plan`, run: () => nav.openFlow('planning', { week: data.week, step: 'schedule' }) }
        : cardInput && (!card || card.state === 'set')
          ? { label: begun ? 'Keep going' : 'Start planning', run: () => void planning.start(data.week) }
          : null
      : null;
  // ⋯, in this order and in ink: analytics, Plan next week, then Reset… after a separator.
  const moreEntries: MenuEntry[] = placing
    ? []
    : [
        ...(offset <= 0 ? [{ id: 'analytics', label: isThis ? "See this week's analytics" : "See that week's analytics" }] : []),
        ...(isThis && !data.nextPlanning.plan?.finished_at ? [{ id: 'next', label: 'Plan next week' }] : []),
        ...(resetShown(data, offset, clock.now()) ? ['separator' as const, { id: 'reset', label: `Reset ${name}'s plan…` }] : []),
      ];
  if (moreEntries[0] === 'separator') moreEntries.shift();
  const runMore = (id: string) => {
    if (id === 'analytics') nav.go('analytics', { week: data.week });
    else if (id === 'next') void planning.start(addWeeks(model.current, 1));
    else if (id === 'reset') setResetAsking(true);
  };
  // A menu that would hold one item is that item's button instead.
  const lone = moreEntries.length === 1 && moreEntries[0] !== 'separator' ? moreEntries[0] : null;
  // Neither changes until Shift days is applied, so the week's figures and what waits step aside while it's open.
  const summary = !placing && !shiftOpen && offset >= 0;
  const n = model.numbers;
  // Its project, or One off, as the placing bar's Meta.
  const placeOf = (taskId: string | null | undefined, kind: BlockKind) => {
    if (kind !== 'project') return KIND_WORD[kind];
    const projectId = data.records.tasks.find((t) => t.id === taskId)?.project_id;
    return data.records.projects.find((p) => p.id === projectId)?.title ?? KIND_WORD.project;
  };
  const when = (at: Slot) => `${dayName(at.date)}, ${slotRange(at)} (${formatMinutes(at.end - at.start)})`;
  // While moving, the block's own time is free, so the bar never says it overlaps itself.
  const movingCtx: SlotContext | null = movingBlock ? { ...model.ctx, placed: model.ctx.placed.filter((x) => x.id !== movingBlock.id) } : null;

  return (
    <div className="wide stack24 week">
      <header className="wkhead">
        <div className="wktitlerow">
          <div className="wkname">
            <h1>{props.title}</h1>
            {summary && <WeekSum numbers={n} />}
          </div>
          <div className="row wkacts">
            {isThis && !props.gated && !placing && (
              <Button ref={shiftBtn} type="button" aria-expanded={shiftOpen} onClick={() => (shiftOpen ? closeShift() : setShifting(true))}>
                Shift days
              </Button>
            )}
            {slot && (
              <Button type="button" onClick={slot.run}>
                {slot.label}
              </Button>
            )}
            {lone && (
              <Button ref={moreBtn} type="button" onClick={() => runMore(lone.id)}>
                {lone.label}
              </Button>
            )}
            {moreEntries.length > 1 && (
              <Button
                ref={moreBtn}
                variant="icon"
                icon="more"
                label="More"
                aria-haspopup="menu"
                aria-expanded={!!moreAt}
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setMoreAt({ x: r.right - 240, y: r.bottom + 8 });
                }}
              />
            )}
            {moreAt && (
              <Menu
                label="More"
                at={moreAt}
                entries={moreEntries}
                onChoose={(id) => {
                  // The confirm gives focus back to ⋯, as the item that opened it goes with the menu.
                  moreBtn.current?.focus();
                  setMoreAt(null);
                  runMore(id);
                }}
                onClose={() => {
                  setMoreAt(null);
                  moreBtn.current?.focus();
                }}
              />
            )}
          </div>
        </div>
        {/* Planning being placed goes to another week keeping its day and time, from this week to the week of its last day. */}
        <div className="wkmeta">
          <WeekArrows
            week={props.week}
            current={model.current}
            label={<span className="wkwhen">{props.label}</span>}
            after={props.planningAt && <span>{props.planningAt}</span>}
            {...(plan ? { first: model.current, last: weekStart(plan.last) } : {})}
            onWeek={(to) => props.goWeek(to, plan && planAt ? { ...planAt, date: addDays(planAt.date, diffDays(props.week, to)) } : undefined)}
          />
        </div>
      </header>
      {!placing && <ResetWeek data={data} offset={offset} asking={{ open: resetAsking, set: setResetAsking }} menu={moreBtn} />}
      {card && <PlanCard card={card} />}
      {summary &&
        model.alerts.map((a) => (
          <div key={a.title} className="warn wkalert" role="status">
            <span className="strong">{a.title}</span> {a.text}
          </div>
        ))}
      {planningFor && <PlanningTimes for={planningFor} name={planningFor === model.current ? 'this week' : 'next week'} onClose={() => setPlanningFor(null)} />}
      {checking && missed.length > 0 && <MissedSheet blocks={missed} onClose={() => setChecking(false)} />}

      {/* Each kind's time in words, with Key at its end, directly above the grid. */}
      <div className="wkbar">
        {summary && <KindWords numbers={n} />}
        <WeekKey placing={placing} />
      </div>

      {plan && planAt && (
        <PlaceBar
          title={plan.title}
          meta={`${KIND_WORD.planning} · ${when(planAt)}`}
          notes={late ? [`Plan it by ${dayName(plan.last)}.`] : slotNotes({ ...planAt, id: 'draft' }, { kind: 'project' }, model.ctx)}
          verb="Place here"
          blocked={late}
          onPlace={() => void placePlanning()}
          onCancel={cancelPlanning}
        />
      )}
      {drafted && draft && (
        <PlaceBar
          title={drafted.title}
          meta={`${cur ? cur.context : placeOf(drafted.task?.id, drafted.kind)} · ${when(draft)}`}
          notes={slotNotes({ ...draft, id: 'draft' }, drafted.work, model.ctx)}
          verb="Place here"
          onPlace={() => void place(drafted, draft)}
          onCancel={cancelPlacing}
        >
          {cur && draft.end - draft.start < cur.left && <div className="small">{formatMinutes(cur.left - (draft.end - draft.start))} more of this task stays to place</div>}
        </PlaceBar>
      )}
      {movingBlock && moving && movingCtx && (
        <PlaceBar
          title={movingBlock.title}
          meta={`${placeOf(movingBlock.task_id, movingBlock.kind)} · ${when(moving.at)}`}
          notes={slotNotes({ ...moving.at, id: movingBlock.id }, { kind: movingBlock.kind === 'one_off' ? 'one_off' : 'project' }, movingCtx)}
          verb="Move here"
          onPlace={() => void moveHere()}
          onCancel={cancelMoving}
        />
      )}

      <div className="planlay">
        <div className="planright" ref={right}>
          {ask && <PracticeAsk ask={ask} model={model} onDone={() => setAsk(null)} />}
          {split && <SplitAsk ask={split} onDone={() => setSplit(null)} />}
          {item && (
            <div className="panel stack8 wkpanel" role="group" aria-label={item.title}>
              <LaneActions
                item={item}
                canPlace={isThis}
                onPlace={(slot) => placeItem(item, slot)}
                onChoose={() => choose(item.id)}
                onSkipDay={() => {
                  setOpenItem(null);
                  void act.skipDay(item, data.week);
                }}
                onTakeOut={() => {
                  setOpenItem(null);
                  void act.takeOut(item, data.week);
                }}
                onKeep={() => void act.keep(item.carried!)}
                onDrop={() => {
                  setOpenItem(null);
                  void act.drop(item.carried!, item.task);
                }}
                onDone={() => {
                  setOpenItem(null);
                  void act.markDone(item.task!);
                }}
                onClose={() => setOpenItem(null)}
              />
            </div>
          )}
          <div className="card wkgrid">
            {/* One row: what changed since planning, then To schedule's count and its cards. Hidden while Shift days is
                open, which leaves the grid room. */}
            {offset >= 0 && !plan && (
              <section className={`tosched wkband${shiftOpen ? ' wkhidden' : ''}`} aria-label="To schedule" data-unscheduled hidden={shiftOpen}>
                {since && <SinceLine since={since} onCheckIn={() => setChecking(true)} />}
                <div className="small wkbandhead">
                  <span className="strong">To schedule</span> <span className="quiet">{model.cards.length ? laneCount(model.cards) : 'Everything this week is on the calendar.'}</span>
                </div>
                {anyDay.length > 0 && (
                  <div className="lanerow">
                    {anyDay.map((x) => (
                      <LaneCard
                        key={x.id}
                        item={x}
                        ctx={model.ctx}
                        open={openItem === x.id}
                        draggable={isThis}
                        onToggle={() => toggleItem(x.id)}
                        onPreview={(slot) => setDropAt(slot && { item: x, slot })}
                        onDrop={(slot) => placeItem(x, slot)}
                        {...(x.task ? { onBand: (date: LocalDate) => void act.giveDay(x.task!, date) } : {})}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}
            <HoldWeekGrid
              ctx={model.ctx}
              zoom={props.zoom}
              corner={<ZoomButtons zoom={props.zoom} onZoom={props.onZoom} />}
              blocks={gridBlocks}
              info={model.info}
              done={{ finished: props.finished, open: props.openDone }}
              // Read on each of the screen's ticks, so the line moves with the time.
              now={{ date: today(clock), minutes: localMinutes(clock.now(), clock.zone()) }}
              ghosts={ghosts}
              washed={[...kept, ...keeping]}
              dayNote={(date) => (keeping.includes(date) ? <span className="keptfree">Kept free</span> : kept.includes(date) ? <KeptFree date={date} week={data.week} release={!placing} /> : null)}
              editing={placing}
              lockPast={placing}
              // Hold to create: never while a block is open or being placed, or a card's suggested times are showing.
              holdOff={placing || !!pop || !!openItem}
              lane={[
                ...model.cards.flatMap((x) =>
                // The planning being placed is the block, not a card waiting above its days.
                x.dates && x.id !== props.place
                  ? [
                      {
                        id: x.id,
                        title: x.title,
                        from: x.dates.from,
                        to: x.dates.to,
                        alt: x.practice ? `${x.title}, Practice, ${laneWords(x)}, to schedule` : `${KIND_WORD[x.kind]}: ${x.title}, ${onceWhen({ type: 'once', ...x.dates })}, ${x.line} to schedule`,
                        planning: x.kind === 'planning',
                        practice: x.kind === 'practice',
                        warn: !!x.why,
                        open: openItem === x.id,
                        onToggle: () => toggleItem(x.id),
                        ...(isThis ? { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => dragCard(e, x, model.ctx, dragItem(x)) } : {}),
                      },
                    ]
                  : [],
                ),
                ...chips.map((r) => ({
                  id: r.task.id,
                  title: r.task.title,
                  from: r.from ?? r.day,
                  to: r.day,
                  alt: `${r.task.title}, ${rowWords(r, on).said}`,
                  draw: (style: CSSProperties) => (
                    <DayChip
                      row={r}
                      today={on}
                      style={style}
                      onToggle={tick}
                      {...(isThis ? { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => dragChip(e, r) } : {})}
                    />
                  ),
                })),
              ]}
              onMore={setMoreDay}
              ranges={ranges}
              onChange={onChange}
              onUnschedule={(id, date) => {
                const b = model.blocks.find((x) => x.id === id);
                const task = b?.task_id ? data.records.tasks.find((t) => t.id === b.task_id) : undefined;
                // Let go over a day's band, a task keeps that day with no time.
                if (b && date && task && task.kind !== 'planning') void act.giveDay(task, date, id);
                else if (b) void act.unschedule(id, b.title, data.week);
              }}
              onRemove={(id) => {
                const b = model.blocks.find((x) => x.id === id);
                if (b) void act.remove(id, b.title);
              }}
              {...(placing ? {} : { onMenu: openMenu })}
              onOpen={(id) => {
                const row = data.blocks.find((x) => x.id === id);
                if (id === 'draft' && drafted && draft) void place(drafted, draft);
                else if (id === PLANNING) void placePlanning();
                else if (id === MOVE) void moveHere();
                else if (row && opensPopup(row)) setPop(popFor(row));
              }}
            />
            {asking}
            {moreDay && <DaySheet day={moreDay} rows={model.days[moreDay] ?? []} today={on} onClose={() => setMoreDay(null)} />}
            {pop && <BlockPopup pop={pop} close={() => setPop(null)} section={popRow && <BlockSection block={popRow} {...popActions} />} />}
            {menuAt && menuFor?.entries && (
              <Menu
                label={menuFor.row.title ?? 'Time block'}
                entries={menuFor.entries}
                at={menuAt.at}
                onClose={closeMenu}
                onChoose={(id) => {
                  closeMenu();
                  blockMenu.act(menuFor.row, id);
                }}
              />
            )}
            {blockMenu.shown}
          </div>
        </div>
        {shiftOpen && (
          <div className="wkshiftcol">
            <ShiftDays data={data} model={model} onClose={closeShift} onDone={() => setShifting(false)} onShown={setShown} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A task, planning or a block being placed: where its block sits, what's off about that spot, and Place here, or Move
 * here for a block already on the calendar. left: a task's minutes still to place. problem: why it can't go there, in
 * place of the notes.
 */
export function Placing(props: {
  context: string;
  draft: Slot;
  work: Work;
  model: WeekProps['model'];
  left?: Minutes;
  problem?: string | undefined;
  verb?: 'Place here' | 'Move here';
  hint: string;
  onPlace(): void;
  onCancel(): void;
}) {
  const { draft, model, left } = props;
  const len = draft.end - draft.start;
  const notes = props.problem ? [props.problem] : slotNotes({ ...draft, id: 'draft' }, props.work, model.ctx);
  return (
    <div className="scheddetail stack8">
      <div className="small quiet">{props.context}</div>
      <div className="strong">
        {dayName(draft.date)}, {slotRange(draft)} ({formatMinutes(len)})
      </div>
      {left !== undefined && len < left && <div className="small">{formatMinutes(left - len)} more of this task stays to place</div>}
      {notes.map((n) => (
        <div key={n} className="small wknote">
          {n}
        </div>
      ))}
      <div className="row">
        <Button variant="primary" size="compact" type="button" disabled={!!props.problem} onClick={props.onPlace}>
          {props.verb ?? 'Place here'}
        </Button>
        <Button size="compact" type="button" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
      <p className="small quiet holdhint">{props.hint}</p>
    </div>
  );
}
