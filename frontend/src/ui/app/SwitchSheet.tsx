// What asks before this device's data is erased for another account (SwitchAccount.tsx). Loaded only to be asked, so the
// app's first load carries neither it nor the sheet.

import { useId, useState } from 'react';
import type { AppSync } from '../../core/syncRunner';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { forgetScreenState } from './screenState';
import { useApp } from './store';
import { Button } from '../components/ds/Button';

export function SwitchSheet(props: { sync: AppSync; email: string | null; unsynced: number }) {
  const { sync, email, unsynced } = props;
  const { layout, history } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const id = useId();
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
  const btn = { className: layout === 'phone' ? 'grow' : undefined };
  return (
    // The dialog itself takes focus, so the warning is its description, read out with its name.
    <Sheet label="Switch accounts" describedBy={unsynced > 0 ? `${id}q ${id}n` : `${id}q`} onClose={cancel}>
      <p id={`${id}q`}>
        {`This device has data from another account. ${email ? `Signing in as ${email}` : 'Signing in'} erases it from this device; it stays in the other account.`}
      </p>
      {unsynced > 0 && <p id={`${id}n`}>{`${unsynced === 1 ? "1 change hasn't" : `${unsynced} changes haven't`} synced and will be lost.`}</p>}
      <div className="row">
        <Button {...btn} type="button" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
        <Button {...btn} variant="destructive" filled type="button" disabled={busy} onClick={() => void run(erase)}>
          Erase and sign in
        </Button>
      </div>
    </Sheet>
  );
}
