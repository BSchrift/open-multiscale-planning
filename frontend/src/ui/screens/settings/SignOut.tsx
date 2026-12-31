// Signing out of a browser, which clears it (core/signOut.ts): a last sync, and a question when something is left. Of a
// Mac or an iPhone, which asks whether to keep the plan there. And the button that erases a device signed out already, on
// Settings and on the Signed out page.

import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { UploadState } from '../../../core/files';
import type { SyncErrorCode } from '../../../core/sync';
import type { PlatformKind } from '../../../platform/types';
import { PaneShown, useOverlay } from '../../app/nav';
import { useApp, useQuery } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';

const FAILED = "That didn't work. Try again.";
/** What the plan is on, after "this". */
const DEVICE: Record<PlatformKind, string> = { web: 'browser', electron: 'Mac', ios: 'iPhone', test: 'Mac' };

const changes = (n: number) => (n === 1 ? '1 change' : `${n} changes`);
/** '4 changes haven't synced', as the Signed out page says too. */
export const notSynced = (n: number) => `${changes(n)} ${n === 1 ? "hasn't" : "haven't"} synced`;

/** Why changes are left, and whether trying again can help. */
function reason(left: readonly string[], error: SyncErrorCode | null, upload: (id: string) => UploadState | null): { why: string; again: boolean } {
  const they = left.length === 1 ? "it hasn't synced." : "they haven't synced.";
  const plain = they[0]!.toUpperCase() + they.slice(1);
  if (error === 'offline') return { why: `You're offline, so ${they}`, again: false };
  if (error === 'too_large') return { why: 'One item is too long to sync.', again: false };
  if (error === 'clock_ahead') return { why: "This device's clock is ahead. Set the right time to sync.", again: true };
  if (error === 'update_required') return { why: 'Update Multiscale to sync.', again: false };
  if (error === 'sign_in_expired') return { why: plain, again: false };
  // Photos and files the server won't take, which another sync leaves as they are.
  const states = left.map((id) => upload(id)?.kind);
  if (states.every((kind) => kind === 'full')) return { why: 'Your storage is full.', again: false };
  if (states.every((kind) => kind === 'full' || kind === 'tooMany' || kind === 'refused' || kind === 'changed')) return { why: "They couldn't upload.".replace('They', left.length === 1 ? 'It' : 'They'), again: false };
  return { why: plain, again: true };
}

/** Asks as Delete does (DeleteQuestion.tsx): the question heads its sheet, and Cancel comes first, with focus. */
function Question(props: { asks: string; line?: string | null; onCancel(): void; children: ReactNode }) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  // Without scrolling to it, so at the larger text sizes the question is read from its top. Before the sheet takes focus
  // itself, after which WebKit scrolls to whatever has it by then.
  useLayoutEffect(() => cancel.current?.focus({ preventScroll: true }), []);
  return (
    <Sheet label={props.asks} {...(props.line ? { describedBy: id } : {})} onClose={props.onCancel}>
      {props.line && <p id={id}>{props.line}</p>}
      <div className="delqacts">
        <Button ref={cancel} type="button" onClick={props.onCancel}>
          Cancel
        </Button>
        {props.children}
      </div>
    </Sheet>
  );
}

type Left = { left: string[]; error: SyncErrorCode | null };

/**
 * Sign out, in a browser: syncs one last time, asks if something is left, then erases (Shell shows the page that does).
 * Cancel takes the place of what's before it meanwhile, so a second press where Sign out was doesn't press Cancel. onBusy
 * says when a press begins and ends: the button stays for all of it, whatever the sync finds.
 */
export function SignOutButton(props: { onBusy(busy: boolean): void; children: ReactNode }) {
  const { sync, history } = useApp();
  const { onBusy } = props;
  const toast = useToast();
  // 'pressed' until that's noted, which waits behind what the database is busy with. A tab closed meanwhile opens signed in,
  // so nothing says it's signing out yet.
  const [at, setAt] = useState<'pressed' | 'syncing' | Left | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Each press is its own, so one cancelled does nothing when its sync ends.
  const press = useRef<object | null>(null);
  const asked = useRef(false);
  const shown = useRef(true);
  // Another tab, or something open over Settings, such as Capture.
  const [pane, overlay] = [useContext(PaneShown), useOverlay()];
  const elsewhere = useRef(false);
  elsewhere.current = pane === false || !!overlay;
  // Focus goes back to the button once Cancel, which had it, has gone, but never from something else in use by then.
  const began = useRef(false);
  useEffect(() => {
    if (at === null && began.current && !elsewhere.current) button.current?.focus();
    began.current = at !== null;
    onBusy(at !== null);
  }, [at, onBusy]);
  // The page left with the question open: nobody answered it.
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      if (asked.current) void sync?.signingOut.cancel();
    };
  }, [sync]);
  if (!sync) return null;

  const stay = async () => {
    press.current = null;
    asked.current = false;
    // Its button is back once that's noted, so a tab closed after it opens signed in.
    try {
      await sync.signingOut.cancel();
    } finally {
      setAt(null);
    }
  };
  const goAhead = async (left: string[]) => {
    press.current = null;
    asked.current = false;
    history.clear();
    await sync.signingOut.confirm(left);
  };
  const failed = (error: unknown) => {
    console.error('Signing out failed', error);
    toast.show(FAILED);
    void stay().catch(() => undefined);
  };
  const signOut = async () => {
    const mine = (press.current = {});
    asked.current = false;
    setAt('pressed');
    const result = await sync.signingOut.start(() => press.current === mine && setAt('syncing'));
    if (press.current !== mine) return;
    // Gone on to something else, which may hold words not saved yet: nothing is erased, nor asked over it.
    if (!shown.current || elsewhere.current) {
      await stay();
      if (result.error !== 'sign_in_expired') toast.show("You're still signed in.");
      return;
    }
    if (!result.left.length) return goAhead([]);
    asked.current = true;
    setAt(result);
  };
  const run = (action: Promise<void>) => void action.catch(failed);

  const left = typeof at === 'string' ? null : at;
  const { why, again } = left ? reason(left.left, left.error, sync.files.state) : { why: '', again: false };
  return (
    <>
      <span className="sr" role="status">
        {at === 'syncing' ? 'Signing out' : ''}
      </span>
      {at === 'syncing' ? (
        <Button key="cancel" size="compact" type="button" autoFocus={!elsewhere.current} onClick={() => run(stay())}>
          Cancel
        </Button>
      ) : (
        props.children
      )}
      <Button ref={button} size="compact" type="button" disabled={typeof at === 'string'} onClick={() => run(signOut())}>
        {at === 'syncing' ? 'Signing out…' : 'Sign out'}
      </Button>
      {left && (
        <Question asks={`Sign out and lose ${changes(left.left.length)}?`} line={why} onCancel={() => run(stay())}>
          {again && (
            <Button variant="primary" type="button" onClick={() => run(signOut())}>
              Try again
            </Button>
          )}
          <Button variant="destructive" filled={!again} type="button" onClick={() => run(goAhead(left.left))}>
            Sign out anyway
          </Button>
        </Question>
      )}
    </>
  );
}

/** Sign out, on a Mac or an iPhone: asks whether to keep the plan there, as signing out always has, or erase it. */
export function AppSignOutButton() {
  const { sync, history, platform } = useApp();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  // Read again as syncs end, so a change on its way as the question opened isn't said to be lost.
  const { data: left = [] } = useQuery(async () => (await sync?.signingOut.unsynced()) ?? [], [sync], { status: true });
  if (!sync) return null;
  const run = (action: () => Promise<void>) => {
    setAsking(false);
    history.clear();
    void action().catch((error: unknown) => {
      console.error('Signing out failed', error);
      toast.show(FAILED);
    });
  };
  return (
    <>
      <Button
        size="compact"
        type="button"
        onClick={() => {
          if (left.length) void sync.syncNow();
          setAsking(true);
        }}
      >
        Sign out
      </Button>
      {asking && (
        <Question
          asks={`Keep your plan on this ${DEVICE[platform.kind]}?`}
          line={left.length > 0 ? `${notSynced(left.length)}. Erasing loses ${left.length === 1 ? 'it' : 'them'}.` : null}
          onCancel={() => setAsking(false)}
        >
          <Button type="button" onClick={() => run(sync.signOut)}>
            Sign out and keep it
          </Button>
          <Button variant="destructive" type="button" onClick={() => run(() => sync.signingOut.confirm(left))}>
            Sign out and erase it
          </Button>
        </Question>
      )}
    </>
  );
}

/** Erases a device that's signed out already, once asked. onErase runs once it's agreed. */
export function EraseButton(props: { size?: 'compact'; onErase?(): void }) {
  const { sync, history, platform } = useApp();
  const device = DEVICE[platform.kind];
  const toast = useToast();
  const [left, setLeft] = useState<string[] | null>(null);
  if (!sync) return null;
  const failed = (error: unknown) => {
    console.error('Erasing failed', error);
    toast.show(FAILED);
  };
  const erase = async (ids: string[]) => {
    setLeft(null);
    history.clear();
    await sync.signingOut.confirm(ids);
    props.onErase?.();
  };
  return (
    <>
      <Button size={props.size ?? 'default'} variant="destructive" type="button" onClick={() => void sync.signingOut.unsynced().then(setLeft, failed)}>
        {`Erase from this ${device}`}
      </Button>
      {left && (
        <Question
          asks={`Erase your plan from this ${device}?`}
          line={left.length > 0 ? `${notSynced(left.length)} and will be lost.` : null}
          onCancel={() => setLeft(null)}
        >
          <Button variant="destructive" filled type="button" onClick={() => void erase(left).catch(failed)}>
            Yes, erase
          </Button>
        </Question>
      )}
    </>
  );
}
