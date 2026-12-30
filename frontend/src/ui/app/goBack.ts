// Two more ways back from a page, each doing what its Back button does, asking first with changes not saved: Esc on a
// computer, once nothing else takes it, and on the web the browser's own Back (its button, a mouse's, Alt+Left or a swipe).

import { flushSync } from 'react-dom';
import { asksFirst } from '../components/editors/useLeave';
import { overChanged } from '../components/useDialogFocus';
import { heldPointers } from '../components/weekgrid/drop';
import { escFree, onLastEsc } from './lastEsc';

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

/** What's open on top, such as Capture, a popup or a menu, or null: not one hidden with the tab it opened from, nor desktop's corner prompt. */
const onTop = () => [...document.querySelectorAll<HTMLElement>('[role=dialog]:not(.prompt), [role=menu]')].filter((e) => getComputedStyle(e).visibility !== 'hidden').at(-1) ?? null;

/**
 * Keeps an entry in the browser's history for each page there is to go back from, and one more while something is open
 * over the page, so the browser's Back closes that as Esc does, or leaves one page, rather than the app. `sync` after the
 * app's own changes: what opens adds its entry, and what the app closes takes its entry with it. Forward has nothing to
 * open, as a page gone back from is gone, so it stays where the app is.
 */
export function browserBack(on: GoBack): { sync(): void; stop(): void } {
  // An app opened again on a page's entry, as a reload does, starts at a tab's first page, so it goes back to match.
  let held = heldNow();
  /** A step this took through the history hasn't landed yet. What else changed is read once it has. */
  let going = false;
  const go = (steps: number) => {
    going = true;
    history.go(steps);
  };
  const wanted = () => on.depth() + (onTop() ? 1 : 0);
  const sync = () => {
    if (going) return;
    const want = wanted();
    while (held < want) history.pushState({ ...(history.state as object | null), navDepth: ++held }, '');
    if (held > want) go(want - held);
  };
  const popped = () => {
    held = heldNow();
    if (going) {
      going = false;
      return sync();
    }
    const top = held < wanted() ? onTop() : null;
    if (top) flushSync(() => top.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    else while (held < on.depth() && leave(on));
    // It stayed, or something is still open, or it was Forward: the entries are still there to go to.
    if (held !== wanted()) go(wanted() - held);
  };
  addEventListener('popstate', popped);
  overChanged.add(sync);
  sync();
  return {
    sync,
    stop() {
      removeEventListener('popstate', popped);
      overChanged.delete(sync);
    },
  };
}
