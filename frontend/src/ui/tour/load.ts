// The tour's code, loaded as it's first needed. Offline in a browser it can't come, and preload says so.

import { lazyScreen } from '../app/screenLoad';

export const TourHost = lazyScreen<object>(() => import('./TourHost'));
