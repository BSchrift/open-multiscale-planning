// Whether this device shows Later (core/later.ts). Off until every screen that shows a Later task has it, so no screen
// shows one as an ordinary task while another hides it; turned on by hand to build and check those screens.
// shortcut: the last Later change turns it on for everyone and removes this.

import { useStickyState } from './store';

/** Where it's kept, for an account switch to leave alone. */
export const LATER_KEY = 'multiscale.later';

export const useLater = (): boolean => useStickyState('later', false)[0];
