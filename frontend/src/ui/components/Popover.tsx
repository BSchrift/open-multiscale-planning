// Small in-place editor. On desktop it hangs below its anchor: put it inside an element with position: relative,
// such as .editrow. On phone there's no room for that, so it's a sheet.

import { useEffect, useLayoutEffect } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../app/store';
import { Sheet } from './Sheet';
import { useDialogFocus } from './useDialogFocus';

/** The gap it keeps from the window's edge. */
const EDGE = 16;

function Anchored(props: { label: string; title?: string; onClose(): void; footer?: ReactNode; children: ReactNode }) {
  // A popover, not a layer: the page beside it stays live.
  const ref = useDialogFocus<HTMLDivElement>(props.onClose, { layer: false });
  const { onClose } = props;
  useEffect(() => {
    // A press in a popup above it, such as a task's popup an add form opened, or on a toast's Undo, isn't a press away;
    // one in the dialog it's in, such as Process's card, is.
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      const above = target.closest?.('[data-layer]');
      if (!ref.current?.contains(target) && !(above && !above.contains(ref.current)) && !target.closest?.('.toast')) onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [ref, onClose]);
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
    };
    measure();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    return () => sized?.disconnect();
  }, [ref]);
  return (
    <div ref={ref} className="panel stack8 qpop popover" role="dialog" aria-label={props.label} tabIndex={-1}>
      {props.title && <h2>{props.title}</h2>}
      {props.children}
      {props.footer && <div className="popfoot">{props.footer}</div>}
    </div>
  );
}

/** title: its heading, which on phone is the sheet's head. footer: its buttons, pinned at the sheet's foot on phone. */
export function Popover(props: { label: string; title?: string; onClose(): void; footer?: ReactNode; children: ReactNode }) {
  const { layout } = useApp();
  if (layout === 'phone') {
    return (
      <Sheet label={props.label} {...(props.title ? { title: props.title } : {})} onClose={props.onClose} footer={props.footer}>
        {props.children}
      </Sheet>
    );
  }
  return <Anchored {...props} />;
}
