// Light or dark, from Settings, kept on this device only. System leaves it to prefers-color-scheme in tokens.css, so
// it follows the system live; Light or Dark marks the root with data-theme, which wins. public/appearance.js marks it
// before the first paint from the same key, and this keeps it in step after that.

import { useEffect, useSyncExternalStore } from 'react';
import type { Appearance } from '../../platform/types';
import { useColors } from './colors';
import { useApp } from './store';

export const APPEARANCE_KEY = 'multiscale.appearance';
const listeners = new Set<() => void>();
let current: Appearance = 'system';
/** Set where storage wouldn't take the choice, which then holds for this session whatever storage still reads as. */
let unsaved = false;

function read(): Appearance {
  if (unsaved) return current;
  try {
    const stored = localStorage.getItem(APPEARANCE_KEY);
    current = stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    // Storage can be blocked; the choice still holds for this session.
  }
  return current;
}

export function setAppearance(next: Appearance): void {
  current = next;
  unsaved = false;
  try {
    if (next === 'system') localStorage.removeItem(APPEARANCE_KEY);
    else localStorage.setItem(APPEARANCE_KEY, next);
  } catch {
    unsaved = true;
  }
  if (next === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  // What a phone's browser draws around the page (index.html).
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const { scheme } = meta.dataset;
    meta.setAttribute('media', next === 'system' ? `(prefers-color-scheme: ${scheme})` : scheme === next ? 'all' : 'not all');
  }
  for (const notify of listeners) notify();
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, read);
}

/** Passes the choice, and Colors', to the native window or status bar, where there is one, at launch and on each change. */
export function useNativeAppearance(): void {
  const { platform } = useApp();
  const appearance = useAppearance();
  const colors = useColors();
  useEffect(() => void platform.setAppearance?.(appearance, colors), [platform, appearance, colors]);
}
