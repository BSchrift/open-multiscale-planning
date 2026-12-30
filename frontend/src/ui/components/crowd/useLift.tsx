// A press on a drawn day, where short blocks are close together: it brings up the ones it could have meant as cards
// (Lift.tsx). Anywhere else, and from the keys or a screen reader, which are on one block already, the block opens as it
// always has. Today, Week and planning's Schedule step use it.

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { clickWherePressed, GRAB_PX } from '../weekgrid/drop';
import { Lift } from './Lift';
import type { Card } from './Lift';
import { pressed } from './press';

const idOf = (el: HTMLElement) => el.dataset.block ?? el.dataset.id ?? el.dataset.raised!;
/** The blocks drawn on a day, by the id each carries. */
const blocksOn = (day: Element) => [...day.querySelectorAll<HTMLElement>('[data-block], [data-id]')].map((el) => ({ el, id: idOf(el) }));
const blockOn = (day: Element, id: string) => blocksOn(day).find((b) => b.id === id)?.el;

/** A block being moved by its card: the block itself, and how far below the block's middle the pointer is. */
export interface ByCard {
  block: HTMLElement;
  /** Added to the drag, so the block comes to the pointer. */
  off: number;
  /** To call once the hold lifts it, which takes the cards away. */
  lifted(): void;
}

export function useLift(host: {
  phone: boolean;
  /** What a block's card shows; null for one that has none, such as a task being placed. */
  card(id: string): Card | null;
  /** What a press on the block alone does. */
  open(id: string, from: DOMRect): void;
  /** The block's own hold, by its card. */
  hold?(id: string, by: ByCard): ((e: ReactPointerEvent) => void) | undefined;
}) {
  const { phone } = host;
  /** Each press's cards are their own, so one made while the last ones still go back brings up new ones. */
  const presses = useRef(0);
  const [up, setUp] = useState<{ press: number; day: Element; near: string; at: { x: number; y: number }; ids: string[]; held?: boolean; picked?: string } | null>(null);
  /** Where the last press on a block began, which is where its click counts from. */
  const began = useRef<{ block: Element; clientX: number; clientY: number } | null>(null);
  const cards = up ? up.ids.flatMap((id) => host.card(id) ?? []) : [];
  const empty = !!up && !cards.length;
  useEffect(() => {
    if (empty) setUp(null);
  }, [empty]);

  /** Brings up the cards for a press on a block, where it could have meant another. False when it's that block's. */
  const press = (el: Element, at: { clientX: number; clientY: number }): boolean => {
    const [day, block] = [el.closest('[data-drop-date]'), el.closest<HTMLElement>('[data-block], [data-id], [data-raised]')];
    if (!day || !block || !host.card(idOf(block))) return false;
    const boxes = blocksOn(day).flatMap(({ el: b, id }) => {
      const { top, bottom, left, right } = b.getBoundingClientRect();
      return bottom > top && host.card(id) ? [{ id, top, bottom, left, right }] : [];
    });
    const meant = pressed(boxes, at.clientX, at.clientY, phone);
    if (!meant?.cards.length) return false;
    setUp({ press: ++presses.current, day, near: meant.near, at: { x: at.clientX, y: at.clientY }, ids: meant.cards });
    return true;
  };

  return {
    /** For the element a day is drawn on: a click that slides off a block is still one on it. */
    day: {
      onPointerDownCapture: (e: ReactPointerEvent<HTMLElement>) => {
        // The block, not a button inside it, such as its × or Start early, which has a press of its own.
        const block = (e.target as Element).closest<HTMLElement>('button, [data-block], [data-id], [data-raised]');
        if (!block?.matches('[data-block], [data-id], [data-raised]')) return;
        began.current = { block, clientX: e.clientX, clientY: e.clientY };
        clickWherePressed(e, block);
      },
    },
    press,
    /** The same for a click, which from the keys or a screen reader is on the one block. */
    click: (e: MouseEvent) => {
      const from = began.current;
      const its = from?.block === e.currentTarget && Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) < GRAB_PX;
      return e.detail > 0 && press(e.currentTarget, its ? from : e);
    },
    /** The class of a block whose card is up, for the place it left. */
    risen: (id: string) => (up && !up.held && up.picked !== id && up.ids.includes(id) ? ' risen' : ''),
    layer: up && cards.length > 0 && (
      <Lift
        key={up.press}
        cards={cards}
        placeOf={(id) => blockOn(up.day, id)?.getBoundingClientRect() ?? up.day.getBoundingClientRect()}
        near={up.near}
        at={up.at}
        lane={up.day.getBoundingClientRect()}
        phone={phone}
        held={!!up.held}
        onPick={(id, from) => {
          // The block takes focus first, so what opens gives it back there rather than to a card that has gone.
          blockOn(up.day, id)?.focus({ preventScroll: true });
          setUp((u) => u && { ...u, picked: id });
          host.open(id, from);
        }}
        onPress={(id, e, lifted) => {
          const block = blockOn(up.day, id);
          if (!block) return;
          const r = block.getBoundingClientRect();
          host.hold?.(id, { block, off: e.clientY - (r.top + r.bottom) / 2, lifted })?.(e);
        }}
        onHeld={() => setUp((u) => u && { ...u, held: true })}
        onCancel={() => blockOn(up.day, up.near)?.focus({ preventScroll: true })}
        onClose={() => setUp((u) => (u?.press === up.press ? null : u))}
      />
    ),
  };
}
