// Where the phone's Today is read: the time of day at the top of the day, under the strip folded into its slim bar.
// Today lands there where the day opens, and from then on that time stays put as the page changes around it: a row
// above the day that comes or goes, or the day drawn from earlier for something new before it, as data comes in. A page
// still filling in reaches the place it opened at once it's tall enough. Any scroll that isn't this one's own, by a
// finger or anything else, is where it's read from then on, and near the top, with the strip open, nothing's held. The
// iPhone's web view doesn't anchor the scroll itself. A landing made while Today is out of sight, as at midnight behind
// another tab, waits for it to show, and wins over the scroll the page had when it hid.

import { keepTime, yOf } from '../../components/week/DayPager';
import type { KeptTime } from '../../components/week/DayPager';
import { foldedBand } from '../../components/week/StripFold';

/** The day the strip shows, and Today's page around it. */
const shownDay = () => document.querySelector<HTMLElement>('.tdphone .tdpager .dppane:not(.dpside)');
const root = () => document.querySelector<HTMLElement>('.tdphone');
/** How tall something is while it's pinned under the slim bar, else 0: the day's list, and the row to connect a calendar. */
const pinned = (at: '.dlband' | '.tdcal') => root()?.querySelector<HTMLElement>(`${at}.pinned`)?.offsetHeight ?? 0;
/** The screen y under the folded slim bar, where the day shows from, and under what's pinned there. */
const lineOf = (page: HTMLElement) =>
  page.getBoundingClientRect().top + parseFloat(getComputedStyle(page).paddingTop) + foldedBand(page) + pinned('.dlband') + pinned('.tdcal');

/** Made once for Today's page: `watch` after each render, `land` where the day opens, `stop` as Today goes. */
export function todayPlace() {
  let page: HTMLElement | null = null;
  let watched: Element | null = null;
  let sizes: ResizeObserver | null = null;
  let kept: KeptTime | null = null;
  let at = NaN;
  // A landing's minute, until the page can be measured; and whether the page is still where it last landed.
  let pending: number | null = null;
  let landed = false;
  // Landed on the day's list, or the card to plan, rather than a time: what's then held where it is, as a selector.
  let held: string | null = null;
  // How tall the list pinned over the time kept was, as it was last placed.
  let list = 0;

  const put = () => {
    // Out of sight, as behind another tab, there's nothing to measure.
    if (!page?.getClientRects().length) return;
    if (held) {
      const el = root()?.querySelector<HTMLElement>(held);
      const by = el ? el.getBoundingClientRect().top - lineOf(page) : 0;
      if (Math.abs(by) >= 0.5) page.scrollTop += by;
      at = page.scrollTop;
      return;
    }
    if (pending !== null) {
      // An hour's label is centred on its line, so the minute lands a label lower, the label whole under the slim bar.
      kept = { minute: pending, below: shownDay()?.querySelector<HTMLElement>('.dayhr')?.offsetHeight ?? 0 };
      pending = null;
    } else if (kept && list && !pinned('.dlband')) {
      // The list over it has unpinned: the day stays where it is, with what the list covered now showing above it. The row
      // to connect a calendar only goes when it's put away, and the day moves up into its place.
      kept = { ...kept, below: kept.below + list };
    }
    list = pinned('.dlband');
    const y = kept && yOf(shownDay(), kept.minute);
    const by = y === null || y === undefined ? 0 : y - (lineOf(page) + kept!.below);
    // Only a move, since setting the scroll at all stops a fling that's still going.
    if (Math.abs(by) >= 0.5) page.scrollTop += by;
    at = page.scrollTop;
  };
  const onScroll = () => {
    if (!page || page.scrollTop === at || pending !== null) return;
    at = NaN;
    landed = false;
    held = null;
    const day = shownDay();
    const first = day?.querySelector('[data-drop-from][data-drop-to]')?.getBoundingClientRect();
    kept = first?.height && first.top < lineOf(page) ? keepTime(day, lineOf(page)) : null;
    list = pinned('.dlband');
  };

  return {
    /** Watches the page's scroll, and Today's size, which changes with anything above or in the day. */
    watch() {
      const el = root();
      const now = el?.closest<HTMLElement>('.pane') ?? null;
      if (now !== page) {
        page?.removeEventListener('scroll', onScroll);
        now?.addEventListener('scroll', onScroll, { passive: true });
        page = now;
      }
      if (el && el !== watched && typeof ResizeObserver !== 'undefined') {
        sizes ??= new ResizeObserver(put);
        if (watched) sizes.unobserve(watched);
        sizes.observe(el);
        watched = el;
      }
    },
    /** Lands where the day opens, as it's marked on today's day ([data-open], a minute). False if that isn't drawn. */
    land(): boolean {
      const mark = shownDay()?.querySelector<HTMLElement>('[data-open]');
      if (!page || !mark) return false;
      // Not pinned, as at the accessibility text sizes, the day's list leads, if it has anything on it: Today lands with
      // it just under the day row.
      held = root()?.querySelector('.dlband:not(.pinned, .dlempty)') ? '.dlband' : null;
      kept = null;
      pending = held ? null : Number(mark.dataset.open);
      landed = true;
      put();
      return true;
    },
    /** Lands with what `selector` finds on Today, such as the card to plan, just under the slim bar, and holds it there. */
    landOn(selector: string) {
      kept = pending = null;
      held = selector;
      landed = true;
      put();
    },
    /** Goes to the top of the page, the title and the whole week, where nothing's held. */
    top() {
      kept = pending = null;
      held = null;
      landed = false;
      at = NaN;
      page?.scrollTo?.({ top: 0 });
    },
    /** Whether the page is still where it last landed, scrolled by nothing since. */
    landed: () => landed,
    /** Stops watching, until `watch` again. */
    stop() {
      page?.removeEventListener('scroll', onScroll);
      sizes?.disconnect();
      page = watched = null;
    },
  };
}
