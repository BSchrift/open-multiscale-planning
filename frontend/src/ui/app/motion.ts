// The app's own motion between two states, drawn by styles/motion.css: rows fading in as a list shows more of them, and
// the screen changing, between tabs and into a page and back out of one. As the screen changes the new page, the live
// one, fades in over the page left, which stays drawn under it, out of reach and read by nothing, until it has come in.
// The new page takes taps, focus and what a screen reader reads from its first frame. The way the screen moved is marked
// on it too (data-enter), though each way fades alike.

export type ScreenMotion = 'tab' | 'forward' | 'back';

/** With reduced motion nothing slides, grows or fades on its own. */
export const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A change of screen: the way it went, and what lets each page it left go once the new page has come in. */
export interface ScreenMove {
  way: ScreenMotion;
  leaving: (() => void)[];
  entered: boolean;
  over: boolean;
}

/** The change being drawn now, from nav.tsx's saying it until its drawing ends. */
let coming: ScreenMove | null = null;
/** The latest change still under way. */
let moving: ScreenMove | null = null;
/** Which change is bringing a page in, as a later one takes over. */
const entering = new WeakMap<HTMLElement, ScreenMove>();

const ms = (token: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(token)) || 0;

function end(move: ScreenMove): void {
  move.over = true;
  for (const go of move.leaving.splice(0)) go();
  if (moving === move) moving = null;
}

/** Says which way the change drawn next moves the screen, or that it doesn't (nav.tsx). */
export function screenMoves(way: ScreenMotion | null): void {
  coming = way && !still() ? { way, leaving: [], entered: false, over: false } : null;
}

/**
 * The change being drawn now, if it moves the screen, which starts it: the change before it ends, and the pages that one
 * left go at once. A page it shows that hasn't drawn by --dur-medium, its code or its data still coming, is just there
 * once it has, and the page left goes then.
 */
export function screenMove(): ScreenMove | null {
  const move = coming;
  if (move && moving !== move) {
    if (moving) end(moving);
    moving = move;
    setTimeout(() => move.entered || end(move), ms('--dur-medium'));
  }
  return move;
}

/** Brings a page in the way its change went, over the pages that change left. */
export function enterScreen(page: HTMLElement, move = screenMove()): void {
  if (!move) return;
  if (move.over || typeof page.getAnimations !== 'function') return end(move);
  move.entered = true;
  entering.set(page, move);
  delete page.dataset.leave;
  // Off and on again, read between, so a page still coming in starts over.
  delete page.dataset.enter;
  void getComputedStyle(page).animationName;
  page.dataset.enter = move.way;
  void Promise.allSettled(page.getAnimations().map((a) => a.finished)).then(() => {
    if (entering.get(page) === move) delete page.dataset.enter;
    end(move);
  });
}

/** Whether a page has drawn anything, which a screen still waiting for its code or its data hasn't. */
const drawn = (page: HTMLElement) => !!page.querySelector(':scope > :not(.backbtn)');

/**
 * Brings a page in as it's shown (Shell.tsx), once it has drawn something, so it never comes in empty. One that hasn't
 * drawn by --dur-medium is just there once it has.
 */
export function showScreen(page: HTMLElement): void {
  const move = screenMove();
  if (!move || drawn(page)) return enterScreen(page, move);
  const watch = new MutationObserver(() => {
    if (!drawn(page)) return;
    watch.disconnect();
    enterScreen(page, move);
  });
  watch.observe(page, { childList: true });
  move.leaving.push(() => watch.disconnect());
}

function hold(move: ScreenMove, page: HTMLElement, gone: () => void): void {
  entering.delete(page);
  delete page.dataset.enter;
  page.dataset.leave = '';
  move.leaving.push(() => {
    delete page.dataset.leave;
    gone();
  });
}

/** Holds a page the screen moved from where it is, under the page coming in, until that has come in; then `gone`. */
export function leaveScreen(page: HTMLElement, gone: () => void): void {
  const move = screenMove();
  if (!move || move.over) return gone();
  hold(move, page, gone);
}

/**
 * Leaves a still copy of a page taken away as it's shown, as back takes its page away, under the page coming in until
 * that has come in. Its ids, names and region are the live page's, so the copy has none, and it's read by nothing.
 */
export function leaveCopy(page: HTMLElement): void {
  const [move, parent, top] = [screenMove(), page.parentElement, page.scrollTop];
  if (!move || !parent) return;
  // Copied once it has gone, so a page that stays, as one React takes away and puts back in development, isn't.
  queueMicrotask(() => {
    if (page.isConnected || move.over) return;
    const copy = page.cloneNode(true) as HTMLElement;
    for (const el of [copy, ...copy.querySelectorAll('[id], [name]')]) {
      el.removeAttribute('id');
      el.removeAttribute('name');
    }
    for (const name of ['role', 'aria-label', 'tabindex']) copy.removeAttribute(name);
    copy.setAttribute('aria-hidden', 'true');
    copy.setAttribute('inert', '');
    parent.append(copy);
    // shortcut: only the page's own scroll is kept; a box scrolled inside it shows from its start while it goes. Copy
    // those too if a page taken away ever has one.
    copy.scrollTop = top;
    hold(move, copy, () => copy.remove());
  });
}

/**
 * Watches a list for the rows a change is about to show among the others, as Show done does, and gives what fades them in
 * once the change is drawn. Rows that go, go at once.
 */
export function arrivals(list: HTMLElement): () => void {
  const added: Node[] = [];
  const watch = new MutationObserver((records) => records.forEach((r) => added.push(...r.addedNodes)));
  if (!still()) watch.observe(list, { childList: true });
  return () => {
    for (const r of watch.takeRecords()) added.push(...r.addedNodes);
    watch.disconnect();
    for (const row of added) {
      if (!(row instanceof HTMLElement) || typeof row.getAnimations !== 'function') continue;
      row.dataset.arrive = '';
      void Promise.allSettled(row.getAnimations().map((a) => a.finished)).then(() => delete row.dataset.arrive);
    }
  };
}
