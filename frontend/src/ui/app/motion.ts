// The app's own motion between two states, drawn by styles/motion.css: a list easing to its new height, and the page
// fading in as the screen changes, between tabs and into a page and back out of one. The page that's left goes at once.
// Only the new page moves, and it's the live page throughout, so it takes taps, focus and what a screen reader reads
// from its first frame. The way the screen moved is marked on it too (data-enter), though each way fades alike.

export type ScreenMotion = 'tab' | 'forward' | 'back';

/** With reduced motion nothing slides, grows or fades on its own. */
export const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

let lists = 0;
let coming: ScreenMotion | null = null;
/** Which showing of a page is moving it, as a later one takes over. */
const entering = new WeakMap<HTMLElement, object>();

/**
 * Eases a list from the height it had, read before rows showed or hid in it, to the height it has now, as a fold does
 * (motion.css, [data-fold-list]). For a list whose rows show or hide among the others, such as its done tasks.
 */
export function foldList(list: HTMLElement, from: number): void {
  if (still() || typeof list.getAnimations !== 'function') return;
  // Which change this is, as a later one takes over. The height can't say: the style gives a fraction back rounded.
  const turn = String(++lists);
  list.style.height = '';
  delete list.dataset.foldList;
  const to = list.getBoundingClientRect().height;
  if (Math.abs(to - from) < 1) return;
  list.style.height = `${from}px`;
  list.dataset.foldList = turn;
  void getComputedStyle(list).height;
  list.style.height = `${to}px`;
  void Promise.allSettled(list.getAnimations().map((a) => a.finished)).then(() => {
    if (list.dataset.foldList !== turn) return;
    list.style.height = '';
    delete list.dataset.foldList;
  });
}

/** Says which way the page shown next comes in (nav.tsx), or that it doesn't move. */
export function screenMoves(way: ScreenMotion | null): void {
  coming = still() ? null : way;
}

/**
 * Moves a page in as it's shown (Shell.tsx), the way the change that shows it said, once. A page shown again while
 * it's still coming in starts again.
 */
export function enterScreen(page: HTMLElement): void {
  const way = coming;
  coming = null;
  if (!way || typeof page.getAnimations !== 'function') return;
  const turn = {};
  entering.set(page, turn);
  // Off and on again, read between, so a page still coming in starts over.
  delete page.dataset.enter;
  void getComputedStyle(page).animationName;
  page.dataset.enter = way;
  void Promise.allSettled(page.getAnimations().map((a) => a.finished)).then(() => {
    if (entering.get(page) === turn) delete page.dataset.enter;
  });
}
