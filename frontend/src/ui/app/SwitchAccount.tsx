// Signing in as another account than the one this device's data belongs to. Sync refuses that sign-in until the
// person chooses here: erase this device's data and sign in, or cancel, which signs that account out again.

import { useId, useState } from 'react';
import { syncStatus, unsyncedChanges } from '../../core/sync';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { forgetScreenState } from './screenState';
import { useApp, useQuery } from './store';
import { ActionBar } from '../components/ds/ActionBar';
import { Button } from '../components/ds/Button';

/** Focus as it's drawn, with the sheet left at its top: at the largest text the question is taller than the screen. */
const focusUnmoved = (el: HTMLButtonElement | null) => el?.focus({ preventScroll: true });

export function SwitchAccount() {
  const { sync, layout, history } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const id = useId();
  const { data } = useQuery(
    async (sql) =>
      sync && (await syncStatus(sql)).lastError === 'other_account' ? { email: await sync.email(), unsynced: await unsyncedChanges(sql) } : null,
    [sync],
    { status: true },
  );
  if (!sync || !data) return null;
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.error('Switching accounts failed', error);
      toast.show("Couldn't switch accounts.");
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
  const btn = { className: layout === 'phone' ? 'grow' : undefined };
  return (
    // Cancel takes focus, so Enter can't delete by accident, and the warning is the dialog's description, read with its name.
    <Sheet title="Delete this device's data?" describedBy={unsynced > 0 ? `${id}q ${id}n` : `${id}q`} onClose={cancel}>
      {/* The buttons come after what they answer, not pinned over it as a form's are at the sheet's foot. */}
      <div className="stack8">
        <p id={`${id}q`}>It's from another account{email ? `, and you're signing in as ${email}` : ''}.</p>
        {unsynced > 0 && <p id={`${id}n`}>{unsynced === 1 ? "1 change hasn't" : `${unsynced} changes haven't`} synced and will be lost.</p>}
        <ActionBar
          primary={
            <Button {...btn} variant="destructive" filled type="button" pending={busy} onClick={() => void run(erase)}>
              Yes, delete and sign in
            </Button>
          }
        >
          <Button {...btn} type="button" ref={focusUnmoved} pending={busy} onClick={cancel}>
            Cancel
          </Button>
        </ActionBar>
      </div>
    </Sheet>
  );
}
