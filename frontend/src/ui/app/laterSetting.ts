// Whether this device shows Later (core/later.ts). It stayed off while the screens that show a Later task were built one
// at a time, so none showed one as an ordinary task while another hid it, and it's on now that they all have it.
// shortcut: on for everyone, and a device turns it off only by hand; remove it and its checks once that's not needed.

import { useStickyState } from './store';

/** Where it's kept, for an account switch to leave alone. */
export const LATER_KEY = 'multiscale.later';

export const useLater = (): boolean => useStickyState('later', true)[0];
