// Signing out of a browser, which clears it (core/signOut.ts): a last sync, a question when something is left, and the
// button that erases a browser signed out already, on Settings and on the Signed out page.

import { useContext, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { UploadState } from '../../../core/files';
import type { SyncErrorCode } from '../../../core/sync';
import { PaneShown, useOverlay } from '../../app/nav';
import { useApp } from '../../app/store';
import { Button } from '../../components/ds/Button';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';

const FAILED = "That didn't work. Try again.";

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

function Question(props: { label: string; asks: string; line?: string | null; onCancel(): void; children: ReactNode }) {
  const { layout } = useApp();
  const id = useId();
  return (
    <Sheet label={props.label} describedBy={id} onClose={props.onCancel}>
      <div id={id} className="stack8">
        <p className="strong">{props.asks}</p>
        {props.line && <p>{props.line}</p>}
      </div>
      <div className={layout === 'phone' ? 'stack8' : 'row'}>
        {props.children}
        <Button type="button" onClick={props.onCancel}>
          Cancel
        </Button>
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
  const [at, setAt] = useState<'syncing' | Left | null>(null);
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
    setAt('syncing');
    const result = await sync.signingOut.start();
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

  const { why, again } = at && at !== 'syncing' ? reason(at.left, at.error, sync.files.state) : { why: '', again: false };
  return (
    <>
      <span className="sr" role="status">
        {at === 'syncing' ? 'Signing out' : ''}
      </span>
      {at === 'syncing' ? (
        <Button key="cancel" size="compact" type="button" autoFocus onClick={() => run(stay())}>
          Cancel
        </Button>
      ) : (
        props.children
      )}
      <Button ref={button} size="compact" type="button" disabled={at === 'syncing'} onClick={() => run(signOut())}>
        {at === 'syncing' ? 'Signing out…' : 'Sign out'}
      </Button>
      {at && at !== 'syncing' && (
        <Question label="Sign out" asks={`Sign out and lose ${changes(at.left.length)}?`} line={why} onCancel={() => run(stay())}>
          {again && (
            <Button variant="primary" type="button" onClick={() => run(signOut())}>
              Try again
            </Button>
          )}
          <Button variant="destructive" filled={!again} type="button" onClick={() => run(goAhead(at.left))}>
            Sign out anyway
          </Button>
        </Question>
      )}
    </>
  );
}

/** Erases a browser that's signed out already, once asked. onErase runs once it's agreed. */
export function EraseButton(props: { size?: 'compact'; onErase?(): void }) {
  const { sync, history } = useApp();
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
        Erase from this browser
      </Button>
      {left && (
        <Question
          label="Erase"
          asks="Erase your plan from this browser?"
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
