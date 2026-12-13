// The run useSetTimes starts (setTimes.ts): waits for the sync under way, places what's missing, and says what it placed
// with Undo. Its own module, loaded after the app has drawn, so none of it is in the first load.

import type { Clock } from '../../core/clock';
import type { Db } from '../../core/db';
import { transact } from '../../core/records';
import { placedMessage, placeSetTimes } from '../../core/setTimes';
import type { AppSync } from '../../core/syncRunner';
import { recorded } from '../../core/undo';
import type { Say } from '../components/Toast';

export async function placeNow(app: { db: Db; clock: Clock; sync?: AppSync | undefined }, say: Say, stopped: () => boolean): Promise<void> {
  const { db, clock, sync } = app;
  await sync?.settled();
  if (stopped()) return;
  const done = await transact(db, clock, async (w) => {
    const { placed, writes } = await placeSetTimes(w.automatic, clock);
    return { placed, rec: await recorded(w.sql, { writes }) };
  });
  const first = done.placed[0];
  if (stopped() || !first) return;
  say(placedMessage(done.placed, clock), { step: { name: 'Place', subject: { type: 'time_block', id: first.id }, ...done.rec } });
}
