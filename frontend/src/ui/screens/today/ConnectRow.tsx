// The phone's Today with no calendar connected: one row to connect Google Calendar, under the day's list and stuck there
// with it, since Today opens scrolled to the time under way and a row left above would never be seen. × puts it away for
// the week, as Skip for now does on desktop's card. It scrolls with the page at the accessibility text sizes, where it
// takes several lines, and in a window so short that the day under it would be a sliver.

import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ds/Button';
import { foldedBand } from '../../components/week/StripFold';

/** The least window, in pixels, left under what's stuck for the row to stick too: the day, and the tab bar over it. */
const LEFT_PX = 320;

export function ConnectRow(props: { big: boolean; onConnect(): void; onSkip(): void }) {
  const { big } = props;
  const row = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(!big);
  // What sticks or comes into view under it stops clear of it, as of the day's list (--day-list).
  useLayoutEffect(() => {
    const el = row.current!;
    const pane = el.closest<HTMLElement>('.pane');
    if (!pane) return;
    const list = () => el.parentElement!.querySelector<HTMLElement>('.dlband.pinned')?.offsetHeight ?? 0;
    const measure = () => {
      const fits = !big && window.innerHeight - foldedBand(pane) - list() - el.offsetHeight >= LEFT_PX;
      setPinned(fits);
      pane.style.setProperty('--connect-row', `${fits ? el.offsetHeight : 0}px`);
    };
    measure();
    // The page too, which grows with the day's list.
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    for (const e of [el, el.parentElement!]) sizes?.observe(e);
    window.addEventListener('resize', measure);
    return () => {
      sizes?.disconnect();
      window.removeEventListener('resize', measure);
      pane.style.removeProperty('--connect-row');
    };
  }, [big]);
  return (
    <div ref={row} className={`tdcal${pinned ? ' pinned' : ''}`}>
      <div className="card">
        <Button variant="quiet" icon="calendar" type="button" onClick={props.onConnect}>
          Connect Google Calendar
        </Button>
        <Button variant="icon" icon="close" label="Skip for now: Connect Google Calendar" type="button" onClick={props.onSkip} />
      </div>
    </div>
  );
}
