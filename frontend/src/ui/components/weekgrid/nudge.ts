// As Week's edit mode starts, its first block that can change lifts once and settles, as a held block lifts, to show
// that blocks move now. Only once that block is in full view, so it's seen: on a phone it's often further down the day
// than the screen shows. Only the first few times editing starts on this device, and never once a block has been held
// to move it, since by then it's known; never with reduced motion. The desktop grid and the phone's day share it.

import { useEffect, useState } from 'react';
import { EDGE_PX } from './drop';

/** Where this device keeps how many nudges it has played, or 'held' once a block has been held to move it. */
export const NUDGE_KEY = 'multiscale.weekNudge';
/** Editing starts with a nudge this many times at most. */
const NUDGES = 3;

const still = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** What this device keeps, or null when it keeps nothing; blocked storage then nudges every time. */
function kept(): string | null {
  try {
    return localStorage.getItem(NUDGE_KEY);
  } catch {
    return null;
  }
}

function keep(value: string) {
  try {
    localStorage.setItem(NUDGE_KEY, value);
  } catch {
    // Storage can be blocked, and then holds nothing.
  }
}

/**
 * The nudge for blocks shown while `on`, Week's edit mode. As it turns on, `first`, the id of the first block that can
 * change, is chosen; it plays once that block is in full view, and lets go when its motion ends, is cut short or a
 * press takes the block, so a block that becomes first later never moves by itself.
 */
export function useNudge(on: boolean | undefined, first: string | undefined) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    setPlaying(false);
    const was = kept();
    setChosen(on && first && !still() && was !== 'held' && Number(was) < NUDGES ? first : null);
    // Only as edit mode starts: not again when a move made from it, which pauses editing on phone, is done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  const stop = () => {
    setChosen(null);
    setPlaying(false);
  };
  useEffect(() => {
    if (!el) return;
    // React hears no animationcancel, so it's heard here: cut short, as when the OS turns motion off, it lets go too.
    el.addEventListener('animationcancel', stop);
    const play = () => {
      keep(String(Number(kept()) + 1));
      setPlaying(true);
    };
    // In full view, clear of the strip and the tray at the screen's top and bottom. Without a way to tell, it plays.
    const seen =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            ([entry]) => {
              if (!entry?.isIntersecting || entry.intersectionRatio < 0.99) return;
              seen?.disconnect();
              play();
            },
            { threshold: 1, rootMargin: `-${EDGE_PX}px 0px` },
          )
        : null;
    if (seen) seen.observe(el);
    else play();
    return () => {
      el.removeEventListener('animationcancel', stop);
      seen?.disconnect();
    };
    // stop only sets state, so the first one serves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el]);
  return {
    /** The class for block `id`: nudge while it plays. */
    cls: (id: string) => (playing && chosen === id ? ' nudge' : ''),
    /** For block `id`'s element: the chosen one is watched, and lets go as its motion ends or is cut short. */
    bind: (id: string) => (id === chosen ? { ref: setEl, onAnimationEnd: stop } : {}),
    /** A block was held to move it: the nudge lets go, and since editing is known now, it doesn't come back here. */
    held() {
      stop();
      keep('held');
    },
  };
}
