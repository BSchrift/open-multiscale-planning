// Mosa herself, once for the whole tour, so that she can leave one step and come to the next: where she stands, and the
// clock she keeps. It runs only while she moves.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { FigureProps } from '../types';
import { act, alone, drawing, held, leaving, settling, things } from './act';
import type { Act, Shot } from './act';
import { MOVES } from './moves';
import type { Move } from './moves';
import { moveFor } from './steps';

/** She, and what she plays with, at a moment. What's behind the edge is hidden by it. */
export function Drawn({ shot, id }: { shot: Shot; id: string }): ReactNode {
  const { behind, down } = shot;
  const under = behind ? 0 : (MOVES[shot.move] as Move).under;
  const cut = (what: ReactNode) => (
    <g clipPath={under === undefined ? undefined : `url(#${id}-edge)`}>
      <g transform={down ? `translate(0 ${down})` : undefined}>{what}</g>
    </g>
  );
  return (
    <>
      <clipPath id={`${id}-edge`}>
        <path d={`M-300-400H300V${under ?? 0}H-300Z`} />
      </clipPath>
      {shot.move === 'box' ? (
        // She comes up in it, so the front of it is over her from the start.
        <g opacity={shot.things < 1 ? shot.things : undefined}>{cut(drawing(shot, id))}</g>
      ) : shot.things < 1 ? (
        <>
          <g opacity={shot.things}>{things(shot, id)}</g>
          {cut(alone(shot, id))}
        </>
      ) : (
        cut(drawing(shot, id))
      )}
    </>
  );
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Mosa({ id, place, phase }: FigureProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [now, draw] = useState<Shot | null>(null);
  const last = useRef<Shot | null>(null);
  last.current = now;
  const stands = useRef<{ x: number; y: number } | null>(null);
  const key = place && id ? `${id}${place.on}` : null;

  useLayoutEffect(() => {
    if (phase === 'coming' || (!key && phase === 'shown')) {
      draw(null);
      return;
    }
    const was = last.current;
    let next: Act | null = null;
    if (phase === 'leaving' || phase === 'closing') {
      if (!was || still()) return;
      next = leaving(was);
    } else {
      const name = moveFor(id!, place!.on);
      if (still()) return draw(held(name));
      const same = was && stands.current && Math.hypot(stands.current.x - place!.x, stands.current.y - place!.y) < 2;
      stands.current = { x: place!.x, y: place!.y };
      // Back from the question, she keeps the place she has.
      if (same && was!.move === 'blink' && id !== 'skip') return;
      next = (same && settling(was!, name)) || act(name);
    }
    // Always there while she moves, and gone when she's still, so a page that's being read has nothing running on it.
    const doing = next;
    const clock = svg.current!.animate([], { duration: 1000, iterations: Infinity });
    let frame = 0;
    const each = () => {
      // Turned on as she moves, she keeps still from there.
      if (still()) {
        clock.cancel();
        return draw(phase === 'shown' ? held(moveFor(id!, place!.on)) : null);
      }
      const t = Number(clock.currentTime ?? 0) / 1000;
      draw(doing.at(Math.min(t, doing.seconds)));
      if (t < doing.seconds) frame = requestAnimationFrame(each);
      else clock.cancel();
    };
    each();
    return () => {
      cancelAnimationFrame(frame);
      clock.cancel();
    };
    // A step comes and goes once. Where it is can change under her, and she goes with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, phase]);

  // The light swings as she hits it, by no more than the room round the part that's lit.
  const swing = (now && phase === 'shown' && !still() && (MOVES[now.move] as Move).swing?.(now.t)) || 0;
  useEffect(() => {
    const light = svg.current?.closest('.tour')?.querySelector<HTMLElement>('.tour-light');
    if (light) light.style.rotate = swing ? `${(Math.max(-1, Math.min(1, swing / 5)) * 3 * 360) / (Math.PI * Math.max(light.offsetWidth, 60))}deg` : '';
  }, [swing]);

  const size = place ? place.tall : 0;
  return (
    <svg ref={svg} className="mosa" viewBox="0 0 100 100" aria-hidden="true" style={{ left: place?.x ?? 0, top: place?.y ?? 0, width: size, height: size }}>
      {now && place && <Drawn shot={now} id="mosa" />}
    </svg>
  );
}
