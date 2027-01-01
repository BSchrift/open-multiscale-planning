// Cmd+Z, or Ctrl+Z off the Mac, undoes the newest change on every screen, its toast gone or not: the toast's Undo while
// it shows, else the undo history's newest step. A text field keeps the keys for its own undo, an open menu keeps them
// from changing what it acts on, and Process, while open, has its own steps, which join the history as it closes. The
// Mac app's Edit › Undo comes here too, and says what it would undo.

import { useEffect } from 'react';
import { appleTitle } from '../components/Menu';
import { useToast } from '../components/Toast';
import { typing } from './lastEsc';
import { useApp } from './store';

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

  // Edit › Undo names the change it would undo, "Undo Mark Done", and is greyed out with none. In a text field it's the
  // field's own Undo, as it is while Process is open.
  useEffect(() => {
    const set = platform.setUndoItem;
    if (off || !set) return;
    let said = '';
    const show = (focus: EventTarget | null = document.activeElement) => {
      const name = typing(focus as Element | null) ? '' : toast.next();
      const item = { label: name ? appleTitle(`Undo ${name}`) : 'Undo', enabled: name !== null };
      if (JSON.stringify(item) === said) return;
      said = JSON.stringify(item);
      set(item);
    };
    // Read from the event: focus going from one field to another sends a focusout and a focusin, both naming where it goes.
    const onFocus = (event: FocusEvent) => show(event.type === 'focusin' ? event.target : event.relatedTarget);
    show();
    const stopWatch = toast.watch(show);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onFocus);
    return () => {
      stopWatch();
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onFocus);
      set({ label: 'Undo', enabled: true });
    };
  }, [off, toast, platform]);
}
