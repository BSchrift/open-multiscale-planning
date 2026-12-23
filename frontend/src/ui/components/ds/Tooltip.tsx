// The one tooltip (docs/design.md): anything with data-tip shows it, and no title attribute stands in for it. It opens
// after half a second of hover, at once when the keyboard moves focus there, and never on a tap or on focus the app
// places. It stays while the pointer is on it or its control, and Esc puts it away first without moving focus (WCAG
// 1.4.13). Hidden from screen readers: its control's name already says it. A name with a tip that only repeats it, in case
// it's cut, shows it only while it is cut.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const HOVER_MS = 500;
/** Room kept between the tooltip and its control, and between it and the window's edge. */
const GAP = 4;
const EDGE = 8;
/** The keys that move focus from control to control. */
const MOVES = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

const tipOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null);

/** Whether a tip has something to add: not one whose parts, a name, its time and what's off about it, are all on show in full. */
function adds(el: HTMLElement): boolean {
  const tip = el.dataset.tip;
  if (!tip) return false;
  if (tip.split(/, |\. /).some((part) => !el.textContent?.includes(part))) return true;
  return [el, ...el.querySelectorAll<HTMLElement>('*')].some((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);
}

/** Drawn once, at the layout's root, for every data-tip on the screen. */
export function Tooltips() {
  const [on, setOn] = useState<{ el: HTMLElement; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(on);
  shown.current = on;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let keyed = false;
    const show = (el: HTMLElement) => el.isConnected && adds(el) && setOn({ el, text: el.dataset.tip! });
    const hide = () => {
      clearTimeout(timer);
      setOn(null);
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.buttons) return;
      if (box.current?.contains(event.target as Node)) return;
      const el = tipOf(event.target);
      if (el && el === shown.current?.el) return;
      hide();
      if (el) timer = setTimeout(() => show(el), HOVER_MS);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && shown.current) {
        // Esc is the tooltip's alone while it shows: nothing under it closes.
        event.preventDefault();
        event.stopImmediatePropagation();
        return hide();
      }
      // Focus that moves while one of these keys is handled was moved by it; focus set later was placed by the app.
      keyed = MOVES.has(event.key);
      if (keyed) setTimeout(() => (keyed = false));
    };
    const focus = (event: FocusEvent) => {
      const el = keyed ? tipOf(event.target) : null;
      hide();
      if (el) show(el);
    };
    window.addEventListener('keydown', key, true);
    document.addEventListener('pointerover', over);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('scroll', hide, true);
    document.documentElement.addEventListener('pointerleave', hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerover', over);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('scroll', hide, true);
      document.documentElement.removeEventListener('pointerleave', hide);
    };
  }, []);
  // Its control gone, or its words changed, as a name saved under it does.
  useEffect(() => {
    if (!on || typeof MutationObserver === 'undefined') return;
    const changed = new MutationObserver(() => {
      if (!on.el.isConnected || !on.el.dataset.tip) setOn(null);
      else if (on.el.dataset.tip !== on.text) setOn({ el: on.el, text: on.el.dataset.tip });
    });
    changed.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-tip'] });
    return () => changed.disconnect();
  }, [on]);
  // Above its control, or under it where there's no room, kept inside the window and never over the control.
  useLayoutEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const a = on.el.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    const above = a.top - GAP - t.height >= EDGE;
    el.style.top = `${above ? a.top - GAP - t.height : a.bottom + GAP}px`;
    el.style.left = `${Math.max(EDGE, Math.min(a.left + a.width / 2 - t.width / 2, window.innerWidth - t.width - EDGE))}px`;
  }, [on]);
  if (!on) return null;
  return createPortal(
    <div ref={box} className="tooltip" aria-hidden="true" data-live>
      {on.text}
    </div>,
    on.el.closest('[data-layout]') ?? document.body,
  );
}
