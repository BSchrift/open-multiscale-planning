// How each choice leaves Process's card: in place, ending on a picture of where the item went, before the toast says so.
// Filed, the item shrinks into a chip with the place's name in its kind's look (a project's solid edge, One offs'
// dotted one, a goal's backlog with the goal icon, a note with the note icon); made into a home, it takes the new kind's
// edge and tint first; kept on the card, the new home's chip flashes over it. Skip drops it back under the next card,
// Mark done strikes its title through with the Done badge and lifts it away, and Delete fades and drops it. The item's
// change takes --dur-medium on --ease and the chip holds --dur-fast, then fades as the next card fades in; until then
// the next item waits unseen, so nothing is drawn over it. Nothing crosses the screen. With less motion asked for, only
// fades. All of it is decoration, out of reach of keys and screen readers, and the next card takes input at once.

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnswerBadge } from '../../components/ds/AnswerBadge';
import { Icon } from '../../components/ds/Icon';

/** What the item became, for its picture. */
export type Look = 'project' | 'one_off' | 'backlog' | 'note' | 'home' | 'kept' | 'skip' | 'done' | 'delete';

/** One leaving, drawn over the card where the item was: its chip, or the Done badge. */
export interface Leaving {
  n: number;
  look: Look;
  /** The chip's words: the place's name, "Backlog for Stay fit", "In Notes" or the note's home, or the new home's name. */
  text: string;
  /** For a new home, made of the item or kept on the card, its kind's look. */
  kind?: 'project' | 'practice' | 'goal' | undefined;
  /** Where it's drawn, in the window: where the item was, or for Done, the end of its title. */
  at: { top: number; left: number };
}

/** The whole picture, as the chip's animation runs: the change, the hold, then its fade. */
export const LEAVE_MS = 440;

const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** A duration token, in milliseconds, as the card's styles set it. */
const ms = (el: HTMLElement, token: string, fallback: number) => parseFloat(getComputedStyle(el).getPropertyValue(token)) || fallback;
/** Whether this browser draws motion at all; a test's page doesn't. */
export const moves = () => typeof document.body.animate === 'function';

/**
 * Sends a copy of the item off as its outcome says, while the card itself, already showing the next item, settles.
 * Called before React draws the next item, so the copy shows the one just handled. Returns where its chip goes, in the
 * window: where the item was, or for Done, the end of its title.
 */
export function leave(card: HTMLElement | null, look: Look, kind?: Leaving['kind']): { top: number; left: number } | null {
  const item = card?.querySelector<HTMLElement>('.pxitem');
  if (!card || !item || !moves()) return null;
  const box = item.getBoundingClientRect();
  const words = look === 'done' ? item.querySelector('.pxedit > span')?.getBoundingClientRect() : undefined;
  // On phone the next card opens at its top, so the chip goes where the item would be there, not where it had scrolled to.
  const scrolled = card.matches('.pxflow') ? card.scrollTop + (card.querySelector('.pxscroll')?.scrollTop ?? 0) : 0;
  const at = words ? { top: words.top + words.height / 2 - 8 + scrolled, left: words.right + 8 } : { top: box.top + scrolled, left: box.left };
  if (look === 'kept') return at;
  const copy = item.cloneNode(true) as HTMLElement;
  copy.classList.add('pxghost', `pxghost-${look}`, ...(kind ? [`pxghost-${kind}`] : []));
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
  // A sheet or popover the choice was made in closes rather than going with the item.
  for (const el of copy.querySelectorAll('.sheet, .scrim, .qpop, .menu')) el.remove();
  // Done's title struck through, as Done looks everywhere.
  if (look === 'done') copy.querySelector('.pxedit > span')?.classList.add('done');
  Object.assign(copy.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  // Skipped, under the next item, which is lifted over it while it drops: in the dialog's own layer, over the card but
  // under the item. Anything else over the whole layout, whose styles the copy needs.
  const under = look === 'skip';
  if (under) Object.assign(item.style, { position: 'relative', zIndex: '1' });
  (under ? (card.closest<HTMLElement>('.pxwrap') ?? card) : (card.closest('[data-layout]') ?? document.body)).append(copy);
  const ease = getComputedStyle(card).getPropertyValue('--ease').trim() || 'ease-out';
  const medium = ms(card, '--dur-medium', 200);
  const fast = ms(card, '--dur-fast', 120);
  const fade = reduced();
  const to: Record<Exclude<Look, 'kept'>, Keyframe[]> = {
    project: [{ opacity: 1 }, { opacity: 0, transform: 'scale(.6)' }],
    one_off: [{ opacity: 1 }, { opacity: 0, transform: 'scale(.6)' }],
    backlog: [{ opacity: 1 }, { opacity: 0, transform: 'scale(.6)' }],
    note: [{ opacity: 1 }, { opacity: 0, transform: 'scale(.6)' }],
    // The new kind's edge and tint show first, from its class, then it shrinks.
    home: [{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0, transform: 'scale(.6)' }],
    skip: [{ opacity: 1 }, { opacity: 0, transform: 'translateY(16px) scale(.96)' }],
    done: [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, transform: 'translateY(-16px)' }],
    delete: [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }],
  };
  const frames = fade ? to[look].map(({ transform: _, ...f }) => f) : to[look];
  copy.animate(frames, { duration: medium, easing: ease, fill: 'forwards' }).finished.finally(() => {
    copy.remove();
    if (under) Object.assign(item.style, { position: '', zIndex: '' });
  });
  // The next item, by a fade alone: over a skipped one at once; else unseen until what's drawn over its place has gone,
  // the chip or badge once it has held, Delete's copy halfway, then in as that fades.
  const chip = look !== 'skip' && look !== 'delete';
  const total = chip ? medium + 2 * fast : medium;
  const wait = chip ? (medium + fast) / total : under ? 0 : 0.5;
  // Linear as a whole, so the hold ends at its offset in real time; an easing on the effect would bend the timeline and
  // show the item while the chip still holds over it. Only the fade in eases.
  item.animate(wait ? [{ opacity: 0 }, { opacity: 0, offset: wait, easing: ease }, { opacity: 1 }] : [{ opacity: 0, easing: ease }, { opacity: 1 }], { duration: total, easing: 'linear' });
  return at;
}

/** The chip, or the Done badge, over the card where the item was. Gone once its animation ends. */
export function LeaveMark(props: { leaving: Leaving; onDone(): void }) {
  const { leaving } = props;
  const done = useRef(props.onDone);
  done.current = props.onDone;
  // shortcut: a timer as well as animationend, since a tab in the background may never end the animation.
  useLayoutEffect(() => {
    const t = setTimeout(() => done.current(), LEAVE_MS + 60);
    return () => clearTimeout(t);
  }, [leaving.n]);
  const look = leaving.look === 'kept' || leaving.look === 'home' ? (leaving.kind ?? 'project') : leaving.look;
  // At the layout's root, over everything and placed by the window, as the copy is.
  const [root] = useState(() => document.querySelector<HTMLElement>('[data-layout]') ?? document.body);
  return createPortal(
    <span
      className={`pxleave pxleave-${look}${leaving.look === 'kept' ? ' kept' : ''}`}
      aria-hidden="true"
      style={{ top: leaving.at.top, left: leaving.at.left }}
      onAnimationEnd={() => done.current()}
    >
      {leaving.look === 'done' ? (
        <AnswerBadge answer="done" />
      ) : (
        <>
          {leaving.look === 'backlog' && <Icon name="goals" size={16} />}
          {leaving.look === 'note' && <Icon name="note" size={16} />}
          {leaving.text}
        </>
      )}
    </span>,
    root,
  );
}
