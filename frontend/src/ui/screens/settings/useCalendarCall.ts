// Calendar requests from Settings, setup and Today: busy while one runs, and a toast when it fails. And the toast for a
// Google consent finished as the app comes back from Google.

import { useEffect, useState } from 'react';
import { useApp } from '../../app/store';
import { useToast } from '../../components/Toast';

/** Calendar and sign-in requests fail with a SyncError code. */
function failure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'offline') return "Couldn't reach the server. Try again when you're online.";
  if (code === 'sign_in_expired') return 'Sign in first.';
  return "That didn't work. Try again.";
}

/** What finishing a consent came to, for the server's refusals that say what to do. Anything else wasn't connected. */
const CONNECT_OUTCOMES: Record<string, string> = {
  connected: 'Calendar connected.',
  google_scopes_missing: 'Calendar not connected. Leave every permission Google asks for ticked, then connect again.',
  google_account_taken:
    'Calendar not connected. This Google account is connected to another Multiscale account. Disconnect it there, or connect a different Google account.',
};

export function useCalendarCall() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const call = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      // A SyncError is an expected state, such as being offline; anything else is a bug worth logging.
      if (!(error as { code?: unknown } | null)?.code) console.error('Calendar request failed', error);
      toast.show(failure(error));
    }
    setBusy(false);
  };
  return { busy, call };
}

/** Says what finishing a Google consent came to, on whichever screen shows. It happened out of sight, so it stays. */
export function useCalendarConnectToast() {
  const { sync } = useApp();
  const toast = useToast();
  useEffect(
    () =>
      sync?.onCalendarConnect((outcome) => {
        const words = outcome === 'offline' || outcome === 'sign_in_expired' ? failure({ code: outcome }) : (CONNECT_OUTCOMES[outcome] ?? 'Calendar not connected.');
        toast.show(words, { stay: true });
      }),
    [sync, toast],
  );
}
