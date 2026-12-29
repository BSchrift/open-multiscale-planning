// The blocks a press could have meant, risen off the calendar as cards: each big enough to press, with its whole name
// and time. The nearest lands under the press, so a second press in the same place picks it. The one picked opens and the
// others go back. Cancel, a press outside, Escape or scrolling puts them all back, and holding a card moves its block.
// They rise in --dur-slow and go back in --dur-medium, on the app's curve; with reduced motion they're there and gone at
// once. useLift.tsx says when.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, WheelEvent } from 'react';
import { createPortal } from 'react-dom';
import { ms, still } from '../../app/motion';
import { Button } from '../ds/Button';
import { useDialogFocus } from '../useDialogFocus';
import './lift.css';

export interface Card {
  id: string;
  /** The word drawn before the title, if any: Now, Partly or Not done. */
  lead: string;
  title: string;
  /** '11am to 11:15am' */
  time: string;
  /** Drawn after the time, such as Conflicts with Tile delivery. */
  note?: string | undefined;
  /** Said after what's drawn: its kind, and anything else its block says. */
  also: string;
  /** The block's look, from blockClass, and what it draws before its title. */
  cls: string;
  marks?: ReactNode;
}

/** A press this soon after they rise is the first one's own click or bounce, not a choice. */
const BOUNCE_MS = 250;

const boxAt = (from: DOMRect, to: DOMRect) => `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / (to.width || 1)}, ${from.height / (to.height || 1)})`;
/** Moves a card between its block's place and its own, its words fading so they aren't seen squeezed. */
function travel(card: HTMLElement, block: DOMRect, way: 'up' | 'back'): Promise<unknown> {
  const onBlock = { transform: boxAt(block, card.getBoundingClientRect()) };
  const [there, faded] = [{ transform: 'none' }, { opacity: 0 }];
  const how: KeyframeAnimationOptions = {
    duration: ms(way === 'up' ? '--dur-slow' : '--dur-medium'),
    easing: getComputedStyle(document.documentElement).getPropertyValue('--ease').trim() || 'ease-out',
    fill: way === 'up' ? 'none' : 'forwards',
  };
  card.firstElementChild?.animate(way === 'up' ? [faded, { ...faded, offset: 0.25 }, { opacity: 1 }] : [{ opacity: 1 }, { ...faded, offset: 0.5 }, faded], how);
  return card.animate(way === 'up' ? [onBlock, there] : [there, onBlock], how).finished;
}
const moves = () => !still() && typeof Element.prototype.animate === 'function';

export function Lift(props: {
  cards: readonly Card[];
  /** Where a card's block is drawn. */
  placeOf(id: string): DOMRect;
  near: string;
  /** The press. */
  at: { x: number; y: number };
  /** The day they rise from. */
  lane: DOMRect;
  phone: boolean;
  /** One is being moved: they're out of sight until the pointer lets go. */
  held: boolean;
  /** `from` is where the card is drawn, for what opens to grow from. */
  onPick(id: string, from: DOMRect): void;
  /** What a press on a card does besides picking it: `lifted` is called once it's held and moves. */
  onPress(id: string, e: ReactPointerEvent<HTMLElement>, lifted: () => void): void;
  onHeld(): void;
  /** None was picked or moved, so focus goes back to the block pressed. */
  onCancel(): void;
  /** They're back in place. */
  onClose(): void;
}) {
  const { cards, near, at, lane, phone, held } = props;
  const room = useRef<HTMLDivElement>(null);
  const [going, setGoing] = useState(false);
  const gone = useRef(false);
  const risen = useRef(0);
  const behind = useRef<Element[]>([]);
  const drawn = () => [...(box.current?.querySelectorAll<HTMLElement>('[data-pick]') ?? [])];
  const reachable = () => {
    for (const el of behind.current) el.removeAttribute('inert');
    behind.current = [];
  };

  /** Puts them back after `first`, all but one picked. Whatever takes them away first is all that does. */
  const putBack = (first?: () => void, picked?: string) => {
    if (gone.current) return;
    gone.current = true;
    reachable();
    first?.();
    if (!moves()) return props.onClose();
    setGoing(true);
    // Once what opened has drawn, which can scroll the day.
    requestAnimationFrame(() => {
      const back = drawn().filter((c) => c.dataset.pick !== picked);
      void Promise.allSettled(back.map((c) => travel(c, props.placeOf(c.dataset.pick!), 'back'))).then(props.onClose);
    });
  };
  const early = (e: { timeStamp: number }) => e.timeStamp - risen.current < BOUNCE_MS;
  const cancel = (e: { timeStamp: number }) => !early(e) && putBack(props.onCancel);
  const pick = (id: string, card: HTMLElement) =>
    putBack(() => {
      const from = card.getBoundingClientRect();
      card.style.visibility = 'hidden';
      props.onPick(id, from);
    }, id);

  const box = useDialogFocus<HTMLDivElement>(() => putBack(props.onCancel));
  // Laid out with the nearest under the press, inside the room the screen leaves, before it's painted.
  useLayoutEffect(() => {
    const el = box.current!;
    const card = drawn().find((c) => c.dataset.pick === near) ?? drawn()[0];
    if (!card) return;
    const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
    const [r, wide, tall] = [room.current!.getBoundingClientRect(), el.offsetWidth - 2 * pad, el.offsetHeight - 2 * pad];
    const inside = (want: number, size: number, all: number) => Math.max(0, Math.min(want, all - size));
    const middle = card.offsetTop - pad + card.offsetHeight / 2;
    const top = inside(at.y - r.top - middle, tall, r.height);
    el.style.left = `${inside((phone ? lane.left : at.x - wide / 2) - r.left, wide, r.width)}px`;
    el.style.top = `${top}px`;
    // More than fit: they scroll, with the nearest still under the press.
    el.scrollTop = middle - (at.y - r.top - top);
    // VoiceOver on iPhone doesn't reliably keep to aria-modal, so what's behind is inert too.
    behind.current = [...document.querySelectorAll('[data-layout] > .mainarea, [data-layout] > .tabs, [data-layout] > .fab')].filter((e) => !e.hasAttribute('inert'));
    for (const e of behind.current) e.setAttribute('inert', '');
    card.focus({ preventScroll: true });
    if (moves()) for (const c of drawn()) void travel(c, props.placeOf(c.dataset.pick!), 'up').catch(() => undefined);
    risen.current = performance.now();
    return reachable;
    // Only as they rise: they stay put while they're up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Where they were drawn no longer holds once the window changes size.
  useEffect(() => {
    const resized = () => putBack(props.onCancel);
    addEventListener('resize', resized);
    return () => removeEventListener('resize', resized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hold = (id: string) => (e: ReactPointerEvent<HTMLElement>) =>
    props.onPress(id, e, () => {
      // Kept in the page, out of sight, until the pointer lets go: a finger's moves stop coming once what it pressed goes.
      gone.current = true;
      reachable();
      props.onHeld();
      const end = () => {
        removeEventListener('pointerup', end);
        removeEventListener('pointercancel', end);
        setTimeout(props.onClose);
      };
      addEventListener('pointerup', end);
      addEventListener('pointercancel', end);
    });
  const keys = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll('button')];
    all.at((all.indexOf(document.activeElement as HTMLButtonElement) + step) % all.length)?.focus();
  };

  // Something else took the focus, such as Search from its keys: they go, and leave it there.
  const left = (e: FocusEvent) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && putBack();
  /** A mouse's wheel turns the cards while they don't all fit. Otherwise it puts them back, wherever it is. */
  const wheel = (e: WheelEvent) => box.current!.scrollHeight <= box.current!.clientHeight && cancel(e);

  return createPortal(
    <div className={`lift${going ? ' going' : ''}${held ? ' held' : ''}`} aria-hidden={going || undefined} onWheel={wheel}>
      {/* On the release rather than the press, so what's under it isn't pressed as they go. */}
      <div className="liftback" onClick={cancel} onTouchMove={cancel} />
      <div ref={room} className="liftroom">
        <div ref={box} className="liftcards" role="dialog" aria-modal="true" aria-label={`Which block? ${cards.length === 1 ? '1 is' : `${cards.length} are`} here`} tabIndex={-1} style={phone ? { width: lane.width } : undefined} onKeyDown={keys} onBlur={left}>
          {cards.map((c) => (
            <button key={c.id} type="button" className={`liftcard ${c.cls}`} data-pick={c.id} aria-label={`${c.lead ? `${c.lead}, ` : ''}${c.title}, ${c.time}. ${c.note ? `${c.note}. ` : ''}${c.also}`} onClick={(e) => !early(e) && pick(c.id, e.currentTarget)} onPointerDown={hold(c.id)}>
              <span className="liftwords">
                <span className="liftname">
                  {c.marks}
                  <span className="blktitle">{c.title}</span>
                </span>{' '}
                <span className="lifttime">
                  {c.time}
                  {c.note && `. ${c.note}`}
                </span>
              </span>
            </button>
          ))}
          <Button type="button" size="compact" className="liftcancel" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </div>
    </div>,
    document.querySelector('[data-layout]') ?? document.body,
  );
}
