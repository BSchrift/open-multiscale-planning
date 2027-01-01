// A form's save, one at a time.

import { useRef } from 'react';
import type { FormEvent } from 'react';

/**
 * A form's submit, which does nothing when it comes again before the last has been written, as from Enter pressed twice
 * or a double press on its button. Otherwise each press adds another of what it makes.
 */
export function useOneSave(save: (event: FormEvent) => unknown): (event: FormEvent) => Promise<void> {
  const saving = useRef(false);
  return async (event) => {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    try {
      await save(event);
    } finally {
      saving.current = false;
    }
  };
}
