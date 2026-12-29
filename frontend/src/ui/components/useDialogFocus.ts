import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { FlowFrame, PaneShown } from '../app/nav';

// WebKit doesn't focus a button you tap, so the opener is the last button pressed, until a key is used instead.
let pressed: HTMLElement | null = null;
document.addEventListener('pointerdown', (event) => void (pressed = (event.target as Element).closest?.<HTMLElement>('button,a[href]') ?? null), true);
document.addEventListener('keydown', () => void (pressed = null), true);

// The one layer stack. Every layer over the page (a sheet, a dialog, a popover, a menu, Process, Capture, Search) joins
// it as it opens, numbered in data-layer. While one is open everything beside the top one is inert, the layers under it
// too, so nothing behind can be reached by any means, but for live regions, so a toast's Undo stays in reach. The top is
// the newest, but for a page's own sheet drawn again under a task's popup, as its card comes back with an Undo: a layer
// in an overlay is over one in a flow, and that's over one on a page.
interface Layer {
  el: HTMLElement;
  n: number;
  level: number;
}
let opened = 0;
const stack: Layer[] = [];
/** What the top layer has made inert. */
let around: HTMLElement[] = [];

const isOver = (a: Layer, b: Layer) => b.el.contains(a.el) || (!a.el.contains(b.el) && (a.level - b.level || a.n - b.n) > 0);

/** The layer on top, of those in sight. */
export const topLayer = () => stack.reduce<Layer | null>((top, layer) => (!top || isOver(layer, top) ? layer : top), null)?.el ?? null;

/** What stays live beside an open layer: its own scrim, and live regions such as the toast's. */
const SPARED = '.scrim, .menucatch, [data-live]';

/**
 * Makes everything beside the top layer inert, walking up from it to the layout's root: at each level its siblings go
 * inert, sparing its scrim and live regions. Done afresh as each layer comes or goes, and lifts only what it set.
 */
function settle() {
  for (const el of around) el.removeAttribute('inert');
  around = [];
  const top = topLayer();
  const root = top?.closest<HTMLElement>('[data-layout]');
  for (let node = top; node && node !== root && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || !(sibling instanceof HTMLElement) || sibling.hasAttribute('inert') || sibling.matches(SPARED)) continue;
      sibling.setAttribute('inert', '');
      around.push(sibling);
    }
  }
}

/**
 * Joins the layer stack, unless `modal` is false, and out of it while `inert` is false or its pane is out of sight, which
 * leaves the page live. Returns what takes it out at once, for a layer whose closing puts focus back before it has gone.
 */
export function useLayer(ref: RefObject<HTMLElement | null>, { modal = true, inert = true } = {}): () => void {
  const shown = useContext(PaneShown);
  const flow = useContext(FlowFrame);
  const level = shown !== null ? 0 : flow ? 1 : 2;
  const leave = useRef(() => {});
  const joins = modal && inert && shown !== false;
  useEffect(() => {
    if (modal && ref.current) ref.current.dataset.layer = String(++opened);
  }, [ref, modal]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !joins) return;
    const layer = { el, n: Number(el.dataset.layer), level };
    stack.push(layer);
    settle();
    leave.current = () => {
      const at = stack.indexOf(layer);
      if (at < 0) return;
      stack.splice(at, 1);
      settle();
    };
    return () => leave.current();
  }, [ref, joins, level]);
  return useCallback(() => leave.current(), []);
}

// The parts open inside a layer that aren't layers themselves: a list under a field, a form opened in place. The same
// stack dismisses them: whatever would close the layer, Esc, a press on its scrim or a drag down, closes the newest part
// open in it first.
interface Part {
  el: HTMLElement;
  close(): void;
}
const parts: Part[] = [];

/** While `close` is given, the part is on the dismiss stack. */
export function useDismiss(ref: RefObject<HTMLElement | null>, close: (() => void) | null) {
  const run = useRef(close);
  run.current = close;
  const on = !!close;
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    const part = { el, close: () => run.current?.() };
    parts.push(part);
    return () => void parts.splice(parts.indexOf(part), 1);
  }, [ref, on]);
}

/** Closes the newest part open in a layer, if there's one: whether it did, so the layer stays. */
export function dismissPart(layer: HTMLElement | null): boolean {
  const part = parts.findLast((p) => layer && p.el.closest('[data-layer]') === layer);
  part?.close();
  return !!part;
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
        if (!dismissPart(element)) close.current();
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
