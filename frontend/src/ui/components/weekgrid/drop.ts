// Dragging between Unscheduled and the calendar. A drop lands on whatever carries data-drop-date: a drawn day, whose
// height runs from data-drop-from to data-drop-to in minutes (DRAWN_DAY without them). A block let go over
// data-unscheduled comes off the calendar. Week, its phone day and Today use it, and holdToDrag, the press every block
// and card that moves shares.

import type { PointerEvent as ReactPointerEvent } from 'react';
import { formatTimeOfDay, formatWeekday } from '../../../core/dates';
import { perf } from '../../../core/perf';
import { dropSlot, DRAWN_DAY } from '../../../core/slots';
import type { Slot, SlotContext } from '../../../core/slots';
import { GRAB_PX, HOLD_MS } from './holdMs';

export { GRAB_PX, HOLD_MS };
/** How far a finger can drift during a hold before it counts as a swipe instead. */
export const SLOP_PX = 8;
/** How far a mouse pressed on empty time moves before it draws a draft there instead of waiting for the hold. */
export const DRAG_PX = 6;
/**
 * The pointers whose hold has lifted something, a block, a card or a draft, until they let go. A swipe from day to day
 * leaves them be, so dragging what's held never also changes the day.
 */
export const heldPointers = new Set<number>();
/** Near the top or bottom of the screen, where the strip and tab bar sit, a dragged card scrolls the page. */
export const EDGE_PX = 120;
const SCROLL_PX = 12;

/** What scrolls under an element: its nearest scrolling ancestor, else the page. */
export function scrollerOf(el: Element): Element {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e;
  }
  return document.scrollingElement ?? document.documentElement;
}

/**
 * While something held is dragged near the top or bottom of the screen, where the strip and tab bar sit, what scrolls
 * under `el` keeps scrolling, and `scrolled` runs after each step so what's dragged follows the time under the finger.
 * Only once the pointer has left the edge it started at, so a press near the top doesn't scroll the page away as it lifts.
 */
export function edgeScroll(el: Element, scrolled: () => void) {
  const scroller = scrollerOf(el);
  const top = scroller.scrollTop;
  let y = 0;
  let armed = false;
  let raf = 0;
  const edge = () => (!armed ? 0 : y > innerHeight - EDGE_PX ? SCROLL_PX : y < EDGE_PX ? -SCROLL_PX : 0);
  const step = () => {
    raf = 0;
    const by = edge();
    if (!by) return;
    const was = scroller.scrollTop;
    scroller.scrollTop += by;
    if (scroller.scrollTop === was) return;
    scrolled();
    raf = requestAnimationFrame(step);
  };
  return {
    follow(at: number) {
      y = at;
      armed ||= at > EDGE_PX && at < innerHeight - EDGE_PX;
      if (edge() && !raf) raf = requestAnimationFrame(step);
    },
    /** How far it has scrolled since the press. */
    scrolled: () => scroller.scrollTop - top,
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

/** The drop target under a point: a day to place on, or Unscheduled. */
function under(x: number, y: number) {
  const el = document.elementFromPoint?.(x, y);
  return { day: el?.closest<HTMLElement>('[data-drop-date]') ?? null, lane: el?.closest<HTMLElement>('[data-unscheduled]') ?? null };
}

/** Where a point over a day lands, measured from the drawn day each time, so scrolling during a drag can't shift it. */
function slotAt(x: number, y: number, length: number, ctx: SlotContext, targets: readonly Slot[] = []): Slot | null {
  const { day } = under(x, y);
  if (!day) return null;
  const r = day.getBoundingClientRect();
  const from = Number(day.dataset.dropFrom ?? DRAWN_DAY.from);
  const to = Number(day.dataset.dropTo ?? DRAWN_DAY.to);
  return dropSlot(day.dataset.dropDate!, from + ((y - r.top) / (r.height || 1)) * (to - from), length, ctx, targets);
}

/** Whether a point is over Unscheduled, which lights up while something is dragged over it. */
export function overLane(x: number, y: number): boolean {
  const { lane } = under(x, y);
  for (const el of document.querySelectorAll('[data-unscheduled].drop')) if (el !== lane) el.classList.remove('drop');
  lane?.classList.add('drop');
  return !!lane;
}

/**
 * The day whose band is under a point, where a block let go keeps that day with no time, and a card is given it. Over a
 * chip that runs across days, it's the day whose column the point is in, not the chip's first.
 */
export function bandAt(x: number, y: number): string | null {
  const over = document.elementFromPoint?.(x, y)?.closest<HTMLElement>('[data-band-date]');
  if (!over) return null;
  const column = [...document.querySelectorAll<HTMLElement>('[data-band-date]')].find((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && x >= r.left && x < r.right;
  });
  return (column ?? over).dataset.bandDate ?? null;
}

export const clearLane = () => document.querySelectorAll('[data-unscheduled].drop').forEach((el) => el.classList.remove('drop'));

/**
 * The click that follows a drag isn't a tap, so it stops before the element's own handler. Called as the drag is let go:
 * the browser sends that click in the same turn as the release, however long the page then takes to draw, and the
 * listener is gone by the next turn, so a later click is a click.
 */
export function swallowClick(el: Element) {
  const swallow = (e: Event) => e.stopPropagation();
  el.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => el.removeEventListener('click', swallow, { capture: true }));
}

/**
 * A press on a block or card that moves. A click or tap opens it. A mouse drags it as soon as it has moved past a
 * click's wobble (GRAB_PX), with no hold, so a click whose hand shifts a few pixels is still a click. A finger or a pen
 * lifts it only after a hold (HOLD_MS): before that, one that moves is scrolling, so the press lets go. Once lifted, the
 * page holds still, and moving past a tap's wobble drags it: `drag` gets the pointer's distance from the press. Let go
 * after dragging, it drops; a finger let go in place is held, which opens nothing unless `held` does. Either way the
 * click that follows is swallowed.
 */
export function holdToDrag(
  event: ReactPointerEvent,
  on: {
    lift(): void;
    drag(dx: number, dy: number, e: PointerEvent): void;
    drop(e: PointerEvent): void;
    /** Let go before it lifted. An element with a click of its own leaves this out, since its click still comes. */
    tap?(): void;
    /** Lifted, then let go without dragging, or the browser took the press back. */
    cancel?(): void;
    /** Lifted, then let go without dragging, after cancel: as a phone's hold, then let go, opens a menu. */
    held?(): void;
    /** The platform's light tap, as a finger's hold lifts. */
    haptic?(): unknown;
  },
): void {
  if (event.button !== 0) return;
  const touch = event.pointerType === 'touch' || event.pointerType === 'pen';
  const mouse = event.pointerType === 'mouse';
  // A press on a block's length handle drags the block it's in, whose click comes with letting go.
  const target = (event.currentTarget as Element).closest('.cev, .ev') ?? (event.currentTarget as Element);
  const [x0, y0] = [event.clientX, event.clientY];
  const pressed = performance.now();
  let lifted = false;
  let dragged = false;
  // Marked while pressed, so it shows the press as it's held, until it lifts or the press ends sooner.
  target.toggleAttribute('data-pressing', true);
  const lift = () => {
    clearTimeout(timer);
    target.removeAttribute('data-pressing');
    lifted = true;
    heldPointers.add(event.pointerId);
    if (touch) void on.haptic?.();
    on.lift();
  };
  // Only the pointer that pressed: a mouse resting elsewhere sends moves of its own as the page changes under it.
  const own = (e: PointerEvent) => e.pointerId === event.pointerId;
  const move = (e: PointerEvent) => {
    if (!own(e)) return;
    const [dx, dy] = [e.clientX - x0, e.clientY - y0];
    const far = Math.hypot(dx, dy) >= (touch ? SLOP_PX : GRAB_PX);
    if (!lifted) {
      if (mouse) {
        if (!far) return;
        lift();
      }
      // Held long enough, though a busy page ran the timer late: it lifts rather than reading as a swipe.
      else if (performance.now() - pressed >= HOLD_MS) lift();
      else {
        if (touch && far) end();
        return;
      }
    }
    if (!dragged && !far) return;
    dragged = true;
    perf.start('drag.frame', e.timeStamp);
    on.drag(dx, dy, e);
    perf.stopAfterPaint('drag.frame');
  };
  // Once lifted, the page stays still under the finger and the long-press menu stays away.
  const still = (e: Event) => {
    if (lifted) e.preventDefault();
  };
  const up = (e: PointerEvent) => {
    if (!own(e)) return;
    end();
    if (!lifted) return on.tap?.();
    swallowClick(target);
    if (dragged) return on.drop(e);
    on.cancel?.();
    on.held?.();
  };
  const cancel = (e: PointerEvent) => {
    if (!own(e)) return;
    end();
    if (lifted) on.cancel?.();
  };
  // A second finger down means a pinch, which the press gives way to.
  const second = (e: PointerEvent) => {
    if (own(e)) return;
    end();
    if (lifted) on.cancel?.();
  };
  const end = () => {
    clearTimeout(timer);
    target.removeAttribute('data-pressing');
    heldPointers.delete(event.pointerId);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('pointerdown', second);
    window.removeEventListener('touchmove', still);
    window.removeEventListener('contextmenu', still);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('pointerdown', second);
  window.addEventListener('touchmove', still, { passive: false });
  window.addEventListener('contextmenu', still);
  // A mouse has no hold, so one held still and let go is a click however long it was held.
  const timer = mouse ? undefined : setTimeout(lift, HOLD_MS);
}

/**
 * A mouse pressed on a block and let go off it, before it has gone far enough to drag (GRAB_PX), is a click on that
 * block, where it was pressed: a hand shifts a few pixels as it clicks, and a quarter hour is drawn 7px tall. The
 * browser clicks what holds both places instead, the day, so that click is swallowed. A finger's release stays with the
 * block it pressed, and holdToDrag's `tap` has this already, for a block with no click of its own.
 */
export function clickWherePressed(event: ReactPointerEvent, block: HTMLElement): void {
  // With Control held, a Mac opens the block's menu instead of clicking it.
  if (event.button !== 0 || event.pointerType !== 'mouse' || event.ctrlKey) return;
  const { clientX, clientY, pointerId } = event;
  const far = (e: PointerEvent) => Math.hypot(e.clientX - clientX, e.clientY - clientY) >= GRAB_PX;
  const move = (e: PointerEvent) => e.pointerId === pointerId && far(e) && end();
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    end();
    if (far(e) || !(e.target instanceof Element) || block.contains(e.target)) return;
    block.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX, clientY }));
    swallowClick(document.documentElement);
  };
  const cancel = (e: PointerEvent) => e.pointerId === pointerId && end();
  const end = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

/**
 * Saves a block let go somewhere new, timed as drag.drop: from letting go until it's saved, with its toast drawn. A save
 * refused resolves to nothing and isn't timed, nor is one that asked first (BothAsk.tsx), since that's a person's time.
 */
export function timeDrop<T>(e: PointerEvent, save: () => T): T {
  perf.start('drag.drop', e.timeStamp);
  const saved = save();
  void Promise.resolve(saved).then((ok) => (ok ? perf.stopAfterPaint('drag.drop') : perf.cancel('drag.drop')));
  return saved;
}

/**
 * A copy of the card follows the pointer, saying the time it would land at; let go over a day, the item is placed
 * there. It lifts as holdToDrag has it, at once with a mouse and after a hold with a finger, so a click or tap opens it
 * and a swipe scrolls.
 */
export function dragCard(
  event: ReactPointerEvent<HTMLElement>,
  item: { length: number; offers: readonly Slot[] },
  ctx: SlotContext,
  on: {
    preview(slot: Slot | null): void;
    drop(slot: Slot): void;
    /** The platform's light tap, as a held card lifts. */
    haptic?(): unknown;
    /** As the card lifts, and as it's put down, dropped or not: a sheet it was in steps aside meanwhile. */
    lift?(): void;
    put?(): void;
    /** Let go over a day's band, on Week: it's given that day, with no time. */
    band?(date: string): void;
    /** The ghost says the hours it would take, '3pm to 3:30pm', rather than when it starts. */
    range?: boolean;
  },
) {
  const card = event.currentTarget;
  const touch = event.pointerType === 'touch' || event.pointerType === 'pen';
  const [x0, y0] = [event.clientX, event.clientY];
  let ghost: HTMLElement | null = null;
  let when: HTMLElement | null = null;
  let last: Slot | null = null;
  let band: string | null = null;
  let at = { x: x0, y: y0 };
  // Keeps scrolling while the card is held near an edge, and the time under it follows. A card in a sheet, outside what
  // scrolls, as on the phone's Today, scrolls the day it's dragged onto instead, even when the sheet scrolls its cards.
  const own = scrollerOf(card);
  const outside = own === document.scrollingElement || !own.contains(document.querySelector('[data-drop-date]'));
  const edges = edgeScroll((outside && document.querySelector('[data-drop-date]')) || card, () => ghost && follow(at.x, at.y));
  const follow = (x: number, y: number) => {
    at = { x, y };
    edges.follow(y);
    ghost!.style.left = `${x - 16}px`;
    ghost!.style.top = `${y - (touch ? 48 : 12)}px`;
    band = on.band ? bandAt(x, y) : null;
    for (const el of document.querySelectorAll<HTMLElement>('[data-band-date].drop')) el.classList.toggle('drop', el.dataset.bandDate === band);
    if (band) {
      document.querySelector(`[data-band-date="${band}"]`)?.classList.add('drop');
      if (last) on.preview(null);
      last = null;
      when!.textContent = `${formatWeekday(band)}, no set time`;
      return;
    }
    const slot = slotAt(x, y, item.length, ctx, item.offers);
    if (slot?.date !== last?.date || slot?.start !== last?.start) on.preview(slot);
    last = slot;
    when!.textContent = !slot ? '' : on.range ? `${formatTimeOfDay(slot.start)} to ${formatTimeOfDay(slot.end)}` : formatTimeOfDay(slot.start);
  };
  const put = () => {
    edges.stop();
    if (on.band) clearLane();
    ghost?.remove();
    ghost = null;
    card.classList.remove('lifted');
    on.preview(null);
    on.put?.();
  };
  holdToDrag(event, {
    lift: () => {
      ghost = card.cloneNode(true) as HTMLElement;
      ghost.classList.add('cardghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.width = `${card.getBoundingClientRect().width}px`;
      when = ghost.appendChild(document.createElement('span'));
      when.className = 'small strong ghostwhen';
      // Inside the layout, so its styles still apply.
      (card.closest('[data-layout]') ?? document.body).appendChild(ghost);
      card.classList.add('lifted');
      on.lift?.();
      follow(x0, y0);
    },
    drag: (_dx, _dy, e) => follow(e.clientX, e.clientY),
    drop: () => {
      const [slot, day] = [last, band];
      put();
      if (day) on.band!(day);
      else if (slot) on.drop(slot);
    },
    cancel: put,
    ...(on.haptic ? { haptic: on.haptic } : {}),
  });
}
