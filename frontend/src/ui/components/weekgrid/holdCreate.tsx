// Hold to create, on every calendar: a press held still on empty time drafts an hour there, as the phone taps and a
// ring spreads from the finger, and letting go opens Capture with that time. Moving before the hold scrolls the page (a
// finger); a mouse that moves draws the draft at once instead, from the press to the pointer, on a calendar that `draws`,
// and does nothing elsewhere. Moving after the hold moves the draft, keeping its length. Each calendar draws the draft
// and the ring in its own geometry, and passes the draft's time to Capture, which can change its length and name it.
// While Capture is open beside it on desktop, the draft still moves as a block does, or from its bottom edge changes
// its length: Capture covers the page, so it passes a press on the draft back here (grab).
//
//   const hold = useHoldToCreate({ at, move, earliest, off: !!dragging, draws: true });
//   <div onPointerDown={(e) => !onABlock(e) && hold.press(e)}>{hold.draft && <div ref={hold.draftRef} … />}</div>
//   {hold.draft?.open && <DraftCapture layout={layout} close={hold.close} slot={hold.slot(overlap)} />}

import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { formatMinutes, formatTimeOfDay } from '../../../core/dates';
import { DRAWN_DAY, drawnSlot, freeSlot, holdSlot } from '../../../core/slots';
import type { HeldSlot, Slot } from '../../../core/slots';
import type { LocalDate, Minutes, TimeOfDay } from '../../../core/types';
import { useApp } from '../../app/store';
import type { CaptureSlot } from '../../screens/capture';
import { blockClass } from '../ds/Block';
import { useToast } from '../Toast';
import { DRAG_PX, edgeScroll, heldPointers, HOLD_MS, holdToDrag, SLOP_PX, swallowClick } from './drop';
import './hold.css';

/** Long enough for the ring's spread, which is twice --dur-slow. */
const RING_MS = 600;

export const PAST_TIME = 'That time has gone by. Hold on a later time.';

/** The draft a hold made, which the calendar draws while it's held and while Capture is open on it. */
export interface HeldDraft {
  slot: Slot;
  /** Where the hold moved it: past the time gone by, or back within the day. */
  moved: HeldSlot['moved'];
  /** What Capture's name field says, for the draft to show. */
  name: string;
  /** Let go, so Capture is open on it. */
  open: boolean;
  /** Just drafted, so it pops in; once moved it doesn't again. */
  fresh: boolean;
}

/** Where the ring spreads from: the press, on the screen. */
export interface HeldRing {
  x: number;
  y: number;
  key: number;
}

/**
 * The ring that spreads from the finger as a draft appears, drawn over the page at the layout's root, where the press
 * was on the screen, so it shows the same on every calendar. The page holds still while a draft is held.
 */
export function HoldRing(props: { ring: HeldRing | null }) {
  const { ring } = props;
  if (!ring) return null;
  const drawn = <span key={ring.key} className="holdring" style={{ left: ring.x, top: ring.y }} aria-hidden="true" />;
  const root = document.querySelector<HTMLElement>('[data-layout]');
  return root ? createPortal(drawn, root) : drawn;
}

/** How tall a block is drawn before a second line fits under its title: on phone the line sits under it, on desktop beside. */
export const SECOND_LINE = { phone: 40, desktop: 24 };

/**
 * The draft on a day drawn as a column of blocks, Today's timeline and Week's phone day: a block being placed, beside
 * what it overlaps, as a block that clashes is drawn. Its time goes on a second line where there's room, and before its
 * name where there isn't.
 */
export function DraftBlock(props: { hold: { draft: HeldDraft | null; draftRef: RefObject<HTMLDivElement | null> }; top: number; height: number; beside: boolean }) {
  const { layout } = useApp();
  const { draft, draftRef } = props.hold;
  if (!draft) return null;
  const { start, end } = draft.slot;
  const height = Math.max(13, props.height);
  const short = height < 24;
  const lines = height >= SECOND_LINE[layout];
  const time = `${formatTimeOfDay(start)} to ${formatTimeOfDay(end)}`;
  return (
    <div
      ref={draftRef}
      className={`cev holddraft ${blockClass('project', 'placing', { short })}${short ? ' compact' : ''}${draft.fresh ? ' pop' : ''}`}
      style={{ top: props.top, height, left: props.beside ? '50%' : '4px', right: '4px' }}
      title={time}
      aria-hidden="true"
    >
      <span className="cevt">
        <span className="blktitle">
          {lines ? '' : `${formatTimeOfDay(start)} `}
          {draft.name.trim() || 'New task'}
        </span>
      </span>
      {lines && <span className="time">{time}</span>}
    </div>
  );
}

const same = (a: Slot, b: Slot) => a.date === b.date && a.start === b.start && a.end === b.end;

/** Why the draft isn't quite where it was held, in Capture's words. */
function movedNote(draft: HeldDraft, to: TimeOfDay): string | undefined {
  const start = formatTimeOfDay(draft.slot.start);
  if (draft.moved === 'next') return `Starts at ${start}, the next quarter hour.`;
  if (draft.moved === 'end') return `Starts at ${start} to keep its hour: the calendar ends at ${formatTimeOfDay(to)}.`;
  if (draft.moved === 'short') return `Ends at ${formatTimeOfDay(to)}, where the calendar ends.`;
  return undefined;
}

/** "Overlaps Team sync prep by 15m.", for the first of these the draft overlaps. */
export function overlapWords(slot: Slot, others: readonly { title: string; start: number; end: number }[]): string | undefined {
  const o = [...others].sort((a, b) => a.start - b.start).find((x) => x.start < slot.end && slot.start < x.end);
  return o && `Overlaps ${o.title} by ${formatMinutes(Math.min(o.end, slot.end) - Math.max(o.start, slot.start))}.`;
}

export function useHoldToCreate(opts: {
  /** The day and minute at a point in the pressed element, measured from its top left, or null for none. */
  at(x: number, y: number, el: HTMLElement): { date: LocalDate; minute: number } | null;
  /**
   * Where a draft held at `from` goes once the pointer has moved by dx and dy, as a held block would, or with `resize`
   * where its end goes, as a block's bottom edge dragged; null stays put.
   */
  move(from: Slot, dx: number, dy: number, el: HTMLElement, mode?: 'move' | 'resize'): Slot | null;
  /** Now: nothing is drafted before it. */
  earliest: { date: LocalDate; minutes: TimeOfDay };
  /** Where the calendar's day ends. */
  to?: TimeOfDay;
  /** While another block is selected, being moved or being placed. */
  off?: boolean;
  /** A mouse that moves before the hold draws the draft from the press to the pointer, in the pressed element's day. */
  draws?: boolean;
  /** Held near the top or bottom of the screen, what the day is in scrolls, as on the phone's Today. */
  edges?: boolean;
}) {
  const { platform, layout } = useApp();
  const toast = useToast();
  const live = useRef(opts);
  live.current = opts;
  const [draft, setDraft] = useState<HeldDraft | null>(null);
  const [ring, setRing] = useState<HeldRing | null>(null);
  const draftRef = useRef<HTMLDivElement | null>(null);
  const drafted = useRef(false);
  drafted.current = !!draft;
  /** Ends the press under way, as a second finger does. */
  const pressing = useRef<(() => void) | null>(null);
  const to = () => live.current.to ?? DRAWN_DAY.to;

  useEffect(() => () => pressing.current?.(), []);
  useEffect(() => {
    if (!ring) return;
    const timer = setTimeout(() => setRing(null), RING_MS);
    return () => clearTimeout(timer);
  }, [ring]);
  // On phone, Capture's sheet rises from the bottom, so the draft goes up the page, above it, and below the week's top,
  // which stays stuck over Week's day and the Schedule step's.
  const open = !!draft?.open;
  useEffect(() => {
    const el = draftRef.current;
    if (!open || layout !== 'phone' || !el) return;
    const stuck = document.querySelector('.weektop')?.getBoundingClientRect().bottom ?? 0;
    // A scroll margin counts from the top of what scrolls, which in the planning flow sits under the step's bar.
    let scroller = el.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const from = Math.max(0, scroller?.getBoundingClientRect().top ?? 0);
    el.style.scrollMarginTop = `${Math.max(0, stuck - from) + 8}px`;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, [open, layout]);

  const press = (event: ReactPointerEvent<HTMLElement>) => {
    if (pressing.current) return pressing.current();
    if (event.button !== 0 || live.current.off || drafted.current) return;
    const mouse = event.pointerType === 'mouse';
    // So a mouse held still selects no text.
    if (mouse) event.preventDefault();
    const el = event.currentTarget;
    const box = el.getBoundingClientRect();
    const [x0, y0] = [event.clientX, event.clientY];
    // From the events' own times, which say when the finger moved or lifted however late a busy page hears of it.
    const pressed = event.timeStamp;
    let held: Slot | null = null;
    // A mouse drawing the draft, from the day and minute it was pressed at, read once as the calendar may redraw under it.
    let drawing = false;
    let from: { date: LocalDate; minute: number } | null = null;
    // Once held, where the day scrolls at the screen's edges, the draft keeps to the finger.
    let edges: ReturnType<typeof edgeScroll> | null = null;
    let last = { x: x0, y: y0 };
    const follow = (x: number, y: number) => {
      last = { x, y };
      const next = held && live.current.move(held, x - x0, y - y0 + (edges?.scrolled() ?? 0), el);
      if (next) setDraft((d) => d && (same(d.slot, next) ? d : { ...d, slot: next, moved: null, fresh: false }));
    };
    const draw = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      const at = from && live.current.at(x - r.left, y - r.top, el);
      held = from && at ? drawnSlot(from.date, from.minute, at.minute, live.current.earliest, to()) : null;
      const slot = held;
      setDraft((d) => (!slot ? null : d && same(d.slot, slot) ? d : { slot, moved: null, name: '', open: false, fresh: false }));
    };
    const own = (e: Event) => (e as PointerEvent).pointerId === event.pointerId;
    const lift = () => {
      clearTimeout(timer);
      const at = live.current.at(x0 - box.left, y0 - box.top, el);
      const slot = at && holdSlot(at.date, at.minute, live.current.earliest, to());
      if (!at || !slot) {
        stop();
        if (at) toast.show(PAST_TIME);
        return;
      }
      held = { date: slot.date, start: slot.start, end: slot.end };
      heldPointers.add(event.pointerId);
      setDraft({ slot: held, moved: slot.moved, name: '', open: false, fresh: true });
      setRing({ x: x0, y: y0, key: pressed });
      if (live.current.edges) edges = edgeScroll(el, () => follow(last.x, last.y));
      void platform.haptic?.();
    };
    const on: Record<string, (ev: Event) => void> = {
      pointermove: (ev) => {
        const m = ev as PointerEvent;
        if (!own(m)) return;
        if (drawing) return draw(m.clientX, m.clientY);
        if (!held) {
          // Held long enough, though a busy page ran the timer late: it drafts rather than reading as a swipe.
          if (m.timeStamp - pressed >= HOLD_MS) lift();
          else {
            const [dx, dy] = [m.clientX - x0, m.clientY - y0];
            if (mouse ? Math.hypot(dx, dy) < DRAG_PX : Math.abs(dx) <= SLOP_PX && Math.abs(dy) <= SLOP_PX) return;
            if (!mouse || !live.current.draws) return stop();
            // No hold to wait for, so no ring or tap: the draft grows under the pointer.
            clearTimeout(timer);
            drawing = true;
            from = live.current.at(x0 - box.left, y0 - box.top, el);
            return draw(m.clientX, m.clientY);
          }
          if (!held) return;
        }
        edges?.follow(m.clientY);
        follow(m.clientX, m.clientY);
      },
      pointerup: (ev) => {
        if (!own(ev)) return;
        // Let go after the hold, though the timer hasn't run yet on a busy page.
        if (!held && !drawing && ev.timeStamp - pressed >= HOLD_MS) lift();
        stop();
        if (!held) {
          if (from) toast.show(PAST_TIME);
          return;
        }
        // Letting go isn't a click on whatever is under the finger.
        swallowClick(el);
        // Focus left elsewhere, as WebKit leaves it where it was on a tap, such as on today in the phone's strip, goes:
        // Capture would give it back there as it closes, scrolling the page away from the day held on. Focus on the
        // day itself, as a press there gives it in Chromium, stays.
        const stale = document.activeElement;
        if (stale instanceof HTMLElement && !stale.contains(el)) stale.blur();
        setDraft((d) => d && { ...d, open: true });
      },
      pointercancel: (ev) => {
        if (!own(ev)) return;
        cancel();
      },
      // A second finger is a pinch.
      touchstart: (ev) => {
        if ((ev as TouchEvent).touches.length > 1) cancel();
      },
      // Once held, the page stays still under the finger and the long-press menu stays away.
      touchmove: (ev) => {
        if (held) ev.preventDefault();
      },
      contextmenu: (ev) => {
        if (held) ev.preventDefault();
      },
      keydown: (ev) => {
        if ((ev as KeyboardEvent).key === 'Escape') cancel();
      },
    };
    const stop = () => {
      clearTimeout(timer);
      edges?.stop();
      heldPointers.delete(event.pointerId);
      pressing.current = null;
      for (const [k, f] of Object.entries(on)) window.removeEventListener(k, f);
    };
    const cancel = () => {
      stop();
      if (held) setDraft(null);
    };
    pressing.current = cancel;
    for (const [k, f] of Object.entries(on)) window.addEventListener(k, f, k === 'touchmove' ? { passive: false } : undefined);
    const timer = setTimeout(lift, HOLD_MS);
  };

  /** What a press at a point on the screen does to the draft: moves it, from its bottom edge changes its length, or off it, nothing. */
  const grabAt = (x: number, y: number): 'move' | 'resize' | null => {
    const r = draftRef.current?.getBoundingClientRect();
    if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    // As tall as a block's bottom edge is drawn (.evh): a quarter of it, from 4px to 12px.
    return y >= r.bottom - Math.min(12, Math.max(4, r.height / 4)) ? 'resize' : 'move';
  };
  /** A press on the draft, as Capture passes it on: the draft moves, or changes its length, as a block does. */
  const grab = (event: ReactPointerEvent<HTMLElement>) => {
    const mode = grabAt(event.clientX, event.clientY);
    // Measured on its day as it was pressed, as a press on empty time measures it.
    const day = draftRef.current?.closest<HTMLElement>('[data-drop-date]');
    const from = draft?.slot;
    if (!mode || !day || !from) return;
    holdToDrag(event, {
      lift: () => undefined,
      drag: (dx, dy) => {
        const next = live.current.move(from, dx, dy, day, mode);
        if (next) setDraft((d) => d && (same(d.slot, next) ? d : { ...d, slot: next, moved: null, fresh: false }));
      },
      drop: () => undefined,
    });
  };

  /** What Capture is given: the draft's time, which its Time slider lengthens and its name field names. */
  const slot = (overlap?: string): CaptureSlot | undefined =>
    draft
      ? {
          slot: draft.slot,
          note: movedNote(draft, to()),
          overlap,
          onLength: (minutes: Minutes) => setDraft((d) => d && { ...d, slot: { ...d.slot, end: Math.min(to(), d.slot.start + minutes) }, moved: null, fresh: false }),
          onName: (name: string) => setDraft((d) => d && { ...d, name }),
          anchor: () => draftRef.current?.getBoundingClientRect(),
          grabAt,
          onGrab: grab,
        }
      : undefined;

  /**
   * Drafts an hour from the quarter hour of this minute and opens Capture on it, as letting go of a hold does, even while
   * a hold would draft nothing: for New task, from a menu or a button. Time gone by drafts nothing, and returns false.
   * With `until`, as free time in the phone's list gives from `minute`, the draft stays inside that time (freeSlot).
   */
  const create = (date: LocalDate, minute: number, until?: TimeOfDay) => {
    const at = until === undefined ? holdSlot(date, minute, live.current.earliest, to()) : freeSlot(date, minute, until, live.current.earliest);
    if (!at) return false;
    setDraft({ slot: { date, start: at.start, end: at.end }, moved: at.moved, name: '', open: true, fresh: true });
    return true;
  };

  return { draft, ring, draftRef, press, slot, create, close: () => setDraft(null) };
}
