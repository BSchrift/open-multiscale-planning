// How each choice leaves Process's card: in place, ending on a picture of where the item went, before the toast says so.
// Filed, the item shrinks into a chip with the place's name in its kind's look (a project's solid edge, One offs'
// dotted one, a goal's backlog with the goal icon, a note with the note icon); made into a home, it takes the new kind's
// edge and tint first; kept on the card, the new home's chip flashes over it. Skip drops it back under the next card,
// Mark done strikes its title through and lifts it away, and Delete fades and drops it. The chip, or the Done badge,
// shows in the top bar beside the progress bar, so it is never drawn over the next item's title. The item's change
// takes --dur-medium on --ease, and the next item fades in from halfway through it, as the copy goes; the chip holds
// --dur-fast after, then fades. Nothing crosses the screen. With less motion asked for, only fades. All of it is
// decoration, out of reach of keys and screen readers, and the next card takes input at once.

import { useLayoutEffect, useRef } from 'react';
import { AnswerBadge } from '../../components/ds/AnswerBadge';
import { Icon } from '../../components/ds/Icon';

/** What the item became, for its picture. */
export type Look = 'project' | 'one_off' | 'backlog' | 'note' | 'home' | 'kept' | 'skip' | 'done' | 'delete';

/** One leaving, drawn in the top bar beside the progress bar: its chip, or the Done badge. */
export interface Leaving {
  n: number;
  look: Look;
  /** The chip's words: the place's name, "Backlog for Stay fit", "In Notes" or the note's home, or the new home's name. */
  text: string;
  /** For a new home, made of the item or kept on the card, its kind's look. */
  kind?: 'project' | 'practice' | 'goal' | undefined;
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
 * Called before React draws the next item, so the copy shows the one just handled. Returns whether it moves at all, so
 * whether a chip shows.
 */
export function leave(card: HTMLElement | null, look: Look, kind?: Leaving['kind']): boolean {
  const item = card?.querySelector<HTMLElement>('.pxitem');
  if (!card || !item || !moves()) return false;
  const box = item.getBoundingClientRect();
  if (look === 'kept') return true;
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
  // The next item, by a fade alone: over a skipped one at once; else from halfway, as the copy over its place goes. The
  // chip is in the top bar, so nothing waits for it.
  const wait = under ? 0 : 0.5;
  // Linear as a whole, so the wait ends at its offset in real time. Only the fade in eases.
  item.animate(wait ? [{ opacity: 0 }, { opacity: 0, offset: wait, easing: ease }, { opacity: 1 }] : [{ opacity: 0, easing: ease }, { opacity: 1 }], { duration: medium, easing: 'linear' });
  return true;
}

/** The chip, or the Done badge, in the top bar after the progress bar. Gone once its animation ends. */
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
  return (
    <span className={`pxleave pxleave-${look}${leaving.look === 'kept' ? ' kept' : ''}`} aria-hidden="true" onAnimationEnd={() => done.current()}>
      {leaving.look === 'done' ? (
        <AnswerBadge answer="done" />
      ) : (
        <>
          {leaving.look === 'backlog' && <Icon name="goals" size={16} />}
          {leaving.look === 'note' && <Icon name="note" size={16} />}
          <span className="pxleavetext">{leaving.text}</span>
        </>
      )}
    </span>
  );
}
