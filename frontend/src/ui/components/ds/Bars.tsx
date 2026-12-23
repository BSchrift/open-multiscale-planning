// The bars that hold a view's buttons and pinned heads (docs/design.md): ActionBar, the one row of quiet, secondary and
// primary buttons every sheet, popup, flow and form ends with, and PinnedBar, a head or foot that stays in view while
// its scroller moves under it, for as long as it fits the pinned budget.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLargeText } from '../../app/largeText';

/**
 * A view's buttons: quiet first, then secondary, then the one primary at the end, every one at the primary's height.
 * Where they don't fit side by side, or at an accessibility text size, they stack full width with the primary first. The
 * order is the DOM's in both, never CSS's, so focus and reading order match what's on screen. `message` is the form-wide
 * line above the buttons, said at once (role=alert), such as "Your changes aren't saved." `commit` is a flow's single
 * commit button: Heading type and at least 56px, with every button in the bar at its height. Inside a PinnedBar it stays
 * in view while the content scrolls.
 */
export function ActionBar(props: { primary?: ReactNode; secondary?: ReactNode; quiet?: ReactNode; message?: ReactNode; commit?: boolean; className?: string }) {
  const large = useLargeText();
  const row = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  const stacked = large || tight;
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      // Side by side while it's measured, before anything is drawn: stacked, each button is as wide as the bar.
      const was = el.dataset.stacked;
      delete el.dataset.stacked;
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const widths = [...el.querySelectorAll<HTMLElement>(':scope > .actionslot > *')].map((item) => item.offsetWidth).filter(Boolean);
      setTight(widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1) > el.clientWidth);
      if (was !== undefined) el.dataset.stacked = was;
    };
    measure();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    return () => sized?.disconnect();
  }, [large, props.primary, props.secondary, props.quiet]);
  const slots = stacked
    ? ([['primary', props.primary], ['secondary', props.secondary], ['quiet', props.quiet]] as const)
    : ([['quiet', props.quiet], ['secondary', props.secondary], ['primary', props.primary]] as const);
  return (
    <div className={`actionbar${props.commit ? ' commit' : ''}${props.className ? ` ${props.className}` : ''}`}>
      {/* In a bar that takes one it's there from the start, empty, so a message put in it is said. */}
      {'message' in props && (
        <p className="actionmsg" role="alert">
          {props.message}
        </p>
      )}
      <div ref={row} className="actionbtns" data-stacked={stacked ? '' : undefined}>
        {slots.map(([key, slot]) => slot && <div key={key} className="actionslot">{slot}</div>)}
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
 * so the toast docks above it. One head sticks at a time: each takes the last one's place as it reaches the top. When a
 * head and the feet would take more than half the window, as at the largest text sizes, the heads unpin and scroll with
 * the content, and the foot, which holds the primary, goes only when it's over half on its own. A head says when
 * something has scrolled under it (data-scrolled), for the hairline a sheet draws there.
 */
export function PinnedBar(props: { edge: 'top' | 'bottom'; className?: string; label?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [under, setUnder] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = scrollerOf(el);
    const measure = () => {
      const bars = [...scroller.querySelectorAll<HTMLElement>('[data-pinned]')];
      const heights = (at: 'top' | 'bottom') => bars.filter((bar) => bar.dataset.pinned === at).map((bar) => bar.offsetHeight);
      // Heads stick one at a time, so they take the tallest's room; feet stack.
      const head = Math.max(0, ...heights('top'));
      const feet = heights('bottom').reduce((sum, h) => sum + h, 0);
      const room = window.innerHeight * PINNED_BUDGET;
      const heads = head + feet <= room;
      const foot = feet <= room;
      setPinned(props.edge === 'top' ? heads : foot);
      scroller.style.setProperty('--pinned-top', `${heads ? head : 0}px`);
      scroller.style.setProperty('--pinned-bottom', `${foot ? feet : 0}px`);
      scroller.style.scrollPaddingTop = 'calc(var(--pinned-top, 0px) + var(--space-2))';
      // On phone a page scrolls behind the floating tab bar, which its feet sit above.
      scroller.style.scrollPaddingBottom = `calc(var(--pinned-bottom, 0px) + ${scroller.matches('.pane') ? 'var(--pane-end, 0px)' : '0px'} + var(--space-2))`;
    };
    const scrolled = () => setUnder(scroller.scrollTop > 0);
    if (props.edge === 'top') scroller.addEventListener('scroll', scrolled, { passive: true });
    // Every bar in the scroller measures again as one comes or goes.
    const changed = new Event('pinnedbars');
    scroller.addEventListener('pinnedbars', measure);
    scroller.dispatchEvent(changed);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      sized?.disconnect();
      window.removeEventListener('resize', measure);
      scroller.removeEventListener('scroll', scrolled);
      scroller.removeEventListener('pinnedbars', measure);
      scroller.style.removeProperty('--pinned-top');
      scroller.style.removeProperty('--pinned-bottom');
      scroller.style.scrollPaddingTop = '';
      scroller.style.scrollPaddingBottom = '';
      scroller.dispatchEvent(changed);
    };
  }, [props.edge]);
  // A foot that unpins while focus is in it, as when Delete… turns into its question at a large text size, goes to the
  // end of the content, so that comes into view with it.
  useLayoutEffect(() => {
    const el = ref.current;
    if (pinned || props.edge === 'top' || !el?.contains(document.activeElement)) return;
    const scroller = scrollerOf(el);
    scroller.scrollTop = scroller.scrollHeight;
  }, [pinned, props.edge]);
  return (
    <div
      ref={ref}
      className={`pinnedbar${props.className ? ` ${props.className}` : ''}`}
      role={props.label ? 'region' : undefined}
      aria-label={props.label}
      data-pinned={props.edge}
      data-unpinned={pinned ? undefined : ''}
      data-scrolled={under ? '' : undefined}
      data-dock={pinned && props.edge === 'bottom' ? '' : undefined}
    >
      {props.children}
    </div>
  );
}
