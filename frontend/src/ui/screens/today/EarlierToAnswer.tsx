// The phone's Today opens scrolled to the time under way, with the morning above, and on the phone a block still to
// answer asks only on itself. So while one is out of sight up there, a pill under the strip's slim bar says how many,
// and a tap selects the first, so its card asks how it went, and brings it into view with focus on it. It sits at the
// day's end, clear of the blocks' names and the hours' labels, on one line, its count alone at the accessibility text
// sizes, and it takes no room, so the day never moves as it comes or goes. Blocks already answered, or still to come,
// need nothing, and the hours drawn above say the day goes on up there.

import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '../../components/ds/Button';
import { scrollerOf } from '../../components/weekgrid/drop';

const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Today's blocks still to answer, oldest first, by id, and how Today selects one. */
export function EarlierToAnswer(props: { ids: readonly string[]; select(id: string): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState<readonly string[]>([]);
  const shown = useRef(above);
  shown.current = above;
  // The block the pill pointed at, when it goes with focus on it, so focus goes there rather than nowhere.
  const handOff = useRef<string | null>(null);
  const ids = props.ids.join(' ');
  const blockOf = (id: string) => box.current?.parentElement?.querySelector<HTMLElement>(`[data-block="${id}"]`) ?? null;

  useLayoutEffect(() => {
    const el = box.current!;
    const pane = (el.closest('.pane') ?? scrollerOf(el)) as HTMLElement;
    let frame = 0;
    const read = () => {
      frame = 0;
      // Out of sight: all of it above the line the pill sticks at, just under the slim bar.
      const line = el.getBoundingClientRect().top;
      const out = ids ? ids.split(' ').filter((id) => (blockOf(id)?.getBoundingClientRect().bottom ?? Infinity) <= line) : [];
      if (!out.length && shown.current.length && el.contains(document.activeElement)) handOff.current = shown.current[0]!;
      setAbove((was) => (was.join(' ') === out.join(' ') ? was : out));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    pane.addEventListener('scroll', later, { passive: true });
    // Drawn again, as at another text size, the day moves under the pill with no scroll.
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    sizes?.observe(el.parentElement!);
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener('scroll', later);
      sizes?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const n = above.length;
  useLayoutEffect(() => {
    if (n || !handOff.current) return;
    blockOf(handOff.current)?.focus({ preventScroll: true });
    handOff.current = null;
  });

  const show = () => {
    const id = above[0]!;
    // Selected first, so it's drawn with its card before it's brought into view.
    flushSync(() => props.select(id));
    const first = blockOf(id);
    if (!first) return;
    first.focus({ preventScroll: true });
    first.scrollIntoView?.({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
  };
  return (
    <div ref={box} className="tdask">
      {n > 0 && (
        // Named from the words it shows, so a voice command that says them finds it.
        <Button type="button" icon="chevron-up" aria-label={`Earlier: ${n} to answer. Show ${n === 1 ? 'it' : 'the first'}`} onClick={show}>
          <span className="tdaskw">Earlier: </span>
          {n}
          <span className="tdaskw"> to answer</span>
        </Button>
      )}
    </div>
  );
}
