// A block's quick menu, the one Today's timeline opens on a right-click, Shift-F10 or the menu key, and Week's grid
// opens the same way: what can be done to the block where it is in its day.

import { useState } from 'react';
import type { ReactNode } from 'react';
import { isPaused, nextBlock } from '../../../core/blocks';
import { instantMs } from '../../../core/dates';
import type { BlockRow } from '../../../core/queries';
import type { SlotContext } from '../../../core/slots';
import { requestPrompt } from '../../app/reminders';
import { useApp } from '../../app/store';
import { isTaskBlock } from '../../components/blocks/describe';
import type { BlockKind } from '../../components/blocks/describe';
import { WORDS } from '../../components/blocks/MissedSheet';
import { stageOf, useBlockCommands } from '../../components/blocks/useBlockCommands';
import type { MenuChoice, MenuEntry } from '../../components/Menu';
import { DeleteTask } from '../task';

export function useBlockMenu(o: {
  blocks: readonly BlockRow[];
  ctx: SlotContext;
  /** Opens the block in its popup. */
  open(b: BlockRow): void;
  /** Move to's "Choose a time…", on Week's grid. */
  chooseOnWeek(b: BlockRow): void;
  taskTitle?(id: string): string | undefined;
  /** The screen's own block commands, whose ask it draws; else the menu's own, drawn with it. */
  actions?: ReturnType<typeof useBlockCommands>;
}): { entriesOf(b: BlockRow, kind?: BlockKind): MenuEntry[] | null; act(b: BlockRow, id: string): void; shown: ReactNode } {
  const { clock } = useApp();
  const own = useBlockCommands();
  const actions = o.actions ?? own;
  /** Delete task from a block's menu, asking first. */
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  // One not yet started can come off the calendar, as Have you started's Skip takes it.
  const removable = (b: BlockRow) => !b.started_at && !b.result && !b.ended_at && instantMs(b.end) > clock.now();
  const moveTo = (b: BlockRow): MenuChoice[] => {
    const entries = actions.moveChoices(b, o.ctx);
    return entries.length ? [{ id: 'move', label: 'Move to', icon: 'calendar', submenu: entries }] : [];
  };
  // The popup's own actions, with "Did it" and "Remove from calendar" for a practice. None for a planning block, which
  // has its own flow, nor for another calendar's event.
  const entriesOf = (b: BlockRow, kind?: BlockKind): MenuEntry[] | null => {
    const practice = kind === 'practice';
    if (!kind || (!isTaskBlock(kind) && !practice)) return null;
    const words = WORDS[practice ? 'practice' : 'task'];
    const done: MenuChoice = { id: 'done', label: words.done, icon: 'done', tone: 'ok' };
    const open: MenuChoice = { id: 'open', label: 'Open', icon: 'notes' };
    const remove: MenuChoice[] = !removable(b) ? [] : [{ id: 'remove', label: 'Remove from calendar', icon: 'close' }];
    const del: MenuChoice[] = practice ? [] : [{ id: 'delete', label: 'Delete task…', icon: 'bin', tone: 'danger' }];
    const after = (rest: MenuChoice[]): MenuEntry[] => (rest.length ? ['separator', ...rest] : []);
    switch (stageOf(b, clock.now())) {
      case 'later':
        return [done, { id: 'start', label: 'Start now', icon: 'clock' }, ...moveTo(b), open, ...after([...remove, ...del])];
      case 'now': {
        const timer: MenuChoice = !b.started_at ? { id: 'start', label: 'Start', icon: 'clock' } : isPaused(b) ? { id: 'resume', label: 'Resume', icon: 'clock' } : { id: 'pause', label: 'Pause', icon: 'clock' };
        return [done, timer, ...moveTo(b), open, ...after([...remove, ...del])];
      }
      case 'gone':
        return [done, { id: 'partly', label: `${words.partly}…`, icon: 'partly' }, { id: 'not', label: words.not, icon: 'not-done' }, ...after([open, ...del])];
      case 'answered':
        return [open, ...after(del)];
    }
  };
  const act = (b: BlockRow, id: string) => {
    if (id.startsWith('move:')) return void actions.moveTo(b, id, o.ctx, () => o.chooseOnWeek(b));
    switch (id) {
      case 'done':
        return void actions.done(b, nextBlock(o.blocks.filter((x) => x.id !== b.id), clock));
      case 'start':
        return void actions.startNow(b);
      case 'pause':
        return void actions.pause(b);
      case 'resume':
        return void actions.resume(b);
      // Partly asks how much is left, or for a practice how much was done, as the end of a block does.
      case 'partly':
        return requestPrompt(b.id);
      case 'not':
        return void actions.answer(b, 'not');
      case 'open':
        return o.open(b);
      case 'remove':
        return void actions.skip(b);
      case 'delete':
        return setDeleting({ id: b.task_id!, title: o.taskTitle?.(b.task_id!) ?? b.title ?? '' });
    }
  };
  return {
    entriesOf,
    act,
    shown: (
      <>
        {!o.actions && own.asking}
        {deleting && <DeleteTask task={deleting} onClose={() => setDeleting(null)} />}
      </>
    ),
  };
}
