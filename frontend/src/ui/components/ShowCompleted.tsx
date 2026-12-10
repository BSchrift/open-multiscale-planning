// Show N completed, or Hide completed, under a task list whose completed tasks wait out of view, and the tick that
// sends a task there.

import { useShowCompletedState } from '../app/showCompleted';
import { useApp } from '../app/store';
import { useToast } from './Toast';
import type { ToastStep } from './Toast';
import { useFocusLanding } from './useFocusLanding';

/** Nothing while the list has nothing completed. `list` names the list for screen readers, as a page can have several. */
export function ShowCompleted(props: { count: number; list: string }) {
  const { layout } = useApp();
  const [shown, setShown] = useShowCompletedState();
  if (!props.count) return null;
  const text = shown ? 'Hide completed' : `Show ${props.count} completed`;
  return (
    <div>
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

interface TickAway {
  /** `tick` resolves to its change for the undo history once saved. */
  (box: HTMLInputElement, title: string, tick: () => Promise<TickStep | undefined>): Promise<void>;
  /** For a caller whose tick isn't in the undo history yet: `untick` takes it back. */
  (box: HTMLInputElement, title: string, tick: () => Promise<unknown>, untick: () => Promise<unknown>): Promise<void>;
}

/**
 * A tick that takes its row out of view: focus moves on to the next row's tick, else to the list's Show completed,
 * and a toast offers Undo, which brings focus back to the row. Focus lands as the calling component renders, so call
 * this from one that stays while the row goes. `tick` resolves to something truthy once saved.
 */
export function useTickAway(): TickAway {
  const toast = useToast();
  const land = useFocusLanding();
  return async (box: HTMLInputElement, title: string, tick: () => Promise<unknown>, untick?: () => Promise<unknown>) => {
    const list = box.closest('.taskline, .maintrow')?.parentElement;
    const boxes = () => [...(list?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    const all = boxes();
    // Past any that can't be ticked, such as cancelled ones.
    const next = all.slice(all.indexOf(box) + 1).find((c) => !c.disabled);
    land(() => next ?? list?.querySelector<HTMLElement>('.showcompleted'));
    const done = await tick();
    if (!done) return;
    const back = () => land(() => boxes().find((c) => c.getAttribute('aria-label') === `${title} done`));
    const message = `Completed ${title}.`;
    if (!untick) return toast.show(message, { step: { ...(done as TickStep), name: 'Mark done', after: back } });
    toast.show(message, {
      undo: () => {
        back();
        return untick();
      },
    });
  };
}
