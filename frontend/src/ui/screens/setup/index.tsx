// First run: sign in, connect Google Calendar, unavailable hours, then a first goal or capture. Finishing sets
// setup_done_at, which syncs, so a second device that signs in here skips the rest.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { captureTitle } from '../../../core/captureTitle';
import { nowInstant } from '../../../core/dates';
import { getMeta, META } from '../../../core/db';
import { CALENDAR_ID, getRecord, updateSettings } from '../../../core/records';
import { isSignedIn, syncStatus } from '../../../core/sync';
import type { ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useStickyState } from '../../app/store';
import { Pill } from '../../components/Pill';
import { UnavailableList } from '../settings/Availability';
import { useCalendarCall } from '../settings/useCalendarCall';
import { Button } from '../../components/ds/Button';
import { FlowFrame } from '../../components/ds/FlowFrame';

type Step = 'welcome' | 'calendar' | 'hours' | 'start';
const STEP_NAMES: Record<Step, string> = { welcome: 'Welcome', calendar: 'Google Calendar', hours: 'Unavailable hours', start: 'Start' };

export default function Screen(props: ScreenProps) {
  const { layout } = props;
  const { clock, sync, platform } = useApp();
  const id = useId();
  // The web app keeps its data in one browser, so it signs in first. Dev builds keep Skip: the browser tests stand in for
  // the apps there.
  const canSkip = platform.kind !== 'web' || import.meta.env.DEV;
  // Kept on this device, since signing in and connecting leave for the browser and the OS may close the app meanwhile.
  const [saved, setStep] = useStickyState<Step>('setup.at', 'welcome');
  const { busy, call } = useCalendarCall();
  const { data } = useQuery(
    async (sql) => ({
      status: await syncStatus(sql),
      calendar: await getRecord(sql, 'calendar', CALENDAR_ID),
      signingIn: !!(await getMeta(sql, META.signingIn)),
    }),
    [],
    { status: true },
  );
  const signedIn = !!data && isSignedIn(data.status);
  // Connecting needs a sign-in. Once it's connected, here or on another device, the step goes.
  const steps: Step[] = ['welcome', ...(sync && signedIn && !data?.calendar?.connected ? (['calendar'] as const) : []), 'hours', 'start'];
  // A step that went gives way to the one after it.
  const step = !data || steps.includes(saved) ? saved : 'hours';
  const index = steps.indexOf(step);
  const [title, setTitle] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  // Focus follows the step, so keyboards and screen readers land on the new one. The last step focuses its field.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [step]);
  const finish = useMutation(async (w, kind: 'goal' | 'capture' | null) => {
    const text = title.trim();
    const captured = captureTitle(title);
    if (kind === 'goal' && text) await w.create('objective', { title: text, state: 'active' });
    if (kind === 'capture' && captured) await w.create('task', { kind: 'inbox', title: captured });
    await updateSettings(w, { setup_done_at: nowInstant(clock) });
  });
  const done = (kind: 'goal' | 'capture' | null) => {
    setStep('welcome');
    void finish.run(kind);
  };
  if (!data) return null;
  const written = !!title.trim();
  const back = index > 0 && (
    <Button variant="quiet" type="button" onClick={() => setStep(steps[index - 1]!)}>
      Back
    </Button>
  );
  const onward = () => setStep(steps[index + 1]!);
  const next = (
    <Button variant="primary" type="button" onClick={onward}>
      Next
    </Button>
  );
  const goal = `${id}-goal`;
  const { primary, skip }: { primary: ReactNode; skip?: () => void } =
    step === 'welcome' && sync && !signedIn
      ? {
          primary: (
            <Button variant="primary" type="button" data-sign-in="" onClick={() => void sync.signIn()}>
              Sign in
            </Button>
          ),
          ...(canSkip ? { skip: onward } : {}),
        }
      : step === 'calendar' && sync
        ? {
            primary: (
              <Button variant="primary" type="button" busy={busy} onClick={() => void call(sync.connectCalendar)}>
                Connect
              </Button>
            ),
            skip: onward,
          }
        : step === 'start'
          ? {
              primary: (
                <Button variant="primary" type="submit" form={goal} disabled={!written}>
                  Add goal
                </Button>
              ),
              skip: () => done(null),
            }
          : { primary: next };
  // Back from the browser, the sign-in and its first sync take a moment; the account's data may skip the rest of setup.
  const signingIn = step === 'welcome' && data.signingIn;
  const skipping = skip && !signingIn && (
    <Button variant="quiet" type="button" onClick={skip}>
      Skip
    </Button>
  );
  const phone = layout === 'phone';
  return (
    <FlowFrame
      exit={null}
      title="Set up Multiscale"
      steps={steps.map((s) => ({ id: s, label: STEP_NAMES[s] }))}
      step={step}
      // Any step can be opened but those past a sign-in the web app has to have.
      onStep={(to) => (canSkip || signedIn || steps.indexOf(to as Step) <= index) && setStep(to as Step)}
      {...(signingIn
        ? {}
        : phone
          ? { quiet: back || undefined, secondary: skipping || undefined, primary }
          : {
              primary: (
                <>
                  {back}
                  {skipping}
                  {primary}
                </>
              ),
            })}
    >
      <div className="stack setupstep">
        {signingIn && (
          <p className="signing" role="status">
            <span className="spinner" aria-hidden="true" />
            Signing in.
          </p>
        )}
        {step === 'welcome' && !signingIn && (
          <>
            <h2 ref={heading} tabIndex={-1}>
              Welcome
            </h2>
            {data.status.lastError === 'account_deleted' && (
              <p className="small" role="status">
                Your account and its data were deleted, from Multiscale and from this device.
              </p>
            )}
            {signedIn ? (
              <div>
                <Pill tone="green">Signed in</Pill>
              </div>
            ) : (
              <p>Sign in to sync your plans between your devices.</p>
            )}
          </>
        )}
        {step === 'calendar' && (
          <>
            <h2 ref={heading} tabIndex={-1}>
              Google Calendar
            </h2>
            <p>Connect it to plan around your events and see your blocks in Google.</p>
          </>
        )}
        {step === 'hours' && (
          <>
            <h2 ref={heading} tabIndex={-1}>
              Unavailable hours
            </h2>
            <p className="quiet">Planning keeps these times free.</p>
            <div className="card settinggroup">
              <UnavailableList />
            </div>
          </>
        )}
        {step === 'start' && (
          <form
            id={goal}
            className="stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              if (written) done('goal');
            }}
          >
            <h2>Start with one thing</h2>
            <p className="quiet">A goal you're working toward, or anything on your mind.</p>
            <input className="field" aria-label="A goal or a thought" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
            <div className="row">
              <Button type="button" disabled={!written} onClick={() => done('capture')}>
                Capture
              </Button>
            </div>
          </form>
        )}
      </div>
    </FlowFrame>
  );
}
