// Small in-place editor. On desktop it hangs below its anchor: put it inside an element with position: relative,
// such as .editrow. Given a row to point at, it's beside that row instead, with an arrow, so a list's other rows stay in
// sight and in reach. On phone there's no room for either, so it's a sheet.

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { FlowFrame } from '../app/nav';
import { useApp } from '../app/store';
import { asksFirst } from './editors/useLeave';
import { Sheet } from './Sheet';
import type { Heading } from './Sheet';
import { useDialogFocus } from './useDialogFocus';

/** The gap it keeps from the window's edge. */
const EDGE = 16;

/** Closes it on a press away from it. */
function usePressAway(ref: RefObject<HTMLElement | null>, onClose: () => void, at?: HTMLElement) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // A press in a popup above it, such as a task's popup an add form opened, or on a toast's Undo, isn't a press away;
    // one in the dialog it's in, such as Process's card, is. The row it points at closes it itself.
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      const above = target.closest?.(at ? '[role="dialog"]' : '[role="dialog"][aria-modal="true"]');
      if (!ref.current?.contains(target) && !(above && !above.contains(ref.current)) && !target.closest?.('.toast') && !at?.contains(target)) close.current();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [ref, at]);
}

function Anchored(props: { label: string; onClose(): void; children: ReactNode }) {
  const leave = () => {
    if (!asksFirst(ref.current)) props.onClose();
  };
  const ref = useDialogFocus<HTMLDivElement>(leave);
  usePressAway(ref, leave);
  // The room left below it in the window, for one that must fit there, such as Pick's in the sticky This week column,
  // which the page can't scroll into view. One that doesn't fit below but fits above its anchor opens above it instead,
  // so its Save is never off the bottom of the window. Measured again as its contents grow, such as once what it edits
  // has loaded; the room is the anchor's, so opening above doesn't change it.
  // shortcut: resizing the window while it's open keeps the old room; measure on resize if someone hits that.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const anchor = el.offsetParent?.getBoundingClientRect();
      const below = Math.max(0, window.innerHeight - (anchor?.bottom ?? 0) - EDGE);
      const above = Math.max(0, (anchor?.top ?? 0) - EDGE);
      const up = el.offsetHeight > below && el.offsetHeight <= above;
      el.classList.toggle('up', up);
      el.style.setProperty('--room', `${up ? above : below}px`);
      // Moved in from a side of the page that would cut it off: hung from the end of a row in a narrow column, it can
      // reach under the sidebar.
      el.style.translate = '';
      const [box, page] = [el.getBoundingClientRect(), el.closest('.pane')?.getBoundingClientRect()];
      const [left, right] = [Math.max(0, page?.left ?? 0) + EDGE / 2, Math.min(window.innerWidth, page?.right ?? window.innerWidth) - EDGE / 2];
      const by = box.left < left ? left - box.left : Math.min(0, right - box.right);
      if (box.width && by) el.style.translate = `${by}px`;
    };
    measure();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    return () => sized?.disconnect();
  }, [ref]);
  return (
    <div ref={ref} className="panel stack8 qpop popover" role="dialog" aria-label={props.label} tabIndex={-1}>
      {props.children}
    </div>
  );
}

/** The arrow's height, past the popover's edge, and how near a corner of it the arrow's middle comes. */
const ARROW = 8;
const CORNER = 20;

function Pointing(props: { label: string; at: HTMLElement; onClose(): void; children: ReactNode }) {
  const { at } = props;
  const leave = () => {
    if (!asksFirst(ref.current)) props.onClose();
  };
  const ref = useDialogFocus<HTMLDivElement>(leave);
  usePressAway(ref, leave, at);
  const flow = useContext(FlowFrame);
  // At the top of the flow's screen, or the layout's, as a Sheet is, so no sticky column or scrolling list holds it.
  const [root] = useState(() => (flow?.current?.firstElementChild ?? document.querySelector('[data-layout]') ?? document.body) as HTMLElement);
  // Kept by its row frame by frame, as an InfoTip is by its button: a scroll, the window or its own contents can move it.
  useLayoutEffect(() => {
    const el = ref.current!;
    const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(x, high));
    const drawn: Record<string, string> = {};
    const set = (name: string, value: string) => {
      if (drawn[name] !== value) el.style.setProperty(name, (drawn[name] = value));
    };
    let frame = 0;
    const place = () => {
      const row = at.getBoundingClientRect();
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      const [right, bottom] = [window.innerWidth - EDGE, window.innerHeight - EDGE];
      const beside = row.left - ARROW - w >= EDGE ? 'left' : row.right + ARROW + w <= right ? 'right' : null;
      const side = beside ?? (row.bottom + ARROW + h <= bottom || row.top - EDGE < bottom - row.bottom ? 'below' : 'above');
      const middle = row.top + row.height / 2;
      const left = side === 'left' ? row.left - ARROW - w : side === 'right' ? row.right + ARROW : clamp(row.left, EDGE, right - w);
      // Beside its row, the arrow is by its title, unless the window's foot is nearer.
      const top = beside ? clamp(middle - CORNER, EDGE, bottom - h) : side === 'below' ? row.bottom + ARROW : row.top - ARROW - h;
      set('left', `${Math.round(left)}px`);
      set('top', `${Math.round(top)}px`);
      set('--room', `${Math.round(beside ? bottom - EDGE : side === 'below' ? bottom - row.bottom - ARROW : row.top - ARROW - EDGE)}px`);
      set('--point', `${Math.round(beside ? clamp(middle - top, CORNER, h - CORNER) : CORNER)}px`);
      if (el.dataset.side !== side) el.dataset.side = side;
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [ref, at]);
  return createPortal(
    <div ref={ref} className="pointpop" role="dialog" aria-label={props.label} tabIndex={-1}>
      <span className="pointarrow" aria-hidden="true" />
      <div className="pointin stack8">{props.children}</div>
    </div>,
    root,
  );
}

export function Popover(props: Partial<Heading> & {
  /** Its name, and the phone's heading unless `title` says it another way. On desktop only a `title` is drawn. */
  label: string;
  /** The row it's about, which its arrow points at; without one it hangs below what it's in. */
  at?: HTMLElement | null;
  onClose(): void;
  children: ReactNode;
}) {
  const { layout } = useApp();
  if (layout === 'phone') {
    return (
      <Sheet label={props.label} title={props.title} under={props.under} headRef={props.headRef} onClose={props.onClose}>
        {props.children}
      </Sheet>
    );
  }
  const body = (
    <>
      {props.title && (
        <div>
          <h2>{props.title}</h2>
          {props.under}
        </div>
      )}
      {props.children}
    </>
  );
  return props.at ? (
    <Pointing label={props.label} at={props.at} onClose={props.onClose}>
      {body}
    </Pointing>
  ) : (
    <Anchored label={props.label} onClose={props.onClose}>
      {body}
    </Anchored>
  );
}
