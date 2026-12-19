import { useEffect, useRef, useState } from 'react';
import { openLayer, ownsKey, topLayer } from './layers';

// WebKit doesn't focus a button you tap, so the opener is the last button pressed, until a key is used instead.
let pressed: HTMLElement | null = null;
document.addEventListener('pointerdown', (event) => void (pressed = (event.target as Element).closest?.<HTMLElement>('button,a[href]') ?? null), true);
document.addEventListener('keydown', () => void (pressed = null), true);

/** What opened whatever is opening now: the last button pressed, else what has focus. */
export const opener = (): Element | null => (pressed?.isConnected ? pressed : document.activeElement);

/**
 * Traps Tab inside a dialog, but for a toast's Undo, closes on Esc, and returns focus to where it was on close. A modal
 * dialog is a layer (layers.ts): the rest of the screen is inert while it's open, lifted before focus goes back. A
 * dialog that isn't modal, such as desktop's corner prompt, passes `modal: false`: Tab goes in and out of it as the
 * page's order has it, and it takes focus only with `focus`, when the person asked for it. `layer: false` holds the
 * layer back while the dialog is out of sight, as a sheet is with the pane it opened from.
 */
export function useDialogFocus<E extends HTMLElement>(onClose: () => void, opts: { modal?: boolean; focus?: boolean; layer?: boolean } = {}) {
  const modal = opts.modal ?? true;
  const focus = opts.focus ?? modal;
  const layer = modal && (opts.layer ?? true);
  const ref = useRef<E>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Declared before the focus effect, so on close its cleanup runs first: inert lifts before focus returns.
  useEffect(() => {
    const element = ref.current;
    if (!element || !layer) return;
    return openLayer(element);
  }, [layer]);
  // Read while rendering, before an autoFocus field inside can take focus. A menu's item goes as it's chosen, so a
  // dialog it opens goes back to where the menu's opener put focus instead.
  const [returnTo] = useState(() => (pressed?.isConnected && !pressed.closest('[role="menu"]') ? pressed : (document.activeElement as HTMLElement | null)));
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const focusables = () =>
      Array.from(
        element.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'),
      );
    // The dialog itself takes focus unless something inside asked for it with autoFocus, so Enter can't fire a button.
    if (focus && !element.contains(document.activeElement)) element.focus();
    const onKey = (event: KeyboardEvent) => {
      // A layer inside this one, such as a sheet drawn in place in an overlay, has its keys to itself.
      if (!ownsKey(element, event)) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        close.current();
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
        if (returnTo?.isConnected) returnTo.focus?.();
        // What opened it can be gone, such as a card drawn again, or take no focus: focus then stays in the dialog
        // under this one, if there is one.
        if (!document.activeElement || document.activeElement === document.body) topLayer()?.focus();
      }
    };
  }, []);
  return ref;
}
