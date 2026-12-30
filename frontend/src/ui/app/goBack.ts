// Two more ways back from a page, each doing what its Back button does, asking first with changes not saved: Esc on a
// computer, once nothing else takes it, and on the web the browser's own Back (its button, a mouse's, Alt+Left or a swipe).

import { flushSync } from 'react-dom';
import { asksFirst } from '../components/editors/useLeave';
import { over, overChanged } from '../components/useDialogFocus';
import { heldPointers } from '../components/weekgrid/drop';
import { escFree, onLastEsc, showing } from './lastEsc';

export interface GoBack {
  /** How many pages there are to go back from, one after another, tabs crossed included. */
  depth(): number;
  /** The page shown, or null while a flow such as planning covers it. */
  page(): HTMLElement | null;
  /** Goes back a page, drawn before it returns. */
  back(): void;
}

/** Whether it went. */
function leave(on: GoBack): boolean {
  const page = on.page();
  if (!page || asksFirst(page)) return false;
  on.back();
  return true;
}

/** The page's own Cancel, Close or No, marked data-esc, while it's placing something or asking about a block just moved. */
const asked = (on: GoBack) => on.page()?.querySelector<HTMLElement>('[data-esc]') ?? null;

/** Esc answers what the page asks, or else goes back one page. Not held down, from a form, during a drag, or while a toast waits for it. */
export const escBack = (on: GoBack): (() => void) =>
  onLastEsc({
    takes: (event, focus) =>
      !!(asked(on) || (on.depth() > 0 && on.page())) &&
      escFree(focus) &&
      !(event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) &&
      !focus?.closest('form, .inlineform, .prompt') &&
      !heldPointers.size &&
      !document.querySelector('.toast[data-stays]'),
    act() {
      const answer = asked(on);
      if (answer) answer.click();
      else leave(on);
    },
  });

/** A step through the history hasn't landed yet, whichever screen's Back took it: signing out goes from the app's to setup's. */
let landing = false;

const heldNow = () => Number((history.state as { navDepth?: unknown } | null)?.navDepth) || 0;

/** What's open on top, such as Capture, a popup or a menu: not one hidden with the page it opened from. */
const onTop = () => over.filter(({ el }) => showing(el)).at(-1);

/**
 * Keeps an entry in the browser's history for each page there is to go back from, and one more while something is open
 * over the page, so the browser's Back closes that, or leaves one page, rather than the app. `sync` after the app's own
 * changes: what opens adds its entry, and what the app closes takes its entry with it. Forward has nothing to open, as a
 * page gone back from is gone, so it stays where the app is.
 *
 * An entry is only added after a press on the page. Chrome takes entries a page adds with none since the last Back for a
 * trap, and its Back then skips them all, and leaves the app. So what opens by itself takes up an entry Back just left,
 * where there is one, and else waits for the next press: until then, Back leaves as if it weren't open.
 */
export function browserBack(on: GoBack): { sync(): void; stop(): void } {
  // An app opened again on a page's entry, as a reload does, starts at a tab's first page, so it goes back to match.
  let held = heldNow();
  /** The furthest entry there is ahead. */
  let last = held;
  /** Whether the page was pressed since the last Back. */
  let pressed = navigator.userActivation?.hasBeenActive ?? true;
  /** Something opened by itself and waits for a press to have its entry. */
  let waiting = false;
  /** A step this took through the history hasn't landed yet, or a Back is being answered. What else changed is read after. */
  let going = landing;
  const go = (steps: number) => {
    going = landing = true;
    addEventListener('popstate', () => void (landing = false), { once: true, capture: true });
    history.go(steps);
  };
  const wanted = () => on.depth() + (onTop() ? 1 : 0);
  const sync = () => {
    if (going) return;
    const want = wanted();
    waiting = held < want && !pressed && last === held;
    if (held > want) go(want - held);
    else if (held < want && !pressed && !waiting) go(Math.min(want, last) - held);
    else if (held < want && pressed) {
      while (held < want) history.pushState({ ...(history.state as object | null), navDepth: ++held }, '');
      last = held;
    }
  };
  /** Once the change is made, since one thing can make way for another in it, such as a menu for the popup it opens. */
  let soon = false;
  const later = () => {
    if (soon) return;
    soon = true;
    queueMicrotask(() => {
      if (soon) sync();
      soon = false;
    });
  };
  const popped = () => {
    const was = held;
    held = heldNow();
    // Chrome may count a step back this took as a Back.
    if (!going || held < was) pressed = false;
    if (!going) {
      going = true;
      const top = held < wanted() ? onTop() : undefined;
      if (top) flushSync(top.back);
      else while (held < on.depth() && leave(on));
    }
    going = false;
    // It stayed, or something is still open, or it was Forward: the entries are still there to go to.
    sync();
  };
  // As the browser counts a press: Esc isn't one.
  const press = (event: Event) => {
    if (event instanceof KeyboardEvent && event.key === 'Escape') return;
    pressed = true;
    if (waiting) sync();
  };
  addEventListener('popstate', popped);
  addEventListener('pointerup', press, true);
  addEventListener('keydown', press, true);
  overChanged.add(later);
  sync();
  return {
    sync,
    stop() {
      removeEventListener('popstate', popped);
      removeEventListener('pointerup', press, true);
      removeEventListener('keydown', press, true);
      overChanged.delete(later);
      soon = false;
    },
  };
}
