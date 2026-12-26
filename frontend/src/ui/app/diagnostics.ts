// Whether this device reports how the app runs, from Settings. Kept on this device only, like the appearance, as each
// device sends its own. On unless turned off.

import type { Reports } from '../../core/telemetry';
import { stickyValue, useStickyState } from './store';

/** Where it's kept, for an account switch to leave alone. */
export const DIAGNOSTICS_KEY = 'multiscale.diagnostics';
const ON: Reports = { on: true };

export const useDiagnostics = () => useStickyState('diagnostics', ON);

/** The choice as kept, for sync to start with before any screen draws. */
export function diagnosticsKept(): Reports {
  try {
    return stickyValue(localStorage.getItem(DIAGNOSTICS_KEY), ON);
  } catch {
    return ON;
  }
}
