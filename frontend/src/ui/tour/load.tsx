// The tour's code, loaded as it's first needed. Offline in a browser it can't come, and preload says so.

import { Suspense } from 'react';
import { lazyScreen, ScreenBoundary } from '../app/screenLoad';
import { useTour } from './needed';

export const TourHost = lazyScreen<{ setup?: boolean | undefined }>(() => import('./TourHost'));

/** Only somebody who's still being shown round loads it, or is in setup. Whatever goes wrong in it, the app goes on without it. */
export function Tour(props: { setup?: boolean }) {
  return useTour() || props.setup ? (
    <ScreenBoundary quiet>
      <Suspense fallback={null}>
        <TourHost setup={props.setup} />
      </Suspense>
    </ScreenBoundary>
  ) : null;
}
