// How Process goes from item to item: one swipe, whatever was chosen. The card swipes off to the right, whole, with where
// its item went on it (Went.tsx), and the next card is there under it, as in a deck. Undo brings the card back the way it
// went, over the card that was showing. What moves is a copy, drawn by styles/motion.css: the live card is in its place
// from the first frame and takes input at once, so quick choices never wait for a card still on its way. On desktop the
// card is the whole dialog; on phone it's the item's card, the progress above it and the bar below it staying put. A copy
// is decoration, out of reach of keys and screen readers.
//
// With reduced motion nothing travels: the item stays put for as long as a swipe takes, with where it went on it, the
// rest of the card already the next item's, then the next item shows at once. Undo changes the card at once.

import { ms, still } from '../../app/motion';

/** Whether this browser runs the motions; a test's page doesn't. */
const moves = () => typeof document.body.getAnimations === 'function';

/** What moves of the open Process: the dialog on desktop, the item's card on phone, and only the item with reduced motion. */
const movingPart = (process: HTMLElement) => (process.matches('.pxcard') && !still() ? process : process.querySelector<HTMLElement>('.pxitem'));

const layoutOf = (el: HTMLElement) => el.closest<HTMLElement>('[data-layout]') ?? document.body;
/** The cards on their way off, the last to go first, since it's the lowest. */
const goingOff = (layout: HTMLElement) => [...layout.querySelectorAll<HTMLElement>('.pxghost[data-leave]')];
/** How far a copy is from where the card rests. */
const offset = (copy: HTMLElement) => `${copy.getBoundingClientRect().left - parseFloat(copy.style.left)}px`;

/** Attributes that would have a copy answer for the live card, to a label, a radio's group, a screen reader or a test. */
const LIVE = ['id', 'name', 'role', 'tabindex', 'aria-label', 'aria-live', 'aria-modal', 'data-under'];

/** Draws a card's copy exactly over it, under the cards already on their way off. */
function copyOf(card: HTMLElement): HTMLElement {
  const box = card.getBoundingClientRect();
  const copy = card.cloneNode(true) as HTMLElement;
  // A sheet, menu or list the choice was made in closes rather than going with the card.
  for (const el of copy.querySelectorAll('.sheet, .scrim, .qpop, .menu, .menucatch, .pklist')) el.remove();
  for (const el of [copy, ...copy.querySelectorAll('*')]) for (const name of LIVE) el.removeAttribute(name);
  copy.classList.add('pxghost');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  copy.style.setProperty('--at', `${box.left}px`);
  Object.assign(copy.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  // Cut off above and below where the box it scrolls in cuts it, but never at its sides, where it goes.
  const scroller = card.parentElement?.closest('.pxscroll, .pxcard')?.getBoundingClientRect();
  if (scroller) copy.style.clipPath = `inset(${scroller.top - box.top}px -100vw ${box.bottom - scroller.bottom}px)`;
  // In the layout, whose styles it needs, and which outlives Process as the last card goes.
  const layout = layoutOf(card);
  layout.insertBefore(copy, goingOff(layout)[0] ?? null);
  copy.scrollTop = card.scrollTop;
  return copy;
}

/** Runs once a copy's motion has ended. */
const ended = (copy: HTMLElement, then: () => void) => void Promise.allSettled(copy.getAnimations().map((a) => a.finished)).then(then);

/** A card on its way back: the copies drawn for it, and the live card, unseen under them. */
let coming: { process: HTMLElement; copies: HTMLElement[]; back?: HTMLElement } | null = null;

/** Puts a card still coming back in its place at once, and says how far it had to go. */
export function land(): string | null {
  if (!coming) return null;
  const { process, copies, back } = coming;
  coming = null;
  const at = back ? offset(back) : null;
  for (const el of [process, ...process.querySelectorAll('[data-under]')]) el.removeAttribute('data-under');
  for (const copy of copies) copy.remove();
  return at;
}

/** Swipes the card off as Process goes on from it. Called before React draws the next item, so it shows the one just handled. */
export function swipeOff(process: HTMLElement | null): void {
  // One still coming back turns round from where it is.
  const from = land();
  const card = process && movingPart(process);
  if (!card || !moves()) return;
  // With reduced motion it stays put, so the last one to show makes room for it.
  if (still()) clearStill();
  const copy = copyOf(card);
  if (from) copy.style.setProperty('--from', from);
  copy.dataset.leave = '';
  // Staying put, it's as tall as the item under it, so it covers that and nothing of the rest of the card.
  const fit = still() && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => (copy.style.height = `${card.offsetHeight}px`)) : null;
  fit?.observe(card);
  ended(copy, () => {
    fit?.disconnect();
    copy.remove();
  });
}

/** With reduced motion, takes an item staying put away, as when Process closes under it. */
export function clearStill(): void {
  if (still()) for (const copy of document.querySelectorAll('.pxghost')) copy.remove();
}

/**
 * Brings a card back over the one showing, the way it went. Called before React draws it, and gives what starts it
 * moving, once it's drawn whole; it starts by --dur-medium whatever is still loading.
 */
export function swipeBack(process: HTMLElement | null): () => void {
  land();
  if (!process || !moves() || still()) return () => undefined;
  const showing = movingPart(process);
  const mine: NonNullable<typeof coming> = { process, copies: showing ? [copyOf(showing)] : [] };
  coming = mine;
  const hide = () => {
    const card = movingPart(process);
    if (card) card.dataset.under = '';
    return card;
  };
  hide();
  const start = () => {
    if (coming !== mine || mine.back) return;
    const card = hide();
    if (!card) return void land();
    // Undone while it was still going off, it turns round from where it is.
    const [going] = goingOff(layoutOf(card));
    const from = going && offset(going);
    going?.remove();
    const back = (mine.back = copyOf(card));
    mine.copies.push(back);
    if (from) back.style.setProperty('--from', from);
    back.dataset.enter = '';
    ended(back, () => void (coming === mine && land()));
  };
  setTimeout(start, ms('--dur-medium'));
  return start;
}
