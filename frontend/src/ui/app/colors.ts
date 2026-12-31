// The app's colours, from Settings: Brown, the default, Orange or Blue, each in light and dark. Orange and Blue mark the
// root with data-colors, which tokens.css reads. What's drawn outside the page is told by useNativeAppearance
// (appearance.ts) and, for the iPhone's widgets, in their snapshot (widgets.ts).

import type { Colors } from '../../platform/types';
import { deviceChoice } from './deviceChoice';

export const COLORS_KEY = 'multiscale.colors';
const choice = deviceChoice<Colors>({ key: COLORS_KEY, mark: 'colors', usual: 'brown', others: ['orange', 'blue'] });

export const setColors = choice.set;
export const useColors = choice.use;
