// Its own module, so the data hooks (store.tsx) can read it without loading the screens' registry that nav.tsx does.

import { createContext } from 'react';

/**
 * Inside a page's pane, whether it's in sight, so what it draws outside itself, such as a sheet, hides with it. Null
 * outside the panes: in a flow or an overlay.
 */
export const PaneShown = createContext<boolean | null>(null);
