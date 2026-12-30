// Signing in as another account than the one this device's data belongs to. Sync refuses that sign-in until the
// person chooses here: erase this device's data and sign in, or cancel, which signs that account out again.

import { Suspense } from 'react';
import { syncStatus, unsyncedChanges } from '../../core/sync';
import { lazyScreen, ScreenBoundary } from './screenLoad';
import { useApp, useQuery } from './store';

const SwitchSheet = lazyScreen(() => import('./SwitchSheet').then((m) => ({ default: m.SwitchSheet })));

export function SwitchAccount() {
  const { sync } = useApp();
  const { data } = useQuery(
    async (sql) =>
      sync && (await syncStatus(sql)).lastError === 'other_account' ? { email: await sync.email(), unsynced: await unsyncedChanges(sql) } : null,
    [sync],
    { status: true },
  );
  if (!sync || !data) return null;
  return (
    <ScreenBoundary>
      <Suspense fallback={null}>
        <SwitchSheet sync={sync} {...data} />
      </Suspense>
    </ScreenBoundary>
  );
}
