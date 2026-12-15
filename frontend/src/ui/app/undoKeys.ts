// Cmd+Z, or Ctrl+Z off the Mac, undoes the newest change on every screen, its toast gone or not: the toast's Undo while
// it shows, else the undo history's newest step. A text field keeps the keys for its own undo, an open menu keeps them
// from changing what it acts on, and Process, while open, has its own steps, which join the history as it closes. The
// Mac app's Edit › Undo comes here too.

import { useEffect } from 'react';
import { useToast } from '../components/Toast';
import { useApp } from './store';

/** Inputs that take no typing, so have no undo of their own. */
const UNTYPED = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image']);

/** Whether focus is where typing goes: a text field or area, a select, or anything editable. */
function typing(el: Element | null): boolean {
  if (el instanceof HTMLInputElement) return !UNTYPED.has(el.type);
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);
}

/** Off while Process is open. */
export function useUndoKeys(off: boolean): void {
  const toast = useToast();
  const { platform } = useApp();
  useEffect(() => {
    if (off) return;
    // Whether it took it: not in a text field, nor with a menu open.
    const undo = () => {
      if (typing(document.activeElement) || document.querySelector('[role=menu]')) return false;
      toast.undo();
      return true;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key.toLowerCase() !== 'z' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      // Taken, it's kept from the browser's own undo, and in the Mac app from Edit › Undo.
      if (undo()) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    const stopMenu = platform.onUndo?.(undo);
    return () => {
      window.removeEventListener('keydown', onKey);
      stopMenu?.();
    };
  }, [off, toast, platform]);
}
