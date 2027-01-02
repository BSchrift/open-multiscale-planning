// What the app goes back to where a screen never drew and somebody asked to try again (FlowWait.tsx), which starts the page
// afresh. It's kept with the page's place in the browser's history, which that leaves as it is, and asks nothing of storage.

import type { Overlay, Route } from './nav';

export interface Kept {
  route?: Route | undefined;
  flow?: Overlay | null | undefined;
  overlay?: Overlay | null | undefined;
  /** The tutorial being shown again, and the pages it had shown. */
  tour?: { id: string; pages: string[] } | undefined;
}

const { again, ...rest } = (globalThis.history?.state ?? {}) as { again?: Kept };
// Only the once. Tests of the app's own logic read the navigation with no browser.
if (again) history.replaceState(rest, '');
export const kept: Kept = again ?? {};

export function startAgain(now: Kept) {
  history.replaceState({ ...(history.state as object | null), again: now }, '');
  location.reload();
}
