import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { giveBack } from './giveBack';

// WebKit doesn't focus a button you tap, so the opener is the last button pressed, until a key is used instead. The
// screens' data modules load this with the week grid, and run with no page in the tests of a long history.
let pressed: HTMLElement | null = null;
globalThis.document?.addEventListener('pointerdown', (event) => void (pressed = (event.target as Element).closest?.<HTMLElement>('button,a[href]') ?? null), true);
globalThis.document?.addEventListener('keydown', () => void (pressed = null), true);

/** What has focus, or for an ⓘ's popover, which goes as focus leaves it, its button (ds/InfoTip.tsx). */
const focused = () => {
  const el = document.activeElement as HTMLElement | null;
  const tip = el?.closest('.infotip');
  return tip ? document.querySelector<HTMLElement>(`[aria-controls="${tip.id}"]`) : el;
};

/** What's open over the page, in the order it opened, with what the browser's Back does to it (app/goBack.ts). */
export const over: { el: HTMLElement; back(): void }[] = [];
/** Told as something opens over the page or closes. */
export const overChanged = new Set<() => void>();
/**
 * Has the browser's Back close this while it's open. Every popup, menu and list Esc closes says so here (over.test.ts). A
 * list passes the field it's under: in a page Back closes the list first, and in a popup the popup, list and all.
 */
export function useOver(ref: RefObject<HTMLElement | null>, back: () => void, open = true) {
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    const el = ref.current;
    if (!open || !el || (el instanceof HTMLInputElement && el.closest('[role="dialog"]'))) return;
    const mine = { el, back: () => latest.current() };
    const tell = () => overChanged.forEach((f) => f());
    over.push(mine);
    tell();
    return () => {
      over.splice(over.indexOf(mine), 1);
      tell();
    };
  }, [ref, open]);
}

/**
 * Traps Tab inside a dialog, but for a toast's Undo, closes on Esc, and returns focus to where it was on close. A
 * dialog that isn't modal, such as desktop's corner prompt, passes `modal: false`: Tab goes in and out of it as the
 * page's order has it, and it takes focus only with `focus`, when the person asked for it. The browser's Back closes it as
 * Esc does, unless `onBack` says what Back does instead.
 */
export function useDialogFocus<E extends HTMLElement>(onClose: () => void, opts: { modal?: boolean; focus?: boolean; onBack?: () => void } = {}) {
  const modal = opts.modal ?? true;
  const focus = opts.focus ?? modal;
  const ref = useRef<E>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useOver(ref, opts.onBack ?? onClose, modal);
  // Read while rendering, before an autoFocus field inside can take focus. A menu's item, or a block's card
  // (crowd/Lift.tsx), goes as it's chosen, so a dialog it opens goes back to where its opener put focus instead.
  const [returnTo] = useState(() => (pressed?.isConnected && !pressed.closest('[role="menu"], .liftcards') ? pressed : focused()));
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const focusables = () =>
      Array.from(
        element.querySelectorAll<HTMLElement>('a[href],button:not([disabled]):not([tabindex="-1"]),input:not([disabled]):not([hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'),
      );
    // The dialog itself takes focus unless something inside asked for it with autoFocus, so Enter can't fire a button.
    if (focus && !element.contains(document.activeElement)) element.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        // Held down, it closes one thing, not each thing under it in turn.
        if (!event.repeat) close.current();
      } else if (event.key === 'Tab' && modal) {
        const items = focusables();
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) {
          event.preventDefault();
        } else if (event.shiftKey && (document.activeElement === first || document.activeElement === element)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          // A toast's Undo sits outside, after the last control, so Tab reaches it before going round.
          const undo = document.querySelector<HTMLElement>('.toast .toastact');
          (undo && !element.contains(undo) ? undo : first).focus();
        }
      }
    };
    element.addEventListener('keydown', onKey);
    return () => {
      element.removeEventListener('keydown', onKey);
      // Only once the dialog has gone: StrictMode also runs this cleanup on mount, with the dialog still there. And
      // only if focus went with it, so a dialog closing on its own (a sync answered it) leaves your typing alone.
      const lost = !document.activeElement || document.activeElement === document.body;
      if (!element.isConnected && lost) {
        if (returnTo?.isConnected) giveBack(returnTo);
        // What opened it can be gone, such as a card drawn again, or take no focus: focus then stays in the dialog
        // under this one, if there is one.
        if (!document.activeElement || document.activeElement === document.body) [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].at(-1)?.focus();
      }
    };
  }, []);
  return ref;
}
