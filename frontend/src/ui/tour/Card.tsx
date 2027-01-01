// What the tour says of a step, and its buttons. TourHost.tsx places it, names it, and gives it the keyboard and focus.

import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../app/store';
import { useWholeWords } from '../components/wholeWords';
import { Button } from '../components/ds/Button';

export interface CardProps {
  title: string;
  body: string;
  /** For the elements that hold the title and the body: they name the card for screen readers. */
  titleId: string;
  bodyId: string;
  /** Which of the tutorial's pages it's on, and how many there are. Null while it asks. */
  at: readonly [n: number, of: number] | null;
  /** Next, or the button that hands over. While it asks, the one that stays. Null beside something open, where a press on that goes on. */
  main: { label: string; press(): void } | null;
  /** To the card before, whichever page it was on. Not on a tutorial's first. */
  back?: { label: string; press(): void } | null;
  /** Skip tutorial. While it asks, the one that leaves. Null at a tutorial's last step, with nothing left to skip. */
  other: { label: string; press(): void } | null;
}

/** One is above the other, and not beside it. */
const apart = (a: HTMLElement | null, b: HTMLElement | null) => !!a && !!b && (a.offsetTop >= b.offsetTop + b.offsetHeight || b.offsetTop >= a.offsetTop + a.offsetHeight);

export function Card({ title, body, titleId, bodyId, at, back, main, other }: CardProps) {
  const words = useRef<HTMLDivElement>(null);
  useWholeWords(words, useApp().layout === 'phone');
  // A line over the buttons while there's more to scroll to, which nothing else would say where it's cut between lines.
  useLayoutEffect(() => {
    const el = words.current!;
    const look = () => void el.toggleAttribute('data-more', el.scrollHeight - el.clientHeight - el.scrollTop > 4);
    look();
    el.addEventListener('scroll', look, { passive: true });
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    sized?.observe(el);
    return () => {
      el.removeEventListener('scroll', look);
      sized?.disconnect();
    };
  }, []);
  // The buttons are in the order they're seen in, which Tab and a screen reader go by: the way out first, along a line.
  // Where they don't all fit on one, it's under the others, and where those don't either, the way on is over the way back.
  const foot = useRef<HTMLDivElement>(null);
  const [under, setUnder] = useState(false);
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const el = foot.current!;
    const find = (name: string) => el.querySelector<HTMLElement>(`.tour-${name}`);
    const look = () => {
      setUnder(apart(find('other'), find('back') ?? find('main')));
      setStacked(apart(find('back'), find('main')));
    };
    look();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    sized?.observe(el);
    return () => sized?.disconnect();
  }, []);
  const out = other && (
    <Button key="other" variant="quiet" className="tour-other" type="button" onClick={other.press}>
      {other.label}
    </Button>
  );
  const ways = [
    back && (
      <Button key="back" className="tour-back" type="button" onClick={back.press}>
        {back.label}
      </Button>
    ),
    main && (
      <Button key="main" variant="primary" className="tour-main" type="button" onClick={main.press}>
        {main.label}
      </Button>
    ),
  ];
  const go = (
    <span key="go" className="tour-go">
      {stacked ? ways.reverse() : ways}
    </span>
  );
  return (
    <>
      <span className="tour-arrow" aria-hidden="true" />
      <div ref={words} className="tour-words">
        {at && (
          <span className="tour-count" aria-hidden="true">
            {Array.from({ length: at[1] }, (_, i) => (
              <i key={i} data-on={i < at[0]} />
            ))}
          </span>
        )}
        <h2 id={titleId}>{title}</h2>
        <p id={bodyId} hidden={!body}>
          {body.split('\n\n').map((said, i) => (
            <span key={said}>
              {i > 0 && ' '}
              {said}
            </span>
          ))}
        </p>
      </div>
      <div ref={foot} className="tour-foot">
        {under ? [go, out] : [out, go]}
      </div>
    </>
  );
}
