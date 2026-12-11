// On a phone the keyboard covers the bottom of the page instead of shrinking it, so a sheet pinned to the bottom would
// sit under it. --keyboard is how much of the page the keyboard covers, and phone sheets rise by that much. --viewport
// is how tall the page is above the keyboard, so a sheet sizes itself to fit there rather than run off the top.
//
// It's the page's full height, 100dvh, less where the visible part ends, offsetTop + height, and CSS works it out. Not
// innerHeight less that: as iOS's WebKit pans the page up to the focused field, it takes innerHeight down by the pan as
// well as reporting it in offsetTop, so the pan counted twice. At the default text the pan is the keyboard's whole
// height, and the sum came to nothing, as it should; at larger text the field sits higher and the pan is shorter, and
// sheets sat that much too low, Save under the keyboard.

import { useEffect } from 'react';

export function useKeyboardInset(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement.style;
    // 100vh where 100dvh is unknown, on iOS before 15.4, whose app has no browser bars to set the two apart.
    const page = typeof CSS !== 'undefined' && CSS.supports('height', '100dvh') ? '100dvh' : '100vh';
    const set = () => {
      root.setProperty('--keyboard', `max(0px, calc(${page} - ${Math.round(vv.offsetTop + vv.height)}px))`);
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
