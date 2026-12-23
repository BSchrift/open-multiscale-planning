// The one tooltip (docs/design.md), on the toast's inverse look: ink with card-coloured words at Caption size. It shows
// after half a second under the pointer and at once on keyboard focus, never on a tap; stays while the pointer is over
// it; and Esc hides it first, before anything it's in (WCAG 1.4.13). Button draws it from an icon button's label, where
// it repeats the name and says nothing more to a screen reader; Tooltip wraps anything else, such as a name cut short,
// and adds its words to its trigger's description. No title attribute, and no stylesheet's content, stands in for it.

import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, PointerEvent, ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** How long the pointer rests before it shows. */
export const TIP_MS = 500;
/** Time to cross the gap from the trigger to the tooltip. */
const GRACE_MS = 100;
/** The gap from its trigger, and from the window's edge. */
const GAP = 4;

/** Drawn at the layout's root, so nothing that scrolls or clips can cut it: over its trigger, or under it with no room above. */
function Tip(props: { id: string; text: string; by: Element; described: boolean; onEnter(): void; onLeave(): void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { by, text } = props;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const at = by.getBoundingClientRect();
    const over = at.top - el.offsetHeight - GAP;
    el.style.top = `${over >= GAP ? over : at.bottom + GAP}px`;
    el.style.left = `${Math.max(GAP, Math.min(window.innerWidth - el.offsetWidth - GAP, at.left + (at.width - el.offsetWidth) / 2))}px`;
  }, [by, text]);
  return (
    <span
      ref={ref}
      id={props.id}
      role={props.described ? 'tooltip' : undefined}
      aria-hidden={props.described ? undefined : true}
      className="tooltip"
      onPointerEnter={props.onEnter}
      onPointerLeave={props.onLeave}
      // React sends its events on to the trigger's row, which would open.
      onClick={(event) => event.stopPropagation()}
    >
      {text}
    </span>
  );
}

/** What a trigger spreads on itself, and the tooltip to draw beside it. With no text, nothing. */
export function useTooltip(text: string | undefined, described = false): { on: object; tip: ReactNode; id: string | undefined } {
  const id = useId();
  const [by, setBy] = useState<Element | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wait = (then: () => void, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(then, ms);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setBy(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // Its trigger moved under it, or went: a tooltip left behind would name nothing.
  useEffect(() => {
    if (!by) return;
    document.addEventListener('scroll', hide, true);
    return () => document.removeEventListener('scroll', hide, true);
  }, [by]);
  if (!text) return { on: {}, tip: null, id: undefined };
  const leave = () => wait(() => setBy(null), GRACE_MS);
  return {
    id: described ? id : undefined,
    on: {
      onPointerEnter: (event: PointerEvent) => {
        const el = event.currentTarget;
        if (event.pointerType !== 'touch') wait(() => setBy(el), TIP_MS);
      },
      onPointerLeave: leave,
      // A press is the action itself: nothing left to name.
      onPointerDown: hide,
      onFocus: (event: FocusEvent) => event.currentTarget.matches(':focus-visible') && setBy(event.currentTarget),
      onBlur: hide,
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || !by) return;
        // Only the tooltip goes: a sheet it's in stays open.
        event.stopPropagation();
        hide();
      },
    },
    tip:
      by && by.isConnected
        ? createPortal(
            <Tip id={id} text={text} by={by} described={described} onEnter={() => clearTimeout(timer.current)} onLeave={leave} />,
            by.closest('[data-layout]') ?? document.body,
          )
        : null,
  };
}

/**
 * A tooltip for anything that isn't an icon button: its words join the trigger's description while it shows, unless the
 * trigger's own name already says them (`named`). The trigger keeps its own handlers.
 */
export function Tooltip(props: { text: string; named?: boolean; children: ReactElement<{ 'aria-describedby'?: string }> }) {
  const { on, tip, id } = useTooltip(props.text, !props.named);
  const own = props.children.props as Record<string, unknown>;
  const both = Object.fromEntries(
    Object.entries(on).map(([name, run]) => [
      name,
      (event: unknown) => {
        (own[name] as ((event: unknown) => void) | undefined)?.(event);
        (run as (event: unknown) => void)(event);
      },
    ]),
  );
  return (
    <>
      {cloneElement(props.children, { ...both, ...(tip && id ? { 'aria-describedby': id } : {}) } as object)}
      {tip}
    </>
  );
}
