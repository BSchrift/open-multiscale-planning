// Week on desktop: the header with week arrows, how the week's time is used, and the grid with Unscheduled above
// it. Its rows drag onto a day, and a session's chip opens its suggested times. A block opens its popup, its task's, practice's or
// planning's, with the block's section at its top. A planned week's plan changes in planning, opened on Schedule. One
// thing at a time waits on the grid to drag, resize or move with the keys, with Place here or Move here above it: a
// task from Find a time, a card's Choose a time, a block's Move… Choose a time, or planning from Choose another time,
// which the week arrows carry to another week. Zoom out and Zoom in above the grid step its hours as Today's calendar
// does.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { addDays, addWeeks, diffDays, formatMinutes, formatTimeOfDay, localMinutes, today, weekStart } from '../../../core/dates';
import { inputNow, perf } from '../../../core/perf';
import { FIRST_BLOCK_MIN } from '../../../core/plan';
import { defaultSlot, DRAWN_DAY, GRID, otherOffers, slotNotes } from '../../../core/slots';
import type { Slot, Work } from '../../../core/slots';
import { isRepeating, onceWhen } from '../../../core/schedule';
import type { Minutes } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { opensPopup, popFor } from '../../components/blocks/BlockName';
import type { PopFor } from '../../components/blocks/BlockName';
import { BlockSection } from '../../components/blocks/BlockSection';
import { PlanCard } from '../../components/planning/PlanCard';
import { PlanningTimes } from '../../components/planning/PlanningTimes';
import { cardWeek, planCard, planningWeekOf } from '../../../core/planning';
import type { PlanCardInput } from '../../../core/planning';
import { isTaskBlock, KIND_WORD } from '../../components/blocks/describe';
import { usePlanningActions } from '../../components/planning/usePlanning';
import { TimeUse } from '../../components/week/TimeUse';
import { SinceLine } from '../../components/planning/SincePlanned';
import { MissedSheet } from '../../components/blocks/MissedSheet';
import { missedBlocks } from '../../../core/reminders';
import { sincePlanned } from '../../../core/queue';
import { dayName, dragCard, slotRange } from '../../components/weekgrid';
import { HoldWeekGrid } from '../../components/weekgrid/HoldWeekGrid';
import type { GridBlock, GridGhost } from '../../components/weekgrid';
import { landOn, noDayRows, rowItem } from './data';
import type { LaneItem, Placeable } from './data';
import { canSchedule, LaneActions, laneCount, laneShown, sessionWords } from './lane';
import { calendarCounts } from '../../components/blocks/BlockTags';
import { useCalendarTags } from '../../components/blocks/useCalendarTags';
import { nothingTagged, TagFilter } from '../../components/ds/TagFilter';
import { matchesFilter, tagsOf } from '../../../core/tags';
import type { WeekProps } from './index';
import { useWeekActions } from './useWeekActions';
import { Unscheduled, useDayTimes } from '../today/Unscheduled';
import { WeekArrows } from '../../components/WeekArrows';
import { PracticeAsk } from './parts';
import { ResetWeek, resetShown } from './reset';
import { KeptFree, ShiftDays } from './shift';
import type { ShiftShown } from './shift';
import { Menu } from '../../components/Menu';
import { useLanding } from './landing';
import { shortened, SplitAsk } from '../../components/editors/SplitAsk';
import type { Shortened } from '../../components/editors/SplitAsk';
import { BlockPopup } from '../practice';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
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

/** The grid's ids for the planning block being placed and a block being moved. */
const PLANNING = 'planning';
const MOVE = 'move';

export function DesktopWeek(props: WeekProps & { cardInput: PlanCardInput; zoom: number; onZoom(zoom: number): void }) {
  const { data, model, offset, cardInput } = props;
  const { clock, platform } = useApp();
  const nav = useNav();
  const act = useWeekActions();
  const planning = usePlanningActions();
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
    const el = focusMove.current && right.current?.querySelector<HTMLElement>(`[data-id="${MOVE}"], [data-id="draft"]`);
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
  // The day chosen for it with Choose a time, where its block waits.
  const [chosenDay, setChosenDay] = useState(props.placeDay);
  const [ask, setAsk] = useState<{ blockId: string; wasMin: Minutes } | null>(null);
  // Landing on placed blocks asks first: keep both, replace them, or leave it.
  const { landing, takeOff, asking } = useLanding(model.blocks, data.week);
  const tagUi = useCalendarTags(data.settings);
  const cal = tagUi.cal;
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
    // Its place param chose it, which would draft it again from Unscheduled once an Undo puts it back there.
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
    const { earliest } = model.ctx;
    const onDay = (at: Slot | null, kind: Work['kind']) =>
      at && chosenDay && chosenDay !== at.date ? landOn(chosenDay, at, kind, model.ctx, chosenDay === earliest.date ? Math.ceil(earliest.minutes / GRID) * GRID : DRAWN_DAY.from) : at;
    if (cur) setDraft((d) => d ?? onDay(defaultSlot(Math.min(cur.left, FIRST_BLOCK_MIN), cur.work, model.ctx), cur.work.kind));
    else if (curCard) setDraft((d) => d ?? onDay(first ? { date: first.date, start: first.start, end: first.end } : defaultSlot(curCard.length, curCard.work, model.ctx), curCard.work.kind));
    else setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafted?.id, chosenDay]);

  const choose = (id: string | null, day?: LocalDate) => {
    setChosenDay(day);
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
  const moveHere = async () => {
    if (!moving || !movingBlock || !(await saveMove(movingBlock, moving.at))) return;
    setMoving(null);
    props.donePlacing();
  };
  const startMoving = (b: (typeof model.blocks)[number]) => {
    choose(null);
    focusMove.current = true;
    setMoving({ id: b.id, at: { date: b.date, start: b.start, end: b.end } });
  };
  const place = async (what: Placeable, slot: Slot) => {
    const { go, off } = await landing(what.title, slot);
    if (go && (await act.place(what, slot))) {
      takeOff(off);
      choose(null);
      props.donePlacing();
    }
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
    setOpenItem(openItem === id ? null : id);
  };
  // A chip dragged onto a day's hours is placed there as Unscheduled's rows are; onto another day's band, it's given that
  // day. A repeat's days are its schedule's, so a band takes neither its chip nor its row: a day would replace the repeat.
  const dragChip = (e: ReactPointerEvent<HTMLElement>, row: DayListRow) => {
    if ((e.target as HTMLElement).closest('input')) return;
    const item = model.itemFor(row.task);
    dragCard(e, item, model.ctx, {
      ...dragItem(item),
      ...(isRepeating(row.task)
        ? {}
        : {
            band: (date: LocalDate) => {
              if (date !== row.day) void act.giveDay(row.task, date);
            },
          }),
    });
  };
  const dragRow = (e: ReactPointerEvent<HTMLElement>, item: LaneItem) => {
    const { task } = item;
    if ((e.target as HTMLElement).closest('input')) return;
    dragCard(e, item, model.ctx, { ...dragItem(item), ...(task && !isRepeating(task) ? { band: (date: LocalDate) => void act.giveDay(task, date) } : {}) });
  };
  const dragItem = (item: LaneItem) => ({ preview: (slot: Slot | null) => setDropAt(slot && { item, slot }), drop: (slot: Slot) => placeItem(item, slot), haptic: platform.haptic });

  const taskTags = new Map(data.records.tasks.map((t) => [t.id, tagsOf(t.tags)]));
  const tagsOfBlock = (b: { task_id: string | null }) => taskTags.get(b.task_id ?? '') ?? [];
  // One thing is placed or moved at a time, and the rest of the week holds still meanwhile.
  const placing = !!plan || !!drafted || !!movingBlock;
  const shiftOpen = shifting && isThis && !placing && !props.planning;
  // The card to plan, over this week or the week it plans.
  const card = !placing && !props.planning && (offset === 0 || data.week === cardWeek(clock)) ? planCard(cardInput, clock) : null;
  // While Shift days is open, what it would move is drawn dashed where it would go, and what leaves its days isn't drawn.
  const preview = shiftOpen ? shown?.preview : undefined;
  const leaving = new Set(preview ? [...preview.moves, ...preview.stuck].map((x) => x.block.id).concat(preview.sessions.map((s) => s.id)) : []);
  const gridBlocks: GridBlock[] = [
    ...model.blocks.flatMap((b) => (b.id === movingBlock?.id || leaving.has(b.id) ? [] : [{ ...b, ...(placing ? { fixed: true } : { popup: true }), tags: tagsOfBlock(b) }])),
    ...(preview?.moves ?? []).flatMap((m) => {
      const b = model.blocks.find((x) => x.id === m.block.id);
      return b ? [{ ...b, ...m.to, moving: true, fixed: true, tags: tagsOfBlock(b) }] : [];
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
                    setPop(null);
                    startMoving(popPlaced);
                  },
                },
              }
            : {}),
        }
      : {};
  // Unscheduled shows only the rows with the filter's tags, and counts what shows.
  const cards = laneShown(model.cards, cal);
  const anyDay = cards.filter((x) => !x.dates);
  const events = model.ctx.busy.filter((e) => !model.blocks.some((b) => b.id === e.id)).length + model.info.length;
  const counts = calendarCounts(model.blocks.map(tagsOfBlock), events, model.cards.map((x) => tagsOf(x.task?.tags)), tagUi.filter);
  const slotted = tagUi.known.length > 0 || !!tagUi.filter;
  // Another week's work is placed through Schedule.
  const times = useDayTimes(isThis ? anyDay : [], model.ctx, null);
  const lane = useRef<HTMLElement>(null);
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
  // Each day's time ranges, as rails across their hours; a row whose first half hour a block shares keeps to the rail's
  // side.
  const ranges = [0, 1, 2, 3, 4, 5, 6].flatMap((n) => {
    const date = addDays(data.week, n);
    return rangesOn(data.records.tasks, date, clock).map((r) => {
      const [start, end] = [r.between.from ?? DRAWN_DAY.from, r.between.to ?? DRAWN_DAY.to];
      const beside = model.blocks.some((b) => b.date === date && b.start < start + 30 && start < b.end);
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
  // Each task given a day once, across a run's days, after planning's and practices' cards, with the filter's tags.
  const seen = new Set<string>();
  const chips = Object.values(model.days)
    .flat()
    .filter((r) => !seen.has(r.task.id) && !!seen.add(r.task.id))
    .filter((r) => matchesFilter(tagsOf(r.task.tags), tagUi.filter));

  return (
    <div className="wide stack24 week">
      <div className="between">
        <div className="row wkhead">
          {/* Planning being placed goes to another week keeping its day and time, from this week to the week of its last day. */}
          <WeekArrows
            week={props.week}
            current={model.current}
            {...(plan ? { first: model.current, last: weekStart(plan.last) } : {})}
            onWeek={(to) => props.goWeek(to, plan && planAt ? { ...planAt, date: addDays(planAt.date, diffDays(props.week, to)) } : undefined)}
          />
          <div>
            <div className="date">{props.label}</div>
            {props.planningAt && <div className="small quiet">{props.planningAt}</div>}
            <div className="wktitle">
              <h1 aria-describedby={slotted ? tagUi.statusId : undefined}>{props.title}</h1>
              <TagFilter
                filter={tagUi.filter}
                onChange={tagUi.setFilter}
                known={tagUi.known}
                {...counts}
                unit="blocks"
                colourOf={cal.colourOf}
                phone={false}
                statusId={tagUi.statusId}
                notice={tagUi.notice}
              />
            </div>
          </div>
        </div>
        <div className="row">
          {offset <= 0 && !placing && (
            <Button type="button" onClick={() => nav.go('analytics', { week: data.week })}>
              See this week's analytics
            </Button>
          )}
          {/* A planned week changes in planning, on Schedule, which places nothing for planning itself. */}
          {isThis && model.thisPlanned && !placing && (
            <Button type="button" onClick={() => nav.openFlow('planning', { week: data.week, step: 'schedule' })}>
              Change this week's plan
            </Button>
          )}
          {isThis && !props.gated && !placing && (
            <Button ref={shiftBtn} type="button" aria-expanded={shiftOpen} onClick={() => (shiftOpen ? closeShift() : setShifting(true))}>
              Shift days
            </Button>
          )}
          {/* On next week it plans next week, even with this week's plan left part-way, which waits as it was. */}
          {/* The card's Start planning stands in for it, except while its planning is set for later. */}
          {(offset === 0 || offset === 1) && (!card || card.state === 'set') && !placing && (
            <Button type="button" onClick={() => void planning.start(isThis && !model.thisPlanned ? model.current : addWeeks(model.current, 1))}>
              {model.thisPlanned ? 'Plan next week' : 'Start planning'}
            </Button>
          )}
          {/* Last, in ⋯: Reset takes the plan out, after asking. */}
          {!placing && resetShown(data, offset, clock.now()) && (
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
              entries={[{ id: 'reset', label: `Reset ${offset === 0 ? 'this' : 'next'} week's plan`, icon: 'undo' }]}
              onChoose={() => {
                // The confirm gives focus back to ⋯, as the item that opened it goes with the menu.
                moreBtn.current?.focus();
                setMoreAt(null);
                setResetAsking(true);
              }}
              onClose={() => {
                setMoreAt(null);
                moreBtn.current?.focus();
              }}
            />
          )}
          {!placing && <ResetWeek data={data} offset={offset} asking={{ open: resetAsking, set: setResetAsking }} menu={moreBtn} />}
        </div>
      </div>
      {card && <PlanCard card={card} />}
      {planningFor && <PlanningTimes for={planningFor} name={planningFor === model.current ? 'this week' : 'next week'} onClose={() => setPlanningFor(null)} />}
      {offset < 0 && <p className="small quiet">Past weeks can be viewed but not changed.</p>}

      {/* A week gone by has no time ahead to count: its analytics say what happened. */}
      {!placing && offset >= 0 && <TimeUse numbers={model.numbers} alerts={model.alerts} foot={since && <SinceLine since={since} onCheckIn={() => setChecking(true)} />} />}
      {checking && missed.length > 0 && <MissedSheet blocks={missed} onClose={() => setChecking(false)} />}

      <div className="planlay">
        <div className="planright" ref={right}>
          {plan && planAt && (
            <div className="panel wkpanel" role="group" aria-label={`Placing ${plan.title}`}>
              <Placing
                context={plan.title}
                draft={planAt}
                work={{ kind: 'project' }}
                model={model}
                problem={late ? `Too late: plan it by ${dayName(plan.last)}.` : undefined}
                hint="Hold the block, then drag it anywhere, or use the arrow keys and Enter. The week arrows take it to another week. Hold its bottom edge and drag to change its length."
                onPlace={() => void placePlanning()}
                onCancel={cancelPlanning}
              />
            </div>
          )}
          {drafted && draft && (
            <div className="panel wkpanel" role="group" aria-label={`Placing ${drafted.title}`}>
              <Placing
                context={cur ? cur.context : drafted.title}
                draft={draft}
                work={drafted.work}
                model={model}
                {...(cur ? { left: cur.left } : {})}
                hint="Hold the block, then drag it anywhere, or click a suggested time. Hold its bottom edge and drag to change the time."
                onPlace={() => void place(drafted, draft)}
                onCancel={() => {
                  choose(null);
                  props.donePlacing();
                }}
              />
            </div>
          )}
          {movingBlock && moving && (
            <div className="panel wkpanel" role="group" aria-label={`Placing ${movingBlock.title}`}>
              <Placing
                context={movingBlock.title}
                draft={moving.at}
                work={{ kind: movingBlock.kind === 'one_off' ? 'one_off' : 'project' }}
                model={model}
                verb="Move here"
                hint="Hold the block, then drag it anywhere, or use the arrow keys and Enter. Hold its bottom edge and drag to change its length."
                onPlace={() => void moveHere()}
                onCancel={() => {
                  setMoving(null);
                  props.donePlacing();
                }}
              />
            </div>
          )}
          {ask && <PracticeAsk ask={ask} model={model} onDone={() => setAsk(null)} />}
          {split && <SplitAsk ask={split} onDone={() => setSplit(null)} />}
          <Fold open={!!item}>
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
                  onClose={() => setOpenItem(null)}
                />
              </div>
            )}
          </Fold>
          <div className="card wkgrid">
            {offset >= 0 && !plan && (
              <section ref={lane} className="tosched stack8" aria-label="Unscheduled" tabIndex={-1} data-unscheduled>
                <div className="between">
                  <div className="small">
                    <span className="strong">Unscheduled</span>{' '}
                    <span className="quiet">{cards.length ? laneCount(cards) : model.cards.length && tagUi.filter ? nothingTagged('Unscheduled', tagUi.filter) : 'Everything this week is on the calendar.'}</span>
                  </div>
                  {canSchedule(model.cards) && (
                    <Button size="compact" type="button" onClick={() => nav.openFlow('planning', { week: data.week, step: 'schedule' })}>
                      Schedule one at a time
                    </Button>
                  )}
                </div>
                <Unscheduled
                  items={anyDay}
                  blocks={[...data.blocks, ...data.ahead]}
                  week={data.week}
                  day={null}
                  today={on}
                  times={times}
                  head={lane}
                  tags={cal}
                  columns
                  onChoose={(x, to) => {
                    choose(x.id, to);
                    focusMove.current = true;
                  }}
                  onSession={(x) => toggleItem(x.id)}
                  {...(isThis ? { press: dragRow } : {})}
                />
              </section>
            )}
            {/* Above the grid's right corner, as Today's are above its calendar, so they never cover a block. */}
            <div className="wkzoom">
              <ZoomButtons zoom={props.zoom} onZoom={props.onZoom} />
            </div>
            <HoldWeekGrid
              ctx={model.ctx}
              zoom={props.zoom}
              blocks={gridBlocks}
              tags={cal}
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
                ...cards.flatMap((x) =>
                // The planning being placed is the block, not a card waiting above its days.
                x.dates && x.id !== props.place
                  ? [
                      {
                        id: x.id,
                        title: x.title,
                        from: x.dates.from,
                        to: x.dates.to,
                        alt: x.practice ? `${x.title}, Practice, ${sessionWords(x)}, unscheduled` : `${KIND_WORD[x.kind]}: ${x.title}, ${onceWhen({ type: 'once', ...x.dates })}, ${x.line} unscheduled`,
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
              onOpen={(id) => {
                const row = data.blocks.find((x) => x.id === id);
                if (id === 'draft' && drafted && draft) void place(drafted, draft);
                else if (id === PLANNING) void placePlanning();
                else if (id === MOVE) void moveHere();
                else if (row && opensPopup(row)) {
                  const opens = popFor(row);
                  if ('task' in opens) perf.start('popup.open', inputNow());
                  setPop(opens);
                }
              }}
            />
            {asking}
            {moreDay && (
              <DaySheet
                day={moreDay}
                rows={model.days[moreDay] ?? []}
                noDay={noDayRows(model.noDay, [...data.blocks, ...data.ahead], moreDay)}
                today={on}
                onClose={() => setMoreDay(null)}
              />
            )}
            {pop && <BlockPopup pop={pop} close={() => setPop(null)} section={popRow && <BlockSection block={popRow} {...popActions} />} />}
            {!placing && (
              <div className="legend wklegend">
                <span>
                  <i className="blk k-project" />
                  Project
                </span>
                <span>
                  <i className="blk k-practice" />
                  Practice
                </span>
                <span>
                  <i className="blk k-oneoff" />
                  One offs
                </span>
                <span>
                  <i className="blk k-event" />
                  Calendar event
                </span>
                <span>
                  <i className="keyinfo" />
                  Information only
                </span>
                <span>
                  <i className="keyclosed" />
                  Unavailable
                </span>
                <span>
                  <i className="blk k-inbox" />
                  Inbox
                </span>
                <span>
                  <i className="keyrange" />
                  Time range
                </span>
              </div>
            )}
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
      <div className="strong">{`${dayName(draft.date)}, ${slotRange(draft)} (${formatMinutes(len)})`}</div>
      {left !== undefined && len < left && <div className="small">{`${formatMinutes(left - len)} more of this task stays to place`}</div>}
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
