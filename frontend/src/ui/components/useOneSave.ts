// A form's save, one at a time.

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

/**
 * A form's submit, which does nothing when it comes again before the last has been written, as from Enter pressed twice
 * or a double press on its button. Otherwise each press adds another of what it makes. Written, it takes the next only
 * once React has drawn what the save set, such as the form gone or emptied.
 */
export function useOneSave(save: (event: FormEvent) => unknown): (event: FormEvent) => Promise<void> {
  const saving = useRef(false);
  const [saves, setSaves] = useState(0);
  useEffect(() => void (saving.current = false), [saves]);
  return async (event) => {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    try {
      await save(event);
    } finally {
      setSaves((n) => n + 1);
    }
  };
}
