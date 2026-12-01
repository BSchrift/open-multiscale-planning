// The phone's Today opens scrolled to the time under way, with the morning above, and on the phone a block still to
// answer asks only on itself. So while one is out of sight up there, a pill under the strip's slim bar says how many,
// and a tap brings the first into view with focus on it. It takes no room, so the day never moves as it comes or goes.
// Blocks already answered, or still to come, need nothing, and the hours drawn above say the day goes on up there.

import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ds/Button';
import { foldedBand } from '../../components/week/StripFold';
import { scrollerOf } from '../../components/weekgrid/drop';

const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Today's blocks still to answer, oldest first, by id. */
export function EarlierToAnswer(props: { ids: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState<readonly string[]>([]);
  const ids = props.ids.join(' ');
  const blockOf = (id: string) => box.current?.parentElement?.querySelector<HTMLElement>(`[data-block="${id}"]`) ?? null;

  useLayoutEffect(() => {
    const el = box.current!;
    const pane = (el.closest('.pane') ?? scrollerOf(el)) as HTMLElement;
    // It sticks just under the slim bar, wherever the day is scrolled to.
    el.style.top = `${foldedBand(pane)}px`;
    let frame = 0;
    const read = () => {
      frame = 0;
      // Out of sight: all of it above the line the pill sticks at.
      const line = el.getBoundingClientRect().top;
      const out = ids ? ids.split(' ').filter((id) => (blockOf(id)?.getBoundingClientRect().bottom ?? Infinity) <= line) : [];
      setAbove((was) => (was.join(' ') === out.join(' ') ? was : out));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener('scroll', onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const show = () => {
    const first = blockOf(above[0]!);
    if (!first) return;
    first.focus({ preventScroll: true });
    first.scrollIntoView?.({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
  };
  const n = above.length;
  return (
    <div ref={box} className="tdask">
      {n > 0 && (
        <Button type="button" icon="chevron-up" aria-label={`${n} ${n === 1 ? 'block' : 'blocks'} earlier today to answer. Show ${n === 1 ? 'it' : 'the first'}`} onClick={show}>
          {n} to answer earlier
        </Button>
      )}
    </div>
  );
}
