// On a phone the keyboard covers the bottom of the page instead of shrinking it, so a sheet pinned to the bottom would
// sit under it. --keyboard is how much of the page the keyboard covers, and phone sheets rise by that much. --viewport
// is how tall the page is above the keyboard, so a sheet sizes itself to fit there rather than run off the top.

import { useEffect } from 'react';

export function useKeyboardInset(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement.style;
    const set = () => {
      // Fixed elements sit in the page's full height. The iPhone app's web view reports a window shorter by however far
      // it scrolled the page to the focused field, so a sheet measured from that rose too little and its buttons stayed
      // under the keyboard. The page's own height doesn't shrink; Safari's window, the larger there, keeps its height.
      const page = Math.max(window.innerHeight, document.documentElement.clientHeight);
      root.setProperty('--keyboard', `${Math.max(0, Math.round(page - vv.height - vv.offsetTop))}px`);
      root.setProperty('--viewport', `${Math.round(vv.height)}px`);
    };
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      root.removeProperty('--keyboard');
      root.removeProperty('--viewport');
    };
  }, []);
}
