// The heads-up before a block starts and before it ends, from Settings. Kept on this device only, like the appearance,
// so the Mac, a browser and the iPhone each give one only where it's turned on there. Off by default.

import type { Minutes } from '../../core/types';
import { useStickyState } from './store';

/** Where they're kept, for an account switch to leave alone. */
export const HEADS_UP_KEY = 'multiscale.headsUp';
export const HEADS_UP_MIN_KEY = 'multiscale.headsUpMin';
/** The lead times offered. */
export const HEADS_UP_MINUTES: readonly Minutes[] = [5, 10, 15];

/** The switch and its setter, for Settings. */
export const useHeadsUpOn = () => useStickyState('headsUp', false);
/** The lead time and its setter, for Settings. */
export const useHeadsUpMinState = () => useStickyState<Minutes>('headsUpMin', HEADS_UP_MINUTES[0]!);

/** The lead time, one of those offered, or null while it's off. */
export function useHeadsUp(): Minutes | null {
  const [on] = useHeadsUpOn();
  const [min] = useHeadsUpMinState();
  if (!on) return null;
  return HEADS_UP_MINUTES.includes(min) ? min : HEADS_UP_MINUTES[0]!;
}
