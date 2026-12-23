// Show N done, or Hide done, under a task list whose done tasks wait out of view, and the tick that
// sends a task there.

import { useShowCompletedState } from '../app/showCompleted';
import { useApp } from '../app/store';
import { FoldHeader } from './ds/Layout';
import { useToast } from './Toast';
import type { ToastStep } from './Toast';
import { useFocusLanding } from './useFocusLanding';

/**
 * Nothing while the list has nothing done. `list` names the list for screen readers, as a page can have several. With a
 * `label`, such as One offs' Done today, it's a FoldHeader named by that and its count.
 */
export function ShowCompleted(props: { count: number; list: string; label?: string }) {
  const { layout } = useApp();
  const [shown, setShown] = useShowCompletedState();
  if (!props.count) return null;
  if (props.label) {
    return (
      <div className="tasksdone">
        <FoldHeader className="showcompleted" label={props.label} count={props.count} open={shown} onToggle={() => setShown(!shown)} />
      </div>
    );
  }
  const text = shown ? 'Hide done' : `Show ${props.count} done`;
  return (
    <div className="tasksdone">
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
    const list = box.closest('.dllist');
    const boxes = () => [...(list?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    const all = boxes();
    // Past any that can't be ticked, such as cancelled ones.
    const next = all.slice(all.indexOf(box) + 1).find((c) => !c.disabled);
    // A Later group has no Show done of its own: what's ticked there waits behind the main list's.
    const home = list?.querySelector('.taskfoot') ? list : box.closest('.pane, [data-layout]');
    land(() => next ?? home?.querySelector<HTMLElement>('.showcompleted'));
    const done = await tick();
    if (!done) return;
    const back = () => land(() => boxes().find((c) => c.getAttribute('aria-label') === `${title} done`));
    const message = `Marked ${title} done.`;
    toast.show(message, { step: { ...done, name: 'Mark done', after: back } });
  };
}
