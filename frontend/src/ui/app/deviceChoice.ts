// A choice from Settings, Appearance, kept on this device only and marked on the page's root for tokens.css to read:
// Light or Dark, Colors and a computer's Text size. public/appearance.js marks each before the first paint from the same
// key, and this keeps it in step after that, in this tab and in the app's others.

import { useSyncExternalStore } from 'react';

interface Options<T extends string> {
  key: string;
  /** The data attribute on the root, which has none for the usual choice. */
  mark: string;
  usual: T;
  /** The choices but the usual one. Anything else kept there reads as the usual. */
  others: readonly T[];
  /** What else follows the choice. */
  marked?(choice: T): void;
}

// What another tab changes comes as a storage event, with no key when it clears everything, as signing out does.
const changed = new Map<string, () => void>();
// The history checks read screens' data under Node, which has no window.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key === null) for (const read of changed.values()) read();
    else changed.get(event.key)?.();
  });

export function deviceChoice<T extends string>({ key, mark, usual, others, marked }: Options<T>) {
  const listeners = new Set<() => void>();
  let current: T = usual;
  // Set where storage wouldn't take the choice, which then holds for this session whatever storage still reads as.
  let unsaved = false;

  function read(): T {
    if (unsaved) return current;
    try {
      const stored = localStorage.getItem(key);
      current = others.find((other) => other === stored) ?? usual;
    } catch {
      // Storage can be blocked; the choice still holds for this session.
    }
    return current;
  }

  function show(choice: T): void {
    if (choice === usual) delete document.documentElement.dataset[mark];
    else document.documentElement.dataset[mark] = choice;
    marked?.(choice);
    for (const notify of listeners) notify();
  }

  function set(next: T): void {
    current = next;
    unsaved = false;
    try {
      if (next === usual) localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    } catch {
      unsaved = true;
    }
    show(next);
  }

  changed.set(key, () => {
    unsaved = false;
    show(read());
  });

  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    return () => void listeners.delete(notify);
  };
  return { set, use: (): T => useSyncExternalStore(subscribe, read) };
}
