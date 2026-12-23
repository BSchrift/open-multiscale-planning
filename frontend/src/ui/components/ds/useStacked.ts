import { useLayoutEffect, useRef, useState } from 'react';
import { useLargeText } from '../../app/largeText';

/**
 * Whether a row stacks one to a line: at the large text sizes, and wherever its children need more than the width it has.
 * Stacked, it's asked again only once the row grows past what they needed. While large text has it stacked, its children
 * are each the row's width and say nothing of what they need on one line, so it isn't asked then.
 */
export function useStacked() {
  const large = useLargeText();
  const row = useRef<HTMLDivElement>(null);
  const [needs, setNeeds] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => {
      const has = el.clientWidth;
      setNeeds((n) => {
        if (n !== null) return has >= n ? null : n;
        const { flexDirection, columnGap } = getComputedStyle(el);
        if (flexDirection === 'column') return null;
        const gap = parseFloat(columnGap) || 0;
        const wants = [...el.children].reduce((sum, c) => sum + c.scrollWidth + 2, gap * (el.children.length - 1));
        return has && wants > has + 1 ? wants : null;
      });
    };
    const sized = new ResizeObserver(check);
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  return [row, large || needs !== null] as const;
}
