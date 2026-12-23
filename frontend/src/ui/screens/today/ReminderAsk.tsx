// Asked on Today before the system asks, the first time a block has a reminder to set, in the iPhone and Mac apps. Turn
// on brings up the system's own question. Skipped, it doesn't come back: Settings › Reminders has Turn on too.

import { useRef, useSyncExternalStore } from 'react';
import { useRemindersWaiting } from '../../app/reminders';
import { useApp, useStickyState } from '../../app/store';
import { firstControl, useFocusLanding } from '../../components/useFocusLanding';
import { ActionBar } from '../../components/ds/Bars';
import { Button } from '../../components/ds/Button';

const never = () => () => {};

export function ReminderAsk() {
  const { platform } = useApp();
  // A browser asks from Settings alone.
  const access = platform.kind === 'web' ? undefined : platform.notifications.permission;
  const state = useSyncExternalStore(access?.onChange ?? never, () => access?.state() ?? 'granted');
  const waiting = useRemindersWaiting();
  const [skipped, setSkipped] = useStickyState('today.skippedReminders', false);
  const ref = useRef<HTMLDivElement>(null);
  const land = useFocusLanding();
  if (!access || state !== 'default' || !waiting || skipped) return null;
  const go = (act: () => void) => () => {
    // The card goes with the answer, so focus goes on to what's after it, or to the page.
    const after = ref.current?.nextElementSibling ?? null;
    const page = ref.current?.closest<HTMLElement>('.pane') ?? null;
    land(() => firstControl(after) ?? page);
    act();
  };
  return (
    <div ref={ref} className="attn remindask" role="group" aria-label="Reminders">
      <span className="strong">Get a reminder when a block starts?</span>
      <ActionBar
        quiet={
          <Button variant="quiet" type="button" onClick={go(() => setSkipped(true))}>
            Skip for now
          </Button>
        }
        secondary={
          <Button type="button" onClick={go(() => void access.ask())}>
            Turn on
          </Button>
        }
      />
    </div>
  );
}
