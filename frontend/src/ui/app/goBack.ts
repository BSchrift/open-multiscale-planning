// Two more ways back from a page, each doing what its Back button does, asking first with changes not saved: Esc on a
// computer, once nothing else takes it, and on the web the browser's own Back (its button, a mouse's, Alt+Left or a swipe).

import { asksFirst } from '../components/editors/useLeave';
import { heldPointers } from '../components/weekgrid/drop';
import { escFree, onLastEsc, OPEN } from './lastEsc';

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

const heldNow = () => Number((history.state as { navDepth?: unknown } | null)?.navDepth) || 0;

/**
 * Keeps an entry in the browser's history for each page there is to go back from, so the browser's Back leaves one page
 * rather than the app. `sync` after the app's own changes: a page opened adds its entry, and one left in the app takes its
 * entry with it. Forward has nothing to open, as a page gone back from is gone, so it stays where the app is.
 */
export function browserBack(on: GoBack): { sync(): void; stop(): void } {
  // An app opened again on a page's entry, as a reload does, starts at a tab's first page, so it goes back to match.
  let held = heldNow();
  const sync = () => {
    const depth = on.depth();
    while (held < depth) history.pushState({ ...(history.state as object | null), navDepth: ++held }, '');
    if (held > depth) {
      history.go(depth - held);
      held = depth;
    }
  };
  /** Something open over the page goes first, as Esc would have it. */
  const closed = () => {
    const top = [...document.querySelectorAll(OPEN)].at(-1);
    top?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return !!top;
  };
  const popped = () => {
    held = heldNow();
    while (held < on.depth() && !closed() && leave(on));
    // The page stayed, or it was Forward: its entries are still there to go to.
    if (held !== on.depth()) {
      history.go(on.depth() - held);
      held = on.depth();
    }
  };
  addEventListener('popstate', popped);
  sync();
  return { sync, stop: () => removeEventListener('popstate', popped) };
}
