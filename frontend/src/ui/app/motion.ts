// The app's own motion between two states, drawn by styles/motion.css: rows fading in as a list shows more of them, and
// the screen sliding as it changes. Into a page, the new one pushes in from the right over the page left, which moves a
// third of the way left and dims under it, and back reverses that. Between tabs, the new page comes in from the side its
// tab is on and pushes the page left out the other. The page left stays drawn, out of reach and read by nothing, until
// the new one has come in. The new page takes taps, focus and what a screen reader reads from its first frame. The way
// each moves is data from the navigation (nav.tsx), never a guess from timing. On phone a finger can move back's motion by
// hand (swipeBack.ts).

/** Into a page and back out of one, or to a tab further right (or down the sidebar) and to one further left (or up). */
export type ScreenMotion = 'forward' | 'back' | 'next' | 'previous';

/** With reduced motion nothing slides, grows or fades on its own. */
export const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Fades a toast out where it was as its words leave the page, by a still copy of it (.toastgone and .pktoastgone in
 * shell.css): out of reach, read by nothing, and gone once it has faded. The toast itself goes at once, so nothing waits
 * for the fade. Called before the page changes, while the toast is still whole. If the words stay after all, as when
 * React's strict mode only tries taking them away, there's no copy.
 */
export function fadeAway(toast: HTMLElement, words: HTMLElement): void {
  const frame = toast.closest('[data-layout]');
  if (!frame || still()) return;
  // Taken away in the frame it was shown in, before it was painted, there's nothing to fade.
  if (toast.getAnimations?.().some((a) => !a.currentTime)) return;
  const { left, top, width, height } = toast.getBoundingClientRect();
  const copy = toast.cloneNode(true) as HTMLElement;
  // .toast becomes .toastgone, so whatever looks for the toast on screen never finds one that has gone.
  copy.className = copy.className.replace(/^\S+/, '$&gone');
  copy.removeAttribute('role');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
  Object.assign(copy.style, { position: 'fixed', inset: `${top}px auto auto ${left}px`, width: `${Math.ceil(width)}px`, height: `${height}px`, maxWidth: 'none', transform: 'none' });
  const { scrollTop } = toast;
  // After the change is made and before it's painted, so the copy takes the toast's place in the same frame.
  queueMicrotask(() => {
    if (words.isConnected) return;
    frame.append(copy);
    copy.scrollTop = scrollTop;
    const fading = copy.getAnimations?.() ?? [];
    void Promise.allSettled(fading.map((a) => a.finished)).then(() => copy.remove());
  });
}

/** A change of screen: the way it went, the page it brings in, and the pages it left, each with what lets it go. */
interface ScreenMove {
  way: ScreenMotion;
  page: HTMLElement | null;
  left: Map<HTMLElement, () => void>;
  /** Where each page the change before was moving had got to as this one took over, as a share of its width. */
  at: Map<HTMLElement, string>;
  /** What else to stop as it ends, such as waiting for a page to draw. */
  stops: (() => void)[];
  over: boolean;
}

/** The change being drawn now, from nav.tsx's saying it until its drawing ends. */
let coming: ScreenMove | null = null;
/** The latest change still under way. */
let moving: ScreenMove | null = null;
/** Which change is bringing a page in, as a later one takes over. */
const entering = new WeakMap<HTMLElement, ScreenMove>();

/** A duration token, in milliseconds. A build writes 200ms as .2s. */
export function ms(token: string): number {
  const written = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  return (parseFloat(written) || 0) * (/[\d.]s$/.test(written) ? 1000 : 1);
}

/** How far a page is from where it rests, as a share of its width, as a change takes it over part way. */
function offset(page: HTMLElement): string {
  const [r, area] = [page.getBoundingClientRect(), page.parentElement];
  const from = area ? area.getBoundingClientRect().left + area.clientLeft : r.left;
  return `${r.width ? Math.round(((r.left - from) / r.width) * 1000) / 10 : 0}%`;
}

/** What a page floats on the window, Inbox's Process button and Search's field, which keep their place on the page as it moves. */
const FLOATS = '.tray, .srdock';

/**
 * Starts a page where the change says, or where it had got to, and keeps what it floats on the window in its place by
 * the page's scroll. Each is set where it's read, as setting one on the page would restyle everything in it.
 */
function place(page: HTMLElement, at: string | undefined): void {
  if (at) page.style.setProperty('--from', at);
  else page.style.removeProperty('--from');
  for (const float of page.querySelectorAll<HTMLElement>(FLOATS)) float.style.setProperty('--scrolled', `${page.scrollTop}px`);
}

function settle(page: HTMLElement): void {
  page.style.removeProperty('--from');
  for (const float of page.querySelectorAll<HTMLElement>(FLOATS)) float.style.removeProperty('--scrolled');
}

function end(move: ScreenMove): void {
  move.over = true;
  for (const stop of move.stops.splice(0)) stop();
  for (const [page, gone] of move.left) {
    delete page.dataset.leave;
    settle(page);
    gone();
  }
  move.left.clear();
  if (moving === move) moving = null;
}

/** Says which way the change drawn next moves the screen, or that it doesn't (nav.tsx). */
export function screenMoves(way: ScreenMotion | null): void {
  coming = way && !still() ? { way, page: null, left: new Map(), at: new Map(), stops: [], over: false } : null;
}

/**
 * The change being drawn now, if it moves the screen, which starts it. A change still under way hands over: each page it
 * moved carries on from where it is, and the pages it left go on leaving with this one. A page it shows that hasn't
 * drawn by --dur-medium, its code or its data still coming, is just there once it has, and the pages left go then.
 */
export function screenMove(): ScreenMove | null {
  const move = coming;
  if (move && moving !== move) {
    const was = moving;
    moving = move;
    if (was) {
      for (const page of [was.page, ...was.left.keys()]) if (page?.isConnected) move.at.set(page, offset(page));
      const left = [...was.left];
      was.left.clear();
      end(was);
      for (const [page, gone] of left) hold(move, page, gone);
    }
    setTimeout(() => move.page || end(move), ms('--dur-medium'));
  }
  return move;
}

/** Brings a page in the way its change went, the pages that change left going with it. */
export function enterScreen(page: HTMLElement, move = screenMove()): void {
  if (!move) return;
  if (move.over || typeof page.getAnimations !== 'function') return end(move);
  move.page = page;
  entering.set(page, move);
  // A page left and shown again before it had gone comes back from where it is.
  move.left.delete(page);
  delete page.dataset.leave;
  place(page, move.at.get(page));
  // Off and on again, read between, so a page still moving starts over.
  delete page.dataset.enter;
  void getComputedStyle(page).animationName;
  page.dataset.enter = move.way;
  for (const left of move.left.keys()) left.dataset.leave = move.way;
  void Promise.allSettled(page.getAnimations().map((a) => a.finished)).then(() => {
    if (entering.get(page) === move) {
      entering.delete(page);
      delete page.dataset.enter;
      settle(page);
    }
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
  move.stops.push(() => watch.disconnect());
}

/**
 * Holds a page the change left where it is, under the page coming in and out of reach, and moves it with that page once
 * it starts to come in.
 */
function hold(move: ScreenMove, page: HTMLElement, gone: () => void): void {
  entering.delete(page);
  delete page.dataset.enter;
  place(page, move.at.get(page));
  page.dataset.leave = '';
  move.left.set(page, gone);
  if (!move.page) return;
  // Read between, so a page that was leaving the same way starts over from where it is.
  void getComputedStyle(page).animationName;
  page.dataset.leave = move.way;
}

/** Holds a page the screen moved from, moving it with the page coming in until that has come in; then `gone`. */
export function leaveScreen(page: HTMLElement, gone: () => void): void {
  const move = screenMove();
  if (!move || move.over) return gone();
  hold(move, page, gone);
}

/** A page's own part in the change under way: its slide, and its dimming under another page. */
const motions = (page: HTMLElement) => page.getAnimations?.() ?? [];

/** Back, moved by a finger (byHand). */
export interface ByHand {
  /** Puts both pages where Back has them once it's this far through, from 0 to 1. */
  to(part: number): void;
  /** Lets both go, where the screen now says they are. */
  end(): void;
}

/**
 * Back by hand (swipeBack.ts): the motion a tap on Back runs, on the page leaving and the page under it, held still and
 * put as far through as a finger has gone. Runs evenly, so the page is where the finger is. Another change of screen
 * takes over from it part way, as from any other.
 */
export function byHand(leaving: HTMLElement, under: HTMLElement): ByHand {
  if (moving) end(moving);
  const pages = [leaving, under];
  for (const page of pages) {
    entering.delete(page);
    delete page.dataset.enter;
    delete page.dataset.leave;
    place(page, undefined);
    page.dataset.hand = '';
  }
  const move: ScreenMove = { way: 'back', page: under, left: new Map([[leaving, () => undefined]]), at: new Map(), stops: [], over: false };
  move.stops.push(() => pages.forEach((page) => delete page.dataset.hand));
  moving = move;
  leaving.dataset.leave = 'back';
  under.dataset.enter = 'back';
  const held = pages.flatMap(motions).map((motion) => ({ motion, whole: Number(motion.effect?.getComputedTiming().duration) || 0 }));
  return {
    to(part) {
      if (!move.over) for (const { motion, whole } of held) motion.currentTime = part * whole;
    },
    end() {
      if (move.over) return;
      delete under.dataset.enter;
      settle(under);
      end(move);
    },
  };
}

/**
 * Leaves a still copy of a page taken away as it's shown, as back takes its page away, moving with the page coming in
 * until that has come in. Its ids, names and region are the live page's, so the copy has none, and it's read by nothing.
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
    for (const name of ['role', 'aria-label', 'tabindex', 'data-enter', 'style']) copy.removeAttribute(name);
    copy.setAttribute('aria-hidden', 'true');
    copy.setAttribute('inert', '');
    parent.append(copy);
    // shortcut: only the page's own scroll is kept; a box scrolled inside it shows from its start while it goes. Copy
    // those too if a page taken away ever has one.
    copy.scrollTop = top;
    const at = move.at.get(page);
    if (at) move.at.set(copy, at);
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
