// Show N done, or Hide done, under a task list whose done tasks wait out of view, and the tick that
// sends a task there.

import { useLayoutEffect, useRef } from 'react';
import { foldList } from '../app/motion';
import { useShowCompletedState } from '../app/showCompleted';
import { useApp } from '../app/store';
import { useToast } from './Toast';
import type { ToastStep } from './Toast';
import { useFocusLanding } from './useFocusLanding';

/** Nothing while the list has nothing done. `list` names the list for screen readers, as a page can have several. */
export function ShowCompleted(props: { count: number; list: string }) {
  const { layout } = useApp();
  const [shown, setShown] = useShowCompletedState();
  // The done tasks show or hide among the others, so the list eases to its new height. Its height is read as the
  // change is drawn, before the rows come or go: the choice is one for every list, so it may come from another list.
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(shown);
  const from = useRef<number | null>(null);
  if (was.current !== shown) {
    was.current = shown;
    from.current = box.current?.parentElement?.getBoundingClientRect().height ?? null;
  }
  useLayoutEffect(() => {
    const list = box.current?.parentElement;
    if (list && from.current !== null) foldList(list, from.current);
    from.current = null;
  }, [shown]);
  if (!props.count) return null;
  const text = shown ? 'Hide done' : `Show ${props.count} done`;
  return (
    <div ref={box}>
      <button
        className={`${layout === 'phone' ? 'link' : 'link small'} showcompleted`}
        type="button"
        aria-expanded={shown}
        aria-label={`${text} in ${props.list}`}
        onClick={() => setShown(!shown)}
      >
        {text}
      </button>
    </div>
  );
}

/** A tick's change for the undo history. */
export type TickStep = Omit<ToastStep, 'name' | 'after'>;

/** `tick` resolves to its change for the undo history once saved. */
type TickAway = (box: HTMLInputElement, title: string, tick: () => Promise<TickStep | undefined>) => Promise<void>;

/**
 * A tick that takes its row out of view: focus moves on to the next row's tick, else to the list's Show done,
 * and a toast offers Undo, which brings focus back to the row. Focus lands as the calling component renders, so call
 * this from one that stays while the row goes. `tick` resolves to something truthy once saved.
 */
export function useTickAway(): TickAway {
  const toast = useToast();
  const land = useFocusLanding();
  return async (box, title, tick) => {
    const list = box.closest('.taskline, .maintrow')?.parentElement;
    const boxes = () => [...(list?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    const all = boxes();
    // Past any that can't be ticked, such as cancelled ones.
    const next = all.slice(all.indexOf(box) + 1).find((c) => !c.disabled);
    land(() => next ?? list?.querySelector<HTMLElement>('.showcompleted'));
    const done = await tick();
    if (!done) return;
    const back = () => land(() => boxes().find((c) => c.getAttribute('aria-label') === `${title} done`));
    const message = `Marked ${title} done.`;
    toast.show(message, { step: { ...done, name: 'Mark done', after: back } });
  };
}
