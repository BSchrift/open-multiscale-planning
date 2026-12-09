// The accessibility text sizes, where the phone's layout gives way to the words: Today is a list, and a flow scrolls as
// one page, its bars with it.

import { useEffect, useState } from 'react';

/**
 * Body text past the largest of the usual sizes (23pt at xxxL) is one of the accessibility sizes, from 28pt at AX1. The
 * iPhone app's text follows the phone's setting (docs/design.md); on the web it stays at 17px.
 */
const LARGEST_USUAL_PX = 23;
const largeText = () => parseFloat(getComputedStyle(document.querySelector('[data-layout]') ?? document.body).fontSize) > LARGEST_USUAL_PX;

/**
 * Whether the text is at an accessibility size. Read as the screen opens and as the app comes back to the front, from
 * Settings where the size is changed.
 * shortcut: a size changed from Control Center while the app stays in front applies when the screen next opens; watch
 * the text's size if that's wanted.
 */
export function useLargeText(): boolean {
  const [large, setLarge] = useState(largeText);
  useEffect(() => {
    const check = () => setLarge(largeText());
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  return large;
}
