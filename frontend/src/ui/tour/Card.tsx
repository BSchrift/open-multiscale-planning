// What the tour says of a step, and its buttons. TourHost.tsx places it, names it, and gives it the keyboard and focus.

import { useLayoutEffect, useRef } from 'react';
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
      <div className="tour-foot">
        {other && (
          <Button variant="quiet" className="tour-other" type="button" onClick={other.press}>
            {other.label}
          </Button>
        )}
        <span className="tour-go">
          {back && (
            <Button className="tour-back" type="button" onClick={back.press}>
              {back.label}
            </Button>
          )}
          {main && (
            <Button variant="primary" className="tour-main" type="button" onClick={main.press}>
              {main.label}
            </Button>
          )}
        </span>
      </div>
    </>
  );
}
