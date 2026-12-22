// A row of buttons with at most one primary. Side by side it runs quiet, secondary, then primary, so Cancel comes before
// Save as the platforms put them; at the large text sizes, and wherever its words don't fit its container on one line, it
// stacks one to a line at full width with the primary first. The order is the DOM's in both, never CSS order or a
// reversed flex, so focus and reading order match the screen.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLargeText } from '../../app/largeText';

/** Whether a row's children need more than the width it has. Stacked, it's asked again only once the row grows past what they needed. */
function useStacked() {
  const row = useRef<HTMLDivElement>(null);
  const [needs, setNeeds] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => {
      const has = el.clientWidth;
      setNeeds((n) => {
        if (n !== null) return has >= n ? null : n;
        const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
        const wants = [...el.children].reduce((sum, c) => sum + c.scrollWidth + 2, gap * (el.children.length - 1));
        return has && wants > has + 1 ? wants : null;
      });
    };
    const sized = new ResizeObserver(check);
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  return [row, needs !== null] as const;
}

export function ActionBar(props: { primary: ReactNode; children?: ReactNode; className?: string; dock?: boolean }) {
  const [row, tight] = useStacked();
  const stacked = useLargeText() || tight;
  return (
    <div ref={row} className={`btnrow actionbar${stacked ? ' stacked' : ''}${props.className ? ` ${props.className}` : ''}`} data-dock={props.dock || undefined}>
      {stacked && props.primary}
      {props.children}
      {!stacked && props.primary}
    </div>
  );
}
