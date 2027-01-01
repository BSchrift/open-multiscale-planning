// Light or dark, from Settings. System leaves it to prefers-color-scheme in tokens.css, so it follows the system live;
// Light or Dark marks the root with data-theme, which wins.

import { useEffect } from 'react';
import type { Appearance } from '../../platform/types';
import { useColors } from './colors';
import { deviceChoice } from './deviceChoice';
import { useApp } from './store';

export const APPEARANCE_KEY = 'multiscale.appearance';
const choice = deviceChoice<Appearance>({
  key: APPEARANCE_KEY,
  mark: 'theme',
  usual: 'system',
  others: ['light', 'dark'],
  // What a phone's browser draws around the page (index.html).
  marked(appearance) {
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      const { scheme } = meta.dataset;
      meta.setAttribute('media', appearance === 'system' ? `(prefers-color-scheme: ${scheme})` : scheme === appearance ? 'all' : 'not all');
    }
  },
});

export const setAppearance = choice.set;
export const useAppearance = choice.use;

/** Passes the choice, and Colors', to the native window or status bar, where there is one, at launch and on each change. */
export function useNativeAppearance(): void {
  const { platform } = useApp();
  const appearance = useAppearance();
  const colors = useColors();
  useEffect(() => void platform.setAppearance?.(appearance, colors), [platform, appearance, colors]);
}
