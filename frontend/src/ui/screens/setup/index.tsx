// First run: sign in, then the calendar and the hours nothing is planned in, so Does it fit? is right from the first task,
// then what's on your mind, which opens week planning with those items. Finishing sets setup_done_at, which syncs, so a
// second device that signs in here skips the rest.
//
// Its first page is also what a browser shows once signed out, to whoever opens the app there next, until someone signs
// in. It's where the signing out finishes, begun in Settings or in a tab closed part way.

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { flushSync } from 'react-dom';
import { nowInstant } from '../../../core/dates';
import { getMeta, META } from '../../../core/db';
import { reached } from '../../../core/reached';
import { newId, updateSettings } from '../../../core/records';
import { isSignedIn, syncStatus } from '../../../core/sync';
import { start } from '../../app/nav';
import { browserBack } from '../../app/goBack';
import type { ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useStickyState } from '../../app/store';
import { Pill } from '../../components/Pill';
import { useToast } from '../../components/Toast';
import { EraseButton, notSynced } from '../settings/SignOut';
import { Button } from '../../components/ds/Button';
import { ListRow } from '../../components/ds/Layout';
import { Tour } from '../../tour/load';
import { setupFinished } from '../../tour/progress';
import { CalendarHours } from './CalendarHours';
import { AT, linesOf, saveLeft, saveThoughts, TYPED, TYPING } from './thoughts';
import type { Thought } from './thoughts';
import './setup.css';

type Step = 'welcome' | 'hours' | 'mind';
const STEPS: readonly Step[] = ['welcome', 'hours', 'mind'];

/** On the web, the browser's Back goes back a page of setup, as its own Back does, rather than leaving the app. */
function useBrowserBack(page: RefObject<HTMLElement | null>, depth: number, back: () => void) {
  const { platform } = useApp();
  const latest = useRef({ depth, back });
  latest.current = { depth, back };
  const history = useRef<ReturnType<typeof browserBack> | null>(null);
  useEffect(() => {
    if (platform.kind !== 'web') return;
    const kept = (history.current = browserBack({ depth: () => latest.current.depth, page: () => page.current, back: () => flushSync(() => latest.current.back()) }));
    return () => kept.stop();
  }, [platform, page]);
  useEffect(() => history.current?.sync(), [depth]);
}

/**
 * Finishes signing out of a browser, and again once what was left has synced, but never during a sign-in, which it would
 * end. Says whether it's still at it, which it stays once the tab is on its way to the sign-in service.
 */
function useSigningOut(state: 'pressed' | 'done' | null, left: number, signingIn: boolean): { busy: boolean; finish(): void } {
  const { sync } = useApp();
  const toast = useToast();
  const [at, setAt] = useState<'waiting' | 'busy' | 'ended'>('waiting');
  const finish = () => {
    setAt('busy');
    void sync?.signingOut
      .finish()
      .catch((error: unknown) => {
        console.error('Signing out failed', error);
        toast.show("That didn't work. Try again.");
      })
      .then(() => setAt('ended'));
  };
  const pressed = state === 'pressed' && !signingIn;
  const none = left === 0;
  useEffect(() => {
    if (pressed) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressed, none]);
  return { busy: at === 'busy' || (pressed && at === 'waiting'), finish };
}

export default function Screen(props: ScreenProps) {
  const { layout } = props;
  const { db, clock, sync, platform } = useApp();
  // The web app keeps its data in one browser, so it signs in first. Dev builds keep Skip: the browser tests stand in for
  // the apps there.
  const canSkip = platform.kind !== 'web' || import.meta.env.DEV;
  // Kept on this device, since signing in and connecting leave for the browser and the OS may close the app meanwhile.
  const [saved, setStep] = useStickyState<Step>(AT, 'welcome');
  const { data } = useQuery(
    async (sql) => {
      const out = (await sync?.signingOut.state(sql)) ?? null;
      return {
        status: await syncStatus(sql),
        signingIn: !!(await getMeta(sql, META.signingIn)),
        out,
        left: sync && out ? (await sync.signingOut.unsynced()).length : 0,
      };
    },
    [sync],
    { status: true },
  );
  const out = data?.out ?? null;
  const signingOut = useSigningOut(out, data?.left ?? 0, !!data?.signingIn);
  const signedIn = !!data && !out && isSignedIn(data.status);
  // One kept from before the steps were these gives way to the hours.
  const step = out ? 'welcome' : STEPS.includes(saved) ? saved : 'hours';
  const index = STEPS.indexOf(step);
  const page = useRef<HTMLDivElement>(null);
  useBrowserBack(page, index, () => setStep(STEPS[index - 1]!));
  // Kept too, as connecting Google Calendar can leave the page and come back to it.
  const [title, setTitle] = useStickyState(TYPING, '');
  const [items, setItems] = useStickyState<Thought[]>(TYPED, []);
  const [said, setSaid] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  // Focus follows the step, so keyboards and screen readers land on the new one. The last step focuses its field.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [step]);
  // Signed out, on its title, for screen readers to say so.
  const signedOut = !!out && !signingOut.busy;
  useEffect(() => {
    if (signedOut) heading.current?.focus();
  }, [signedOut]);
  const finish = useMutation(async (w, all: readonly Thought[]) => {
    await saveThoughts(w, all);
    await updateSettings(w, { setup_done_at: nowInstant(clock) });
    return true;
  });
  const withLines = (text: string): Thought[] => [...items, ...linesOf(text).map((line) => ({ id: newId(clock), text: line }))];
  const addLines = (text: string) => {
    const lines = linesOf(text);
    if (!lines.length) return;
    setItems(withLines(text));
    setSaid(lines.length === 1 ? `Added ${lines[0]}` : `${lines.length} added`);
  };
  const add = () => {
    addLines(title);
    setTitle('');
    field.current?.focus();
  };
  // What's typed goes to the Inbox whichever way they leave. It's all kept here until it's saved, the line being typed with
  // the rest. The app can come without a press here, as when signing in brings an account set up before.
  useEffect(() => {
    start.flow = start.route = undefined;
    return () => void saveLeft(db, clock);
  }, [db, clock]);
  const saving = useRef(false);
  const done = async (then: 'planning' | 'goals' | null) => {
    if (saving.current) return;
    saving.current = true;
    const all = withLines(title);
    setItems(all);
    setTitle('');
    start.flow = then === 'planning' ? { area: 'planning', params: {} } : undefined;
    start.route = then === 'goals' ? { area: 'plan', params: {} } : undefined;
    setupFinished(true);
    const saved = await finish.run(all);
    saving.current = false;
    if (saved) return reached('app.setup.finished');
    setupFinished(false);
  };
  if (!data) return null;
  const btn = { className: layout === 'phone' ? 'grow' : undefined };
  const go = (label: string, primary = true) => (
    <Button {...btn} variant={primary ? 'primary' : 'secondary'} type="button" onClick={() => setStep('hours')}>
      {label}
    </Button>
  );

  // Back from the browser, the sign-in and its first sync take a moment; the account's data may skip the rest of setup.
  if (step === 'welcome' && (data.signingIn || signingOut.busy)) {
    return (
      <div className={`${layout === 'phone' ? 'stack setup' : 'wrap stack setup'} welcome`}>
        <p className="signing" role="status">
          <span className="spinner" aria-hidden="true" />
          {data.signingIn ? 'Signing in…' : 'Signing out…'}
        </p>
      </div>
    );
  }
  return (
    <>
      <div ref={page} className={`${layout === 'phone' ? 'stack setup' : 'wrap stack setup'}${step === 'welcome' ? ' welcome' : step === 'mind' ? ' mindstep' : ''}`}>
        {!out && <p className="small quiet">{`Step ${index + 1} of ${STEPS.length}`}</p>}
        {step === 'welcome' && (
          <>
            <h1 ref={heading} tabIndex={-1}>
              {out ? 'Signed out' : 'Welcome'}
            </h1>
            {data.status.lastError === 'account_deleted' && (
              <p className="small" role="status">
                Your account and its data were deleted, from Multiscale and from this device.
              </p>
            )}
            {!out && <p>Sign in to sync your plans between your devices.</p>}
            {out && data.left > 0 && <p>{`${notSynced(data.left)}.`}</p>}
            {signedIn && (
              <div>
                <Pill tone="green">Signed in</Pill>
              </div>
            )}
            <div className="row">
              {sync && !signedIn ? (
                <>
                  {/* Signed out, it asks for the password, though the sign-in service may still know this browser. */}
                  <Button {...btn} variant="primary" type="button" onClick={() => void sync.signIn({ again: !!out })}>
                    Sign in
                  </Button>
                  {!out && canSkip && go('Skip', false)}
                  {out === 'pressed' && <EraseButton onErase={signingOut.finish} />}
                </>
              ) : (
                go('Next')
              )}
            </div>
          </>
        )}
        {step === 'hours' && <CalendarHours layout={layout} heading={heading} onBack={() => setStep('welcome')} onDone={() => setStep('mind')} />}
        {step === 'mind' && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            {/* The last step focuses its field, which the question names. */}
            <h1 id="mind-q">
              What's on your mind?
            </h1>
            <div className="mindadd" data-tour="mind-add">
              <input
                ref={field}
                className="field"
                aria-labelledby="mind-q"
                value={title}
                enterKeyHint="enter"
                onChange={(event) => setTitle(event.target.value)}
                // Return in an empty field starts planning, as the filled button suggests; the form's Add is disabled then.
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || title.trim() || !items.length) return;
                  event.preventDefault();
                  done('planning');
                }}
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text');
                  if (!text.includes('\n')) return;
                  event.preventDefault();
                  addLines(text);
                }}
                autoFocus
              />
              <Button type="submit" disabled={!title.trim()}>
                Add
              </Button>
            </div>
            {items.length > 0 && (
              // WebKit drops a list's role when its bullets are hidden, so the role is given back.
              <ul className="card mindlist" role="list" aria-label="On your mind">
                {items.map((item) => (
                  <li key={item.id}>
                    <ListRow
                      title={item.text}
                      trailing={
                        <Button
                          variant="icon"
                          className="plain"
                          icon="close"
                          type="button"
                          label={`Remove ${item.text}`}
                          onClick={() => {
                            setItems(items.filter((x) => x.id !== item.id));
                            setSaid(`Removed ${item.text}`);
                            field.current?.focus();
                          }}
                        />
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            <div className="sr" role="status" aria-live="polite">
              {said}
            </div>
            <div className="row">
              <Button {...btn} type="button" onClick={() => setStep('hours')}>
                Back
              </Button>
              <Button {...btn} variant="primary" type="button" disabled={!items.length && !title.trim()} onClick={() => done('planning')}>
                Start planning
              </Button>
            </div>
            <div className="row mindother">
              <Button variant="quiet" type="button" onClick={() => done(null)}>
                Skip
              </Button>
              <Button variant="quiet" type="button" onClick={() => done('goals')}>
                Set up goals myself
              </Button>
            </div>
          </form>
        )}
      </div>
      <Tour setup />
    </>
  );
}
