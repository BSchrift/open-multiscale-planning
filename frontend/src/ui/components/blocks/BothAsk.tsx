// "Schedule both at the same time?" when a block lands on another block: a drag on Week or Today, Move here or Place
// here, or a card dropped from Unscheduled. Keep both, the default and Enter's choice, leaves both, side by side.
// Replace sends the blocks landed on back to be placed again. Cancel changes nothing, and Esc or a press outside is
// Cancel, so its answer is never about a block moved since. Other calendars' events never ask, and a block under way or
// gone by can only be kept. On desktop it hangs under what has focus, the block let go or the button pressed; on phone
// it's a sheet, as the app's Popover is. Hold to create never asks: it keeps its overlap.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { perf } from '../../../core/perf';
import type { Slot } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { useApp } from '../../app/store';
import { Button } from '../ds/Button';
import { Sheet } from '../Sheet';
import { useDialogFocus } from '../useDialogFocus';

export type BothAnswer = 'keep' | 'replace' | 'cancel';

/** A block landed on, and whether it can only stay: under way, or gone by. */
export interface Landed {
  id: string;
  title: string;
  fixed?: boolean;
}

/**
 * The blocks a new time lands on that its old time didn't, so arrow steps or a drag across a block ask once. Leaves out
 * the block itself.
 */
export function landsOn<T extends { id: string; date: LocalDate; start: number; end: number }>(blocks: readonly T[], self: string | null, slot: Slot, from?: Slot | null): T[] {
  const on = (b: T, s: Slot) => b.date === s.date && b.start < s.end && s.start < b.end;
  return blocks.filter((b) => b.id !== self && on(b, slot) && !(from && on(b, from)));
}

const names = new Intl.ListFormat('en-GB');

/** Asks, and resolves to the answer. `asking` is the question while it's open, to draw anywhere in the screen. */
export function useBothAsk(): { ask(title: string, on: readonly Landed[]): Promise<BothAnswer>; asking: ReactNode } {
  const [open, setOpen] = useState<{ title: string; on: readonly Landed[]; answer(a: BothAnswer): void } | null>(null);
  const ask = (title: string, on: readonly Landed[]) => {
    // The answer is a person's time, so a drop that asks isn't timed.
    perf.cancel('drag.drop');
    return new Promise<BothAnswer>((resolve) =>
      setOpen({
        title,
        on,
        answer: (a) => {
          setOpen(null);
          resolve(a);
        },
      }),
    );
  };
  return { ask, asking: open && <BothQuestion {...open} /> };
}

function BothQuestion(props: { title: string; on: readonly Landed[]; answer(a: BothAnswer): void }) {
  const { layout } = useApp();
  const label = 'Schedule both at the same time?';
  const canReplace = props.on.some((x) => !x.fixed);
  const body = (
    <>
      <p className="small">{`${props.title} overlaps ${names.format(props.on.map((x) => x.title))}.`}</p>
      <div className={layout === 'phone' ? 'stack8' : 'row'}>
        <Button size="compact" className={layout === 'phone' ? 'grow' : undefined} type="button" onClick={() => props.answer('cancel')}>
          Cancel
        </Button>
        {canReplace && (
          <Button size="compact" className={layout === 'phone' ? 'grow' : undefined} type="button" onClick={() => props.answer('replace')}>
            Replace
          </Button>
        )}
        <Button variant="primary" size="compact" className={layout === 'phone' ? 'grow' : undefined} type="button" autoFocus onClick={() => props.answer('keep')}>
          Keep both
        </Button>
      </div>
      {canReplace && <p className="small quiet">{`Replace takes ${names.format(props.on.filter((x) => !x.fixed).map((x) => x.title))} off the calendar, to place again.`}</p>}
    </>
  );
  if (layout === 'phone') {
    return (
      <Sheet label={label} className="bothsheet" onClose={() => props.answer('cancel')}>
        {body}
      </Sheet>
    );
  }
  return <Hanging label={label} onClose={() => props.answer('cancel')}>{body}</Hanging>;
}

/**
 * Fixed under whatever had focus as it opened, or over it near the bottom of the screen, and never off its edges, nor
 * past the side of the popup that asked. Drawn at the layout's root, over the page and any popup: what asks can sit in a
 * part of the screen that others are drawn over, as the Schedule step's list is by the week beside it, or close as it
 * asks, as Capture does.
 */
export function Hanging(props: { label: string; onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  const [{ at, edge }] = useState(() => {
    const el = document.activeElement === document.body ? null : document.activeElement;
    return { at: el?.getBoundingClientRect(), edge: el?.closest('.sheet')?.getBoundingClientRect().right ?? innerWidth };
  });
  const [root] = useState(() => document.querySelector('[data-layout]') ?? document.body);
  // Placed from its own size before it's drawn.
  useLayoutEffect(() => {
    const el = ref.current!;
    const [width, height] = [el.offsetWidth, el.offsetHeight];
    const below = at ? at.bottom + 4 : (innerHeight - height) / 2;
    el.style.left = `${Math.max(8, Math.min(edge - width - 8, at ? at.left : (innerWidth - width) / 2))}px`;
    // What had focus can have moved out of sight, as a row coming in above the day does to a block.
    const top = at && below + height > innerHeight - 8 ? at.top - height - 4 : below;
    el.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, top))}px`;
  }, [at, edge, ref]);
  // A press outside is Cancel, but not one on a toast's Undo. Heard on its way down, as a block pressed to drag stops it.
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!ref.current?.contains(target) && !target.closest?.('.toast')) close.current();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  }, [ref]);
  return createPortal(
    <div ref={ref} className="panel stack8 popover bothask" role="dialog" aria-modal="true" aria-label={props.label} tabIndex={-1}>
      <div className="strong">{props.label}</div>
      {props.children}
    </div>,
    root,
  );
}
