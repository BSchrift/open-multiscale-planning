// Esc for a part open inside a dialog, such as a list under a field or an inline form: it closes that part alone, and
// the dialog stays. The dialog listens on its own element, so a React handler, which runs once the key has reached the
// root, would hear it after the dialog had closed.

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

/** While `close` is given, Esc pressed inside the element runs it and goes no further. */
export function useEscape(ref: RefObject<HTMLElement | null>, close: (() => void) | null) {
  const run = useRef(close);
  run.current = close;
  const on = !!close;
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.stopPropagation();
      event.preventDefault();
      run.current?.();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [ref, on]);
}
