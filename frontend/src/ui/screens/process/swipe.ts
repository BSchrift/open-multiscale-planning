// How Process goes from item to item: one swipe, whatever was chosen. The card swipes off to the right, whole, with where
// its item went on it (Went.tsx), and the next card is there under it, as in a deck. Undo brings the card back the way it
// went, over the card that was showing. What moves is a copy, drawn by styles/motion.css: the live card is in its place
// from the first frame and takes input at once, so quick choices never wait for a card still on its way. On desktop the
// card is the whole dialog; on phone it's the item's card, the progress above it and the bar below it staying put. A copy
// is decoration, out of reach of keys and screen readers.
//
// With reduced motion nothing travels: the item stays put for as long as a swipe takes, with where it went on it, the
// rest of the card already the next item's, then the next item shows at once. Undo changes the card at once.
//
// A card swiping off uncovers the live one as it goes. One coming back, or staying put, covers it until it's done, so a
// key or a press takes it away at once (uncover): nobody types or presses into what they can't see.

import { ms, still } from '../../app/motion';

/** Whether this browser runs the motions; a test's page doesn't. */
const moves = () => typeof document.body.getAnimations === 'function';

/** What moves of the open Process: the dialog on desktop, the item's card on phone, and only the item with reduced motion. */
const movingPart = (process: HTMLElement) => (process.matches('.pxcard') && !still() ? process : process.querySelector<HTMLElement>('.pxitem'));

/**
 * On phone each card opens at its top, so the one that goes is drawn from there too, in sight: at the largest text, where
 * all of Process scrolls, it may be far above the button pressed.
 */
function toTop(process: HTMLElement | null): void {
  if (process?.matches('.pxflow')) for (const el of [process, process.querySelector('.pxscroll')]) if (el) el.scrollTop = 0;
}

const layoutOf = (el: HTMLElement) => el.closest<HTMLElement>('[data-layout]') ?? document.body;
/** The cards on their way off, the last to go first, since it's the lowest. */
const goingOff = (layout: HTMLElement) => [...layout.querySelectorAll<HTMLElement>('.pxghost[data-leave]')];

/** Attributes that would have a copy answer for the live card, to a label, a radio's group, a screen reader or a test. */
const LIVE = ['id', 'for', 'name', 'role', 'tabindex', 'aria-label', 'aria-live', 'aria-modal', 'data-under'];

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
  Object.assign(copy.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, overflow: 'hidden' });
  sizeTo(copy, card, box.height);
  // In the layout, whose styles it needs, and which outlives Process as the last card goes.
  const layout = layoutOf(card);
  layout.insertBefore(copy, goingOff(layout)[0] ?? null);
  copy.scrollTop = card.scrollTop;
  return copy;
}

/**
 * Gives a card's copy a height, cut off above and below where the box the card scrolls in cuts it, but never at its
 * sides. The line around a moving card is outside it, so there's a pixel over at the top for it.
 */
function sizeTo(copy: HTMLElement, card: HTMLElement, height: number): void {
  copy.style.height = `${height}px`;
  const scroller = card.parentElement?.closest('.pxscroll, .pxcard')?.getBoundingClientRect();
  const top = parseFloat(copy.style.top);
  if (scroller) copy.style.clipPath = `inset(${scroller.top - top - 1}px -100vw ${top + height - scroller.bottom}px)`;
}

/** Runs once a copy's motion has ended. */
const ended = (copy: HTMLElement, then: () => void) => void Promise.allSettled(copy.getAnimations().map((a) => a.finished)).then(then);

/** Swipes the card off as Process goes on from it. Called before React draws the next item, so it shows the one just handled. */
export function swipeOff(process: HTMLElement | null): void {
  uncover();
  toTop(process);
  const card = process && movingPart(process);
  if (!card || !moves()) return;
  const copy = copyOf(card);
  // From its top, where its title and where it went are, however far down a short window was scrolled.
  copy.scrollTop = 0;
  copy.dataset.leave = '';
  // It covers all of the card under it as it starts, however tall that is. Staying put, it covers that item and nothing
  // of the rest of the card, but never less than where its own item went.
  const own = card.offsetHeight;
  const label = copy.querySelector('.pxwent')?.getBoundingClientRect().bottom ?? 0;
  const least = still() ? label - copy.getBoundingClientRect().top + 4 : own;
  const fit = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => sizeTo(copy, card, Math.max(least, card.offsetHeight)));
  fit?.observe(card);
  ended(copy, () => {
    fit?.disconnect();
    copy.remove();
  });
}

/** A card on its way back: the copies drawn for it, and Process, whose live card is unseen under them. */
let coming: { process: HTMLElement; copies: HTMLElement[]; back?: HTMLElement } | null = null;

/** Takes away at once what covers the live card: a card coming back, which is then in its place, or an item staying put. */
export function uncover(): void {
  if (coming) {
    for (const el of [coming.process, ...coming.process.querySelectorAll('[data-under]')]) el.removeAttribute('data-under');
    for (const copy of coming.copies) copy.remove();
    coming = null;
  }
  if (still()) for (const copy of document.querySelectorAll('.pxghost')) copy.remove();
}

/**
 * Brings a card back over the one showing, the way it went. Called before React draws it, and gives what starts it
 * moving, once it's drawn whole; it starts by --dur-medium whatever is still loading.
 */
export function swipeBack(process: HTMLElement | null): () => void {
  uncover();
  toTop(process);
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
    if (!card) return uncover();
    // Undone while it was still going off, it turns round from where it is.
    const [going] = goingOff(layoutOf(card));
    const from = going && going.getBoundingClientRect().left - parseFloat(going.style.left);
    going?.remove();
    const back = (mine.back = copyOf(card));
    mine.copies.push(back);
    if (from) back.style.setProperty('--from', `${from}px`);
    back.dataset.enter = '';
    // The card that was showing, if it's the taller, never sticks out below the one that covers it.
    if (showing) sizeTo(mine.copies[0]!, card, Math.min(mine.copies[0]!.offsetHeight, card.offsetHeight));
    ended(back, () => void (coming === mine && uncover()));
  };
  setTimeout(start, ms('--dur-medium'));
  return start;
}
