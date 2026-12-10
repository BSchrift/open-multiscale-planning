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
 * Whether the text is at an accessibility size, kept up as the size changes: from Settings, or from Control Center with
 * the app still in front, which the page never sees as hidden and shown again.
 */
export function useLargeText(): boolean {
  const [large, setLarge] = useState(largeText);
  useEffect(() => {
    const check = () => setLarge(largeText());
    // A box a line of body text wide, unseen, changes size with the text, and so says when the text has.
    const probe = document.createElement('i');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:absolute;width:1em;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
    (document.querySelector('[data-layout]') ?? document.body).append(probe);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    sized?.observe(probe);
    document.addEventListener('visibilitychange', check);
    return () => {
      sized?.disconnect();
      probe.remove();
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return large;
}
