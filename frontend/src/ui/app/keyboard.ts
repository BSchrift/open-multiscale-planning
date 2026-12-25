// On a phone the keyboard covers the bottom of the page instead of shrinking it, so a sheet pinned to the bottom would
// sit under it. --keyboard is how much of the page the keyboard covers, and phone sheets rise by that much. --viewport
// is how tall the page is above the keyboard, so a sheet sizes itself to fit there rather than run off the top.
//
// It's the page's full height, 100dvh, less where the visible part ends, offsetTop + height, and CSS works it out. Not
// innerHeight less that: as iOS's WebKit pans the page up to the focused field, it takes innerHeight down by the pan as
// well as reporting it in offsetTop, so the pan counted twice. At the default text the pan is the keyboard's whole
// height, and the sum came to nothing, as it should; at larger text the field sits higher and the pan is shorter, and
// sheets sat that much too low, Save under the keyboard.
//
// Search's field, docked at the foot of the page, takes focus where it will stand once the keyboard is up
// (styles/shell.css), so it's never under it: --keyboard-coming is what the keyboard is about to cover, as the last one
// did, or shell.css's guess before the first. The page itself stays put because the field asks it to (screens/search).

//
// Now and then iOS's WebKit leaves the keyboard's own bar, of arrows and Done, out of the visible part for as long as the
// keyboard is up, and what stands on the keyboard was behind it. iOS does tell the app the keyboard's whole frame, so
// the iPhone app says how tall the page is above it (BridgeViewController.swift), and the shorter of the two counts.

import { useEffect } from 'react';

/** How long Search's field has focus with no keyboard come up before there's taken to be none, as with one on the desk. */
const COMES_MS = 1000;
/** The keyboard covers more than this; a browser's own bars, coming and going, less. */
const KEYBOARD_PX = 100;

/** Whether keys go to a field someone is typing in, where ⌘K makes a link and a phone's keyboard comes up. */
export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes((target as HTMLInputElement).type)));

export function useKeyboardInset(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement.style;
    // 100vh where 100dvh is unknown, on iOS before 15.4, whose app has no browser bars to set the two apart.
    const page = typeof CSS !== 'undefined' && CSS.supports('height', '100dvh') ? '100dvh' : '100vh';
    // How tall the page is above the keyboard as the iPhone app has it, once it has said.
    let shown = Infinity;
    const height = () => Math.min(vv.height, shown);
    // Whatever the page is panned by.
    const covers = () => `max(0px, calc(${page} - ${Math.round(height())}px))`;
    let last: string | null = null;
    let waiting = 0;
    const coming = (height: string | null) => (height === null ? root.removeProperty('--keyboard-coming') : root.setProperty('--keyboard-coming', height));
    // Up, or not coming after all, it's measured above.
    const came = () => {
      last = covers();
      coming('0px');
    };
    // Only while it's typed on: closing, it's part way down.
    const measure = () => {
      if (document.documentElement.clientHeight - height() > KEYBOARD_PX && typing(document.activeElement)) came();
    };
    const set = () => {
      root.setProperty('--keyboard', `max(0px, calc(${page} - ${Math.round(vv.offsetTop + height())}px))`);
      root.setProperty('--viewport', `${Math.round(height())}px`);
      measure();
      // Search's field asks iOS not to move the page for it (screens/search); one that moves it all the same is put back.
      if (vv.offsetTop > 0 && document.activeElement?.closest('.srdock')) window.scrollTo(0, 0);
    };
    const onFocus = (event: FocusEvent) => {
      // Only for Search's field: measuring lays the page out, which halfway through a change on Today moved its day.
      if (!(event.target as Element).closest('.srdock')) return;
      measure();
      waiting = window.setTimeout(came, COMES_MS);
    };
    const onBlur = () => {
      clearTimeout(waiting);
      coming(last);
    };
    const onApp = (event: Event) => {
      shown = (event as CustomEvent<number | null>).detail ?? Infinity;
      set();
    };
    set();
    window.addEventListener('multiscale-keyboard', onApp);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      clearTimeout(waiting);
      window.removeEventListener('multiscale-keyboard', onApp);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      coming(null);
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      root.removeProperty('--keyboard');
      root.removeProperty('--viewport');
    };
  }, []);
}
