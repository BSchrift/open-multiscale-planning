// Whether Done shows a day or everything done: the view last used, kept on this device only, like the appearance.

import { useStickyState } from './store';

export type DoneView = 'day' | 'all';

/** Where it's kept, for an account switch to leave alone. */
export const DONE_VIEW_KEY = 'multiscale.doneView';

export const useDoneView = () => useStickyState<DoneView>('doneView', 'day');
