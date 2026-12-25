// A section that opens and closes in place, under the button whose aria-expanded says which: its height eases between
// none and its content's (styles/motion.css). Its content is drawn while it's open, and while it closes, inert, so
// nothing in it takes focus or is read as it goes. Closed, it stays in the page, hidden and inert, for the button's
// aria-controls to name. With reduced motion, or where nothing moves, it opens and closes at once.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { still } from '../../app/motion';

/**
 * Opening starts shut for one layout, unpainted, so the browser has a height to ease from. It's out of hiding by then,
 * since a field drawn with autoFocus takes focus as it's drawn, and a hidden one can't; on an iPhone the keyboard comes
 * up only for focus taken then, as the tap is handled.
 */
type Phase = 'closed' | 'start' | 'opening' | 'open' | 'closing';

/**
 * The gap a flex column puts beside the fold once it shows, which it takes back below itself while shut, so what's below
 * doesn't jump and what's in it starts where it ends. A grid's gap can't be taken back, so in a grid it shows and goes as
 * the fold starts to open and finishes shutting.
 */
function gapBeside(fold: HTMLElement): number {
  const parent = fold.parentElement;
  if (!parent || !(fold.previousElementSibling || fold.nextElementSibling)) return 0;
  const style = getComputedStyle(parent);
  const column = style.display.endsWith('flex') && style.flexDirection.startsWith('column');
  return column ? parseFloat(style.rowGap) || 0 : 0;
}

/** The button naming it in aria-controls. */
const naming = (fold: HTMLElement) =>
  (fold.id && [...document.querySelectorAll<HTMLElement>('[aria-controls]')].find((b) => b.getAttribute('aria-controls')!.split(/\s+/).includes(fold.id))) || null;

/** The button that opens and shuts it: the one naming it, else the nearest before it that says it's shut. */
function control(fold: HTMLElement): HTMLElement | null {
  const named = naming(fold);
  if (named) return named;
  for (let box = fold.parentElement; box; box = box.parentElement) {
    const before = [...box.querySelectorAll<HTMLElement>('[aria-expanded="false"]')].filter((b) => b.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (before.length) return before.at(-1)!;
  }
  return null;
}

/**
 * `className` goes on the box that holds the content, as on the element the content would have been put in. `as="span"`
 * draws it in spans, for a part of a line inside a button. `notice` is for one that comes and goes with no button of its
 * own, so focus in it as it closes isn't moved to another's.
 */
export function Fold(props: { open: boolean; children: ReactNode; id?: string; className?: string; as?: 'span'; notice?: boolean }) {
  const { open } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>(open ? 'open' : 'closed');
  // Focus inside as it starts to close, as on a Cancel in it, goes to its button rather than with what goes.
  const refocus = useRef(false);
  // Whether a button named it while it was open. One that goes with what the fold held, as "1 done" does with the last row
  // unticked, leaves focus to whatever shut it, rather than to some other section's button.
  const named = useRef(false);
  // A tap while it moves turns it around from where it is.
  const now: Phase = open ? (phase === 'closed' ? 'start' : phase === 'closing' ? 'opening' : phase) : phase === 'closed' ? phase : 'closing';
  if (now !== phase) {
    if (now === 'closing') refocus.current = !props.notice && !!ref.current?.contains(document.activeElement);
    setPhase(now);
  }
  // What it showed while open, kept while it closes, as what it's given may go with the choice that closes it.
  const kept = useRef(props.children);
  if (open) kept.current = props.children;
  const settled = useRef(0);

  useLayoutEffect(() => {
    const el = ref.current;
    const turn = ++settled.current;
    if (el && phase !== 'closing' && phase !== 'closed') named.current = !!naming(el);
    if (!el || phase === 'open' || phase === 'closed') return;
    if (phase === 'closing' && refocus.current) {
      if (named.current && !naming(el)) (document.activeElement as HTMLElement | null)?.blur();
      else control(el)?.focus();
    }
    refocus.current = false;
    const end = phase === 'closing' ? 'closed' : 'open';
    if (still()) return setPhase(end);
    if (phase === 'start' || phase === 'closing') el.style.setProperty('--fold-gap', `${gapBeside(el)}px`);
    if (phase === 'start') {
      // Shut with its gap taken back, and laid out, so that's where the browser eases it from. Reading a style alone isn't
      // enough: on a busy machine WebKit then sometimes had nowhere to ease from, and opened it at once.
      void el.offsetHeight;
      return setPhase('opening');
    }
    const moving = [el, el.firstElementChild].flatMap((box) => box?.getAnimations?.() ?? []);
    if (!moving.length) return setPhase(end);
    // Taller than the window, most of what moved would be out of sight while each frame laid out the page again.
    if ((el.firstElementChild as HTMLElement).offsetHeight > innerHeight) for (const a of moving) a.finish();
    else {
      // Its time starts once the browser has drawn it where it starts from: a slow phone can take longer than the whole
      // motion to draw that frame, and what's under it would jump rather than slide.
      for (const a of moving) a.pause();
      requestAnimationFrame(() => requestAnimationFrame(() => turn === settled.current && moving.forEach((a) => a.play())));
    }
    // A motion cut short, as when its page is hidden while it moves, ends it too; one turned around has a later turn.
    void Promise.allSettled(moving.map((a) => a.finished)).then(() => turn === settled.current && setPhase(end));
  }, [phase]);

  const drawn = phase !== 'closed';
  // Typed as a div, which a span takes the same props as here.
  const Box = (props.as ?? 'div') as 'div';
  return (
    <Box
      ref={ref}
      className="foldbox"
      id={props.id}
      data-shut={phase === 'opening' || phase === 'open' ? undefined : ''}
      data-moving={phase === 'start' ? 'start' : phase === 'opening' || phase === 'closing' ? '' : undefined}
      hidden={!drawn}
      inert={!drawn || phase === 'closing'}
    >
      <Box className={props.className ? `foldin ${props.className}` : 'foldin'}>{drawn && (phase === 'closing' ? kept.current : props.children)}</Box>
    </Box>
  );
}
