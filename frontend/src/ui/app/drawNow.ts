// Draws everything set so far, at once. React draws what's set outside a press in its own time, which it asks for over a
// MessageChannel, and WebKit's ends for good with the process iOS ends while the app sleeps. From then on a message set
// once something has finished, such as that a photo couldn't be saved, isn't drawn until the next press.

import { useCallback, useReducer } from 'react';
import { flushSync } from 'react-dom';

/** For the end of work that began with a press and went on after it. Not while React is drawing. */
export function useDrawNow(): () => void {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  // Drawing one thing at once draws all that waits with it.
  return useCallback(() => flushSync(tick), []);
}
