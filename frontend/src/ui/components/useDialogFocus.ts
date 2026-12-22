import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { PaneShown } from '../app/store';

// WebKit doesn't focus a button you tap, so the opener is the last button pressed, until a key is used instead.
let pressed: HTMLElement | null = null;
document.addEventListener('pointerdown', (event) => void (pressed = (event.target as Element).closest?.<HTMLElement>('button,a[href]') ?? null), true);
document.addEventListener('keydown', () => void (pressed = null), true);

// The one layer stack. Every layer over the page (a sheet, a dialog, a popover, a menu, Process, Capture, Search) takes
// the next number as data-layer, in the order they opened, so the newest is the one with the highest; only it answers
// Esc. While it's open the rest of the screen is inert, so nothing behind it can be reached by any means, but for live
// regions, so a toast's Undo stays in reach.
let opened = 0;

/** The newest open layer. */
export const topLayer = () =>
  [...document.querySelectorAll<HTMLElement>('[data-layer]')].reduce<HTMLElement | null>((top, el) => (!top || Number(el.dataset.layer) > Number(top.dataset.layer) ? el : top), null);

/** What stays live beside an open layer: its own scrim, and live regions such as the toast's. */
const SPARED = '.scrim, .menucatch, [data-live]';

/**
 * Makes everything beside the layer inert, walking up from it to the layout's root: at each level its siblings go inert,
 * sparing its scrim and live regions. Returns what it set, so closing lifts only that: a sheet over a sheet leaves the
 * lower one's set in place. Anything opened later as a layer of its own, such as a menu, is a new sibling outside the
 * set, so it stays live.
 */
function inertAround(element: HTMLElement): HTMLElement[] {
  const set: HTMLElement[] = [];
  const root = element.closest<HTMLElement>('[data-layout]');
  for (let node: HTMLElement | null = element; node && node !== root && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || !(sibling instanceof HTMLElement) || sibling.hasAttribute('inert') || sibling.matches(SPARED)) continue;
      sibling.setAttribute('inert', '');
      set.push(sibling);
    }
    if (node.parentElement === root) break;
  }
  return set;
}

/**
 * Joins the layer stack: data-layer on the element, and everything around it inert, unless `inert` is false. Returns
 * what lifts the inert at once, for a layer whose closing puts focus back before it has gone. A layer out of sight with
 * its pane leaves the page now shown alone.
 */
export function useLayer(ref: RefObject<HTMLElement | null>, { modal = true, inert: on = true } = {}): () => void {
  const shown = useContext(PaneShown) !== false;
  const lift = useRef(() => {});
  const inert = modal && on && shown;
  useEffect(() => {
    const element = ref.current;
    if (!element || !inert) return;
    const set = inertAround(element);
    lift.current = () => {
      for (const el of set.splice(0)) el.removeAttribute('inert');
    };
    return () => lift.current();
  }, [ref, inert]);
  useEffect(() => {
    if (modal && ref.current) ref.current.dataset.layer = String(++opened);
  }, [ref, modal]);
  return useCallback(() => lift.current(), []);
}

/**
 * Traps Tab inside a dialog, but for a toast's Undo, closes on Esc, and returns focus to where it was on close. A
 * dialog that isn't modal, such as desktop's corner prompt, passes `modal: false`: Tab goes in and out of it as the
 * page's order has it, and it takes focus only with `focus`, when the person asked for it. A modal one joins the layer
 * stack and answers only keys whose innermost layer is its own. `inert: false` leaves the page live for a while, as a
 * sheet stepped aside for a drag onto the page does. Inert lifts before focus goes back.
 */
export function useDialogFocus<E extends HTMLElement>(onClose: () => void, opts: { modal?: boolean; focus?: boolean; inert?: boolean } = {}) {
  const modal = opts.modal ?? true;
  const focus = opts.focus ?? modal;
  const ref = useRef<E>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Read while rendering, before an autoFocus field inside can take focus. A menu's item goes as it's chosen, so a
  // dialog it opens goes back to where the menu's opener put focus instead.
  const [returnTo] = useState(() => (pressed?.isConnected && !pressed.closest('[role="menu"]') ? pressed : (document.activeElement as HTMLElement | null)));
  // Before the effect below, so on close inert lifts before focus goes back.
  useLayer(ref, { modal, inert: opts.inert ?? true });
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
      // A key inside a layer opened in this one is that layer's.
      const own = (event.target as Element | null)?.closest?.('[data-layer]');
      if (modal && own && own !== element) return;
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
