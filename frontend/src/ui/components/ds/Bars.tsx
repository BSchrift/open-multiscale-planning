// The bars that hold a view's buttons and pinned heads (docs/design.md): ActionBar, the one row of quiet, secondary and
// primary buttons every sheet, popup, flow and form ends with, and PinnedBar, a head or foot that stays in view while
// its scroller moves under it, for as long as it fits the pinned budget.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLargeText } from '../../app/largeText';

/**
 * A view's buttons: quiet first, then secondary, then the one primary at the end. At an accessibility text size they
 * stack full width with the primary first, in the DOM rather than by CSS order, so focus and reading order match what's
 * on screen. `message` is the form-wide line above the buttons, said at once (role=alert), such as "Your changes aren't
 * saved." `commit` is a flow's single commit button: Heading type, at least 56px, and every button in the bar takes the
 * same height, so no bar mixes heights. Inside a PinnedBar it stays in view while the content scrolls.
 */
export function ActionBar(props: { primary?: ReactNode; secondary?: ReactNode; quiet?: ReactNode; message?: ReactNode; commit?: boolean; className?: string }) {
  const large = useLargeText();
  const slots = large ? [props.primary, props.secondary, props.quiet] : [props.quiet, props.secondary, props.primary];
  return (
    <div className={`actionbar${props.commit ? ' commit' : ''}${props.className ? ` ${props.className}` : ''}`} data-text={large ? 'large' : undefined}>
      {/* There from the start, empty, so a message put in it is said; only in a bar that can carry one, such as a form's. */}
      {'message' in props && (
        <p className="actionmsg" role="alert">
          {props.message}
        </p>
      )}
      <div className="actionbtns">
        {slots.map((slot, i) => slot && <div key={i} className="actionslot">{slot}</div>)}
      </div>
    </div>
  );
}

/** The share of the window all pinned chrome may take at once, at any text size, before bars give way. */
export const PINNED_BUDGET = 0.5;

/** The nearest ancestor that scrolls, where pinned heads and feet stick. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(at).overflowY)) return at;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/**
 * A head or foot pinned to its scroller's edge. It measures itself and writes --pinned-top or --pinned-bottom, and the
 * scroller's scroll padding, so a focused field or block is never under it. While a foot floats it carries data-dock,
 * so the toast docks above it. When every pinned bar in the scroller would take more than half the window, as at the
 * largest text sizes, it unpins and scrolls with the content: a foot first, then a head.
 */
export function PinnedBar(props: { edge: 'top' | 'bottom'; className?: string; label?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = scrollerOf(el);
    const measure = () => {
      const bars = [...scroller.querySelectorAll<HTMLElement>('[data-pinned]')];
      const total = bars.reduce((sum, bar) => sum + bar.offsetHeight, 0);
      // Feet give way before heads: a foot only stays when it fits beside every head.
      const heads = bars.filter((bar) => bar.dataset.pinned === 'top').reduce((sum, bar) => sum + bar.offsetHeight, 0);
      const room = window.innerHeight * PINNED_BUDGET;
      const fits = props.edge === 'top' ? heads <= room : total <= room;
      setPinned(fits);
      const at = (edge: 'top' | 'bottom') =>
        bars.filter((bar) => bar.dataset.pinned === edge && bar.dataset.unpinned === undefined).reduce((sum, bar) => sum + bar.offsetHeight, 0);
      scroller.style.setProperty('--pinned-top', `${at('top')}px`);
      scroller.style.setProperty('--pinned-bottom', `${at('bottom')}px`);
      scroller.style.scrollPaddingTop = 'calc(var(--pinned-top, 0px) + var(--space-2))';
      scroller.style.scrollPaddingBottom = 'calc(var(--pinned-bottom, 0px) + var(--space-2))';
    };
    measure();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      sized?.disconnect();
      window.removeEventListener('resize', measure);
      scroller.style.removeProperty('--pinned-top');
      scroller.style.removeProperty('--pinned-bottom');
      scroller.style.scrollPaddingTop = '';
      scroller.style.scrollPaddingBottom = '';
    };
  }, [props.edge]);
  return (
    <div
      ref={ref}
      className={`pinnedbar${props.className ? ` ${props.className}` : ''}`}
      role={props.label ? 'region' : undefined}
      aria-label={props.label}
      data-pinned={props.edge}
      data-unpinned={pinned ? undefined : ''}
      data-dock={pinned && props.edge === 'bottom' ? '' : undefined}
    >
      {props.children}
    </div>
  );
}
