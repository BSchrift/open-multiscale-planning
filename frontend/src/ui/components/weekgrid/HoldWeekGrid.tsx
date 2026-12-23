// The week grid with hold to create, Week's and the Schedule step's. Apart from WeekGrid, which data modules import for
// its helpers, so they don't load Capture with it.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatTimeOfDay } from '../../../core/dates';
import { closestFit, DRAFT_MIN, dragResult, DRAWN_DAY, holdSlot, isPast } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useApp } from '../../app/store';
import { DraftCapture } from '../../screens/capture/DraftCapture';
import { Button } from '../ds/Button';
import { HoldRing, overlapWords, useHoldToCreate } from './holdCreate';
import { dayName } from '../blocks/describe';
import { COLUMN_GAP, hourPx, sharedWith, WeekGrid } from './WeekGrid';
import type { WeekGridProps } from './WeekGrid';

/**
 * A press held on empty time drafts an hour at the quarter hour under it, which moves with the mouse as a block does, a
 * day per column and never into time gone by, and letting go opens Capture on it. A mouse dragged on empty time draws
 * the draft instead, in the pressed day's column. The caller turns it off while a block is open, selected or being placed.
 * With newTaskMenu, a right-click on empty time, or Shift-F10 or the menu key on a day, shows Add task here whether or
 * not hold is off: it drafts the hour there, or the day's first free hour from the keys, and opens Capture on it.
 */
export function HoldWeekGrid(props: WeekGridProps & { holdOff: boolean; newTaskMenu?: boolean }) {
  const { holdOff, newTaskMenu, ...grid } = props;
  const { ctx, blocks } = grid;
  const { layout } = useApp();
  const hr = hourPx(!!grid.editing, grid.zoom);
  const hold = useHoldToCreate({
    at: (_x, py, el) => ({ date: el.dataset.dropDate!, minute: DRAWN_DAY.from + (py * 60) / hr }),
    move: (s, dx, dy, el, mode = 'move') => {
      const next = dragResult(s, mode, Math.round(dx / ((el.getBoundingClientRect().width || 100) + COLUMN_GAP)), (dy * 60) / hr, []);
      return isPast(next.date, next.start, ctx) ? null : next;
    },
    earliest: ctx.earliest,
    off: holdOff,
    draws: true,
  });
  const [menu, setMenu] = useState<{ label: string; date: LocalDate; minute: number; at: { x: number; y: number }; from: HTMLElement } | null>(null);
  const onEmptyMenu = (date: LocalDate, minute: number | null, at: { x: number; y: number }, from: HTMLElement) => {
    const start = minute ?? closestFit(date, 0, DRAFT_MIN, 'project', ctx) ?? DRAWN_DAY.from;
    const slot = holdSlot(date, start, ctx.earliest);
    if (!slot) return false;
    setMenu({ label: minute === null ? dayName(date) : `${dayName(date)}, ${formatTimeOfDay(slot.start)}`, date, minute: start, at, from });
    return true;
  };
  const held = hold.draft?.slot;
  return (
    <>
      <WeekGrid {...grid} hold={hold} {...(newTaskMenu && { onEmptyMenu })} />
      <HoldRing ring={hold.ring} />
      {menu && (
        <AddHere
          when={menu.label}
          at={menu.at}
          onAdd={() => {
            setMenu(null);
            hold.create(menu.date, menu.minute);
          }}
          onClose={() => {
            setMenu(null);
            menu.from.focus();
          }}
        />
      )}
      {held && hold.draft!.open && (
        <DraftCapture layout={layout} close={hold.close} slot={hold.slot(overlapWords(held, sharedWith(held, blocks, ctx).map((o) => ({ title: o.title || 'Busy', start: o.start, end: o.end }))))} />
      )}
    </>
  );
}

/** Room kept between the button and the window's edge. */
const EDGE = 8;

/** Add task here, the one thing empty time offers, as a button at the pointer with focus on it. Esc, Tab, a press outside or a scroll puts it away. */
function AddHere(props: { when: string; at: { x: number; y: number }; onAdd(): void; onClose(): void }) {
  const { at, onClose } = props;
  const ref = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    el.style.left = `${Math.max(EDGE, Math.min(at.x, window.innerWidth - box.width - EDGE))}px`;
    el.style.top = `${Math.max(EDGE, Math.min(at.y, window.innerHeight - box.height - EDGE))}px`;
    el.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const away = () => close.current();
    window.addEventListener('resize', away);
    // From the next frame, as the browser reports a scroll in the frame after it.
    const frame = requestAnimationFrame(() => document.addEventListener('scroll', away, true));
    return () => {
      window.removeEventListener('resize', away);
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', away, true);
    };
  }, []);
  return createPortal(
    <>
      <div
        className="menucatch"
        aria-hidden="true"
        onPointerDown={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <Button
        ref={ref}
        className="addhere"
        icon="plus"
        type="button"
        aria-label={`Add task here, ${props.when}`}
        onClick={props.onAdd}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' && e.key !== 'Tab') return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      >
        Add task here
      </Button>
    </>,
    document.querySelector('[data-layout]') ?? document.body,
  );
}
