import { useEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import { useStickyState } from '../app/store';

/**
 * For something drawn from a read of its own, over what's drawn before it: its place until it's read, as tall as it was
 * last time on this device, so what's under it moves only when what it lists has changed. None where it has never been
 * drawn. Use it only where what's read already says it's coming, so the place never goes unfilled. Put `ref` on it once
 * it's drawn; className is for a class whose margins it has.
 */
export function useHeldPlace(name: string, className = ''): { ref: RefObject<HTMLElement | null>; place: ReactNode } {
  const ref = useRef<HTMLElement>(null);
  const [height, setHeight] = useStickyState(`height.${name}`, 0);
  useEffect(() => {
    // None while it isn't drawn, or its page is out of sight.
    const now = ref.current?.getBoundingClientRect().height;
    if (now && now !== height) setHeight(now);
  });
  return { ref, place: height ? <div className={`${className} tdheld`.trim()} style={{ height }} aria-hidden="true" /> : null };
}
