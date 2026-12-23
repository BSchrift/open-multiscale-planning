// The phone's Today with no calendar connected: one row to connect Google Calendar, under the day's list and stuck there
// with it, since Today opens scrolled to the time under way and a row left above would never be seen. × puts it away for
// the week, as Skip for now does on desktop's card. At the accessibility text sizes, where it takes several lines, it
// scrolls with the page.

import { useLayoutEffect, useRef } from 'react';
import { Button } from '../../components/ds/Button';

export function ConnectRow(props: { big: boolean; onConnect(): void; onSkip(after: Element | null): void }) {
  const { big } = props;
  const row = useRef<HTMLDivElement>(null);
  // What sticks or comes into view under it stops clear of it, as of the day's list (--day-list).
  useLayoutEffect(() => {
    const el = row.current!;
    const pane = el.closest<HTMLElement>('.pane');
    if (!pane) return;
    const measure = () => pane.style.setProperty('--connect-row', `${big ? 0 : el.offsetHeight}px`);
    measure();
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sizes?.observe(el);
    return () => {
      sizes?.disconnect();
      pane.style.removeProperty('--connect-row');
    };
  }, [big]);
  return (
    <div ref={row} className={`tdcal${big ? '' : ' pinned'}`}>
      <div className="card">
        <Button variant="quiet" icon="calendar" type="button" onClick={props.onConnect}>
          Connect Google Calendar
        </Button>
        <Button variant="icon" icon="close" label="Skip for now: Connect Google Calendar" type="button" onClick={() => props.onSkip(row.current!.nextElementSibling)} />
      </div>
    </div>
  );
}
