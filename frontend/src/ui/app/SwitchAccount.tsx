// Signing in as another account than the one this device's data belongs to. Sync refuses that sign-in until the
// person chooses here: erase this device's data and sign in, or cancel, which signs that account out again.

import { useEffect, useState } from 'react';
import { syncStatus, unsyncedChanges } from '../../core/sync';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { forgetScreenState } from './screenState';
import { useApp, useQuery } from './store';
import { ConfirmQuestion } from '../components/ds/Questions';

let asked = false;
/**
 * Once the question has gone, focus goes to the page's Sign in, which Cancel brings back. Called as the question goes and
 * as Sign in comes, whichever is second; anything the person focused meanwhile keeps focus.
 */
export function focusSignIn(): void {
  const button = document.querySelector<HTMLElement>('.pane:not([aria-hidden="true"]) [data-sign-in]');
  if (!asked || !button || button.closest('[inert]')) return;
  asked = false;
  button.focus();
}

export function SwitchAccount() {
  const { sync, history } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { data } = useQuery(
    async (sql) =>
      sync && (await syncStatus(sql)).lastError === 'other_account' ? { email: await sync.email(), unsynced: await unsyncedChanges(sql) } : null,
    [sync],
    { status: true },
  );
  const asking = !!data;
  useEffect(() => {
    if (asking) asked = true;
    else focusSignIn();
  }, [asking]);
  if (!sync || !data) return null;
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.error('Switching accounts failed', error);
      toast.show("That didn't work. Try again.");
    }
    setBusy(false);
  };
  const erase = async () => {
    await sync.eraseAndSignIn();
    // What screens keep on this device, such as a plan in progress, was the other account's too.
    forgetScreenState();
    history.clear();
  };
  const cancel = () =>
    void run(async () => {
      history.clear();
      await sync.signOut();
    });
  const { email, unsynced } = data;
  // One line of what goes: whose data it is, and what hasn't reached its account.
  const lost = unsynced > 0 ? ` ${unsynced === 1 ? "1 change hasn't" : `${unsynced} changes haven't`} synced and will be lost.` : '';
  return (
    <Sheet label="Switch accounts" onClose={cancel}>
      <ConfirmQuestion
        question="Delete this device's data?"
        line={`It's from another account${email ? `, and you're signing in as ${email}` : ''}.${lost}`}
        yes="Yes, delete and sign in"
        busy={busy}
        onYes={() => void run(erase)}
        onCancel={cancel}
      />
    </Sheet>
  );
}
