import { useEffect } from 'react';
import type { RefObject } from 'react';

/**
 * Brings an element back into view each time what scrolls it gets shorter, as it does on a phone when the keyboard comes
 * up under a popup, and when a bar that had made way for the keyboard comes back. Only while `wanted`, so it never takes
 * the page from what someone is reading or typing. iOS scrolls to the field being typed in, and to nothing beside it.
 */
export function useStaysInView(ref: RefObject<HTMLElement | null>, wanted: () => boolean, open = true): void {
  useEffect(() => {
    const el = ref.current;
    let box = el?.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    if (!open || !el || !box || typeof ResizeObserver === 'undefined') return;
    let was = box.clientHeight;
    const sized = new ResizeObserver(() => {
      const now = box.clientHeight;
      if (now < was && wanted()) el.scrollIntoView({ block: 'nearest' });
      was = now;
    });
    sized.observe(box);
    return () => sized.disconnect();
    // `wanted` is read from the page each time, not from what was drawn.
  }, [ref, open]);
}
