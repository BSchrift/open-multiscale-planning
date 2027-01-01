// The drawn day a block is dragged on, for Week on phone and the planning Schedule step.

import { useEffect, useState } from 'react';
import type { CSSProperties, EffectCallback, KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { formatTimeOfDay, localMinutes, today } from '../../../core/dates';
import { dragResult, DRAWN_DAY, GRID, isOpen } from '../../../core/slots';
import type { Slot, SlotContext } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useApp } from '../../app/store';
import { NowLine } from '../../components/NowLine';
import { KIND_WORD } from '../../components/blocks/describe';
import { OutcomeTag } from '../../components/blocks/Outcome';
import { blockClass, BlockMarks, blockState, LOOK } from '../../components/ds/Block';
import { Icon } from '../../components/ds/Icon';
import { clearLane, columnStyle, dayName, holdToDrag, moreInset, MORE_PX, overLane, overlapGroups, overlapNote, shownColumns, slotRange, timeDrop, useWidth } from '../../components/weekgrid';
import type { GridGhost, PlacedBlock } from '../../components/weekgrid';
import { MoreButton } from '../../components/weekgrid/MoreButton';
import { DraftBlock, HoldRing, overlapWords, useHoldToCreate } from '../../components/weekgrid/holdCreate';
import { drawnHeight, reach } from '../../components/crowd/press';
import { useLift } from '../../components/crowd/useLift';
import type { ByCard } from '../../components/crowd/useLift';
import { DraftCapture } from '../capture/DraftCapture';
import type { WeekModel } from './data';
import './week.css';

const { from: DAY_FROM, to: DAY_TO } = DRAWN_DAY;
const HOUR_PX = 48;
const overlaps = (list: readonly Slot[], date: LocalDate, start: number, end: number) => list.some((x) => x.date === date && x.start < end && start < x.end);

/**
 * A block let go at a new time, drawn there until the saved position comes back in `blocks`, so it doesn't jump back to
 * where it was while it saves. Compared by position, since callers build a new list on every render.
 */
function useLanded(blocks: readonly PlacedBlock[]) {
  const [landed, setLanded] = useState<{ id: string; slot: Slot } | null>(null);
  const placed = blocks.map((b) => `${b.id} ${b.date} ${b.start} ${b.end}`).join();
  useEffect(() => setLanded(null), [placed]);
  return [landed, setLanded] as const;
}

const fixedLook = (b: PlacedBlock, short: boolean) => blockClass(LOOK[b.kind], blockState({ result: b.result, ended: b.ended, now: b.now }), { short });

/**
 * The drawn day behind a drag: hours, closed time, calendar events, and the blocks that move. The planning Schedule
 * step also passes suggested times, which the moving and selected blocks snap to.
 */
export function DragDay(props: {
  date: LocalDate;
  ctx: SlotContext;
  info: WeekModel['info'];
  floor: number;
  blocks: PlacedBlock[];
  moving: { title: string; kind: PlacedBlock['kind']; slot: Slot } | null;
  /** A time Add suggested would give a task, drawn dashed on its day, as Add suggested's grid draws it on desktop. */
  suggested?: { title: string; kind: PlacedBlock['kind']; slot: Slot } | undefined;
  editing: boolean;
  ghosts?: readonly GridGhost[];
  /** Drawn in full rather than calm. */
  selected?: string | null;
  onMoving(slot: Slot): void;
  onDone(): void;
  /** A save that resolves to nothing has been called off or has failed, and the block goes back to where it was. */
  onChange(b: PlacedBlock, slot: Slot): unknown;
  /** A block let go over Unscheduled, which takes it off the calendar. */
  onUnschedule?(b: PlacedBlock): void;
  onOpen(id: string): void;
  /** An hour's height: Week's pinch zoom, or the usual. */
  hour?: number;
  /**
   * A press held on empty time drafts an hour there and opens Capture on it, a block waiting to be placed or not. It's off
   * while a block is held.
   */
  holdToCreate?: boolean;
  /** New task, from the caller: an hour from this minute, with Capture open on it, as a hold drafts one, hold on or off. */
  newAt?: { date: LocalDate; minute: number } | null;
  /** A new task's draft has begun, held or from newAt, as useHoldToCreate has it. */
  onDraft?: EffectCallback;
}) {
  const { date, ctx, floor, moving, ghosts = [] } = props;
  const y = (m: number) => ((m - DAY_FROM) * hour) / 60;
  const { clock, layout, platform, text } = useApp();
  const hour = props.hour ?? Math.round(HOUR_PX * text);
  const nowMin = localMinutes(clock.now(), clock.zone());
  const targets = ghosts.map((g) => ({ date: g.date, start: g.start }));
  // A dropped block stays where it landed until the saved position comes back.
  const [preview, setPreview] = useLanded(props.blocks);
  // Blocks at the same time sit side by side, laid out where they're saved, so a block being dragged keeps its column.
  const [measure, width] = useWidth<HTMLDivElement>();
  const groups = overlapGroups(props.blocks).map((group) => ({ group, shown: shownColumns(group.cols, width && (width - 4) / text, MORE_PX) }));
  const live = (b: PlacedBlock) => props.editing && b.start >= floor && !b.past;
  const bounds = { from: floor, to: DAY_TO };
  const zones: { top: number; h: number; lock?: boolean }[] = [];
  for (let m = DAY_FROM; m < DAY_TO; m += 30) {
    if (isOpen(ctx.availability, date, m, 'project')) continue;
    const last = zones[zones.length - 1];
    if (last && !last.lock && last.top + last.h === y(m)) last.h += hour / 2;
    else zones.push({ top: y(m), h: hour / 2 });
  }
  if (floor > DAY_FROM) zones.push({ top: 0, h: y(Math.min(floor, DAY_TO)), lock: true });
  const sug = props.suggested?.slot.date === date ? props.suggested : null;
  const sugH = sug ? y(sug.slot.end) - y(sug.slot.start) : 0;
  // At a time Schedule also suggests, the two sit side by side, as blocks at the same time do, so neither's words cover
  // the other's.
  const together = (g: GridGhost) => !!sug && g.date === date && g.start < sug.slot.end && sug.slot.start < g.end;
  const sugBeside = ghosts.some(together);

  // The block a hold has lifted, drawn raised until it's let go.
  const [lifted, setLifted] = useState<string | null>(null);
  const holdNew = useHoldToCreate({
    at: (_x, py) => ({ date, minute: DAY_FROM + (py * 60) / hour }),
    move: (s, _dx, dy, _el, mode = 'move') => dragResult(s, mode, 0, (dy * 60) / hour, [], bounds),
    earliest: ctx.earliest,
    off: !props.holdToCreate || !!lifted || !!preview,
    onDraft: props.onDraft,
  });
  const held = holdNew.draft?.slot.date === date ? holdNew.draft.slot : undefined;
  const newAt = props.newAt;
  useEffect(() => {
    if (newAt?.date === date) holdNew.create(date, newAt.minute);
    // Each New task is a new request; the day changing with it is part of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newAt]);
  /** What the draft would share its time with: blocks and calendar events on the day. */
  const sharing = held ? [...props.blocks, ...ctx.busy].filter((o) => o.date === date && o.start < held.end && held.start < o.end) : [];
  // Measured from the drawn track each move, so zoom and scrolling during the drag can't shift the block.
  const track = (key: string, event: ReactPointerEvent, apply: (minutes: number) => void, done?: (e: PointerEvent) => void, tap?: () => void, off?: () => void, by?: ByCard) => {
    event.preventDefault();
    event.stopPropagation();
    const block = by?.block ?? (event.currentTarget as HTMLElement);
    const day = block.closest('.day');
    const perPx = (DAY_TO - DAY_FROM) / (day?.getBoundingClientRect().height || y(DAY_TO));
    const leaving = (e: PointerEvent) => !!off && overLane(e.clientX, e.clientY);
    holdToDrag(event, {
      lift: () => {
        by?.lifted();
        setLifted(key);
      },
      drag: (_dx, dy, e) => {
        if (!leaving(e)) apply((dy + (by?.off ?? 0)) * perPx);
      },
      drop: (e) => {
        const out = leaving(e);
        clearLane();
        setLifted(null);
        if (out) {
          setPreview(null);
          off?.();
        } else done?.(e);
      },
      // A card has a press of its own.
      ...(tap && !by ? { tap: () => lift.press(block, event) || tap() } : {}),
      cancel: () => {
        clearLane();
        setLifted(null);
        setPreview(null);
      },
      ...(platform.haptic ? { haptic: platform.haptic } : {}),
    });
  };

  interface On {
    change(s: Slot): unknown;
    /** Saves on drop rather than following the finger. */
    commit?: boolean;
    open?(): void;
    enter(): void;
    unschedule?(): void;
  }
  /** What a block already on the day does. */
  const onOf = (b: PlacedBlock): On => ({
    change: (s) => props.onChange(b, s),
    commit: true,
    open: () => props.onOpen(b.id),
    enter: () => props.onOpen(b.id),
    ...(props.onUnschedule ? { unschedule: () => props.onUnschedule!(b) } : {}),
  });
  // The block being placed, or the one selected: drawn apart, and it snaps to the suggested times.
  const isChosen = (key: string) => key === 'moving' || key === props.selected;
  const dragOf = (key: string, slot: Slot, on: On) => (mode: 'move' | 'resize', by?: ByCard) => (e: ReactPointerEvent) => {
    let latest = slot;
    track(
      key,
      e,
      (minutes) => {
        latest = dragResult(slot, mode, 0, minutes, mode === 'move' && isChosen(key) ? targets : [], bounds);
        if (on.commit) setPreview({ id: key, slot: latest });
        else on.change(latest);
      },
      (dropped) => {
        if (!on.commit || (latest.start === slot.start && latest.end === slot.end)) return setPreview(null);
        const saved = timeDrop(dropped, () => on.change(latest));
        if (saved instanceof Promise) void saved.then((ok) => ok === undefined && setPreview(null));
      },
      mode === 'move' ? on.open : undefined,
      mode === 'move' ? on.unschedule : undefined,
      by,
    );
  };
  // Where short blocks are close together, a press brings up the ones it could have meant (useLift).
  const lift = useLift({
    phone: layout === 'phone',
    card: (id) => {
      const b = props.blocks.find((x) => x.id === id);
      return b && live(b) ? { id, lead: '', title: b.title, time: slotRange(b), note: b.clash ? b.note : undefined, also: `${KIND_WORD[b.kind]}.${b.note && !b.clash ? ` ${b.note}.` : ''}`, cls: blockClass(LOOK[b.kind], isChosen(id) ? 'placing' : 'planned') } : null;
    },
    open: props.onOpen,
    hold: (id, by) => {
      const b = props.blocks.find((x) => x.id === id);
      return b && dragOf(id, b, onOf(b))('move', by);
    },
  });
  // How each block is drawn: never over the one after it, and pressed from no further than halfway to its neighbours.
  const heightOf = (key: string, slot: Slot, smallest: number) => drawnHeight(slot, props.blocks.filter((b) => b.id !== key), y, smallest);
  const boxOf = (key: string, slot: Slot) => ({ top: y(slot.start), bottom: y(slot.start) + heightOf(key, slot, 24) });

  const handle = (
    key: string,
    title: string,
    kind: PlacedBlock['kind'],
    slot: Slot,
    calm: boolean,
    on: On,
    /** Its column among blocks at the same time, and those it overlaps. */
    column?: { style: CSSProperties; others: readonly PlacedBlock[] },
  ) => {
    const len = slot.end - slot.start;
    const step = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        // Held down since it chose Choose a time, it mustn't place the block too.
        if (!e.repeat) on.enter();
        return;
      }
      const delta = ({ ArrowUp: -GRID, ArrowDown: GRID } as Record<string, number>)[e.key];
      if (!delta) return;
      e.preventDefault();
      const next = dragResult(slot, e.shiftKey ? 'resize' : 'move', 0, delta, [], bounds);
      if (next.start !== slot.start || next.end !== slot.end) on.change(next);
    };
    const chosen = isChosen(key);
    const drag = dragOf(key, slot, on);
    const shown = preview?.id === key ? preview.slot : slot;
    // It floats beside what it overlaps, so nothing under it moves or hides; one in a column is beside them already.
    const beside = chosen && !column && overlaps([...props.blocks.filter((b) => b.id !== key), ...ctx.busy], date, shown.start, shown.end);
    const box = boxOf(key, shown);
    // One being placed floats over the rest, whole.
    const height = on.commit ? box.bottom - box.top : Math.max(24, y(shown.end) - y(shown.start));
    const past = on.commit && layout === 'phone' ? reach(box, props.blocks.filter((b) => b.id !== key).map((b) => boxOf(b.id, b))) : null;
    const help = on.commit ? ' Hold, then drag, or use the up and down arrow keys. Shift and arrows change its length. Enter opens its options.' : ' Hold, then drag, or use the up and down arrow keys. Shift and arrows change its length. Enter saves.';
    return (
      <div
        key={key}
        {...(on.commit ? { 'data-id': key } : {})}
        data-tour={chosen ? 'schedule-block' : undefined}
        className={`cev dragblock ${blockClass(LOOK[kind], chosen ? 'placing' : 'planned')}${calm ? ' calm' : ''}${chosen ? ' draft' : ''}${beside ? ' beside' : ''}${lifted === key ? ' lifted' : ''}${past ? ' reach' : ''}${lift.risen(key)}`}
        role="slider"
        tabIndex={0}
        aria-label={(on.commit ? title : `Time for ${title}, being placed`) + '.' + overlapNote(column?.others ?? []) + help}
        // The day runs down the screen, so the value is the time left in the day after its start: Up, and VoiceOver's
        // swipe up, raise it and move the block up. aria-valuetext says the actual time.
        aria-orientation="vertical"
        aria-valuemin={len}
        aria-valuemax={DAY_TO - floor}
        aria-valuenow={DAY_TO - shown.start}
        aria-valuetext={`${dayName(date)}, ${slotRange(shown)}`}
        style={{ top: y(shown.start), height, ...column?.style, ...(past ? { '--up': `${past.up}px`, '--down': `${past.down}px` } : {}) } as CSSProperties}
        onPointerDown={drag('move')}
        onKeyDown={step}
      >
        {/* Shown rather than said: a grip to hold it by, and the handle on its bottom edge, a whole tap target. Its name
            says the same, since a slider's insides aren't read out. */}
        <Icon name="drag" size={16} className="cevgrip" />
        <span className="cevt">{title}</span>
        {/* None on one drawn thinner than 24, whose handle would take the presses on the block before it. */}
        {height >= 24 && (
          <span className="rz" aria-hidden="true" onPointerDown={drag('resize')}>
            <i />
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="daywrap">
      <div
        ref={measure}
        className={held ? 'day dragday drafting' : 'day dragday'}
        style={{ height: y(DAY_TO), '--hour': `${hour}px` } as CSSProperties}
        data-drop-date={date}
        // Empty time is the day itself and its closed hours; a block, an event or a suggested time keeps its own press.
        onPointerDown={(e) => !(e.target as Element).closest('.cev') && holdNew.press(e)}
      >
        {zones.map((z, i) => (
          <div key={i} className={`dzone${z.lock ? ' lockz' : ''}`} style={{ top: z.top, height: z.h }} aria-hidden="true">
            {z.lock ? 'Time has passed' : ''}
          </div>
        ))}
        {Array.from({ length: (DAY_TO - DAY_FROM) / 60 }, (_, i) => DAY_FROM + i * 60).map((m) => (
          <span key={m} className="dayhr" style={{ top: y(m) }} aria-hidden="true">
            {formatTimeOfDay(m)}
          </span>
        ))}
        {/* Over closed time but before what's drawn on the day, so it passes behind events and blocks. */}
        {date === today(clock) && nowMin >= DAY_FROM && nowMin <= DAY_TO && <NowLine top={y(nowMin)} minutes={nowMin} />}
        {/* Planning is busy too, but its own block is drawn instead, so the gaps between columns stay clear. */}
        {ctx.busy
          .filter((e) => e.date === date && !props.blocks.some((b) => b.id === e.id))
          .map((e, i) => (
            <div key={`b${i}`} className={`cev ${blockClass('event', 'planned')}`} style={{ top: y(e.start), height: Math.max(13 * text, y(e.end) - y(e.start)) }}>
              {e.title || 'Busy'}
            </div>
          ))}
        {props.info
          .filter((e) => e.date === date)
          .map((e, i) => (
            <div key={`i${i}`} className={`cev ${blockClass('info', 'planned')}`} style={{ top: y(e.start), height: y(e.end) - y(e.start) }}>
              {e.title}
            </div>
          ))}
        {groups.map(({ group, shown }) => {
          const more = shown < group.cols;
          const drawn = group.items
            .filter((c) => c.col < shown)
            .map(({ item: b, col, with: others }) => {
              const column = group.cols > 1 ? { style: columnStyle(col, shown, '4px', more ? moreInset(text) : '0px'), others } : undefined;
              if (live(b)) {
                return handle(b.id, b.title, b.kind, b, b.id !== props.selected, onOf(b), column);
              }
              const h = heightOf(b.id, b, 13 * text);
              return (
                <div key={b.id} className={`cev ${fixedLook(b, h < 24 * text)}${h < 24 * text ? ' compact' : ''}`} style={{ top: y(b.start), height: h, ...column?.style }}>
                  <BlockMarks state={blockState({ result: b.result, ended: b.ended, now: b.now })} short={h < 24 * text} look={LOOK[b.kind]} />
                  <OutcomeTag result={b.result} />
                  <span className="blktitle">{b.title}</span>
                </div>
              );
            });
          if (!more) return drawn;
          return [
            ...drawn,
            <MoreButton
              key={`more${group.start}`}
              group={group}
              shown={shown}
              className="cev cevmore"
              style={{ top: y(group.start), height: Math.max(44, y(group.end) - y(group.start)), left: 'auto', right: 0, width: MORE_PX * text }}
              canOpen={live}
              onOpen={(b) => props.onOpen(b.id)}
            />,
          ];
        })}
        {ghosts
          .filter((g) => g.date === date)
          .map((g) => (
            <button
              key={`g${g.start}`}
              type="button"
              className={`cev ghost ${blockClass('project', 'suggested')}`}
              aria-label={`Suggested ${g.label}: use this time`}
              style={{ top: y(g.start), height: Math.max(28, y(g.end) - y(g.start)), ...(together(g) ? columnStyle(0, 2, '4px') : {}) }}
              onClick={g.onAccept}
            >
              <span className="cevt">Suggested {formatTimeOfDay(g.start)}</span>
            </button>
          ))}
        {sug && (
          <div
            className={`cev sugblock ${blockClass(LOOK[sug.kind], 'suggested', { short: sugH < 24 * text })}${sugH < 24 * text ? ' compact' : ''}`}
            style={{ top: y(sug.slot.start), height: Math.max(13 * text, sugH), ...(sugBeside ? columnStyle(1, 2, '4px') : {}) }}
            role="img"
            aria-label={`${sug.title}, suggested, ${slotRange(sug.slot)}`}
          >
            <span className="blktitle">{sug.title}</span>
          </div>
        )}
        {moving && handle('moving', moving.title, moving.kind, moving.slot, false, { change: props.onMoving, enter: props.onDone })}
        {held && <DraftBlock hold={holdNew} top={y(held.start)} height={y(held.end) - y(held.start)} beside={sharing.length > 0} />}
        <HoldRing ring={holdNew.ring} />
      </div>
      {lift.layer}
      {held && holdNew.draft!.open && (
        <DraftCapture layout={layout} close={holdNew.close} slot={holdNew.slot(overlapWords(held, sharing.map((o) => ({ title: o.title || 'Busy', start: o.start, end: o.end }))))} />
      )}
    </div>
  );
}
