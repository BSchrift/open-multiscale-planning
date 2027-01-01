// A computer's Text size, from Settings: Default, Large or Larger. Large and Larger mark the root with data-textsize, which
// tokens.css reads to set the text styles and --text, how many times the usual size words are. Widths that hold words are
// multiplied by it, and a window takes the layout one that many times narrower would, as the browser's own zoom has it,
// since that's the room its words leave. The iPhone app follows the phone's setting instead.

import { deviceChoice } from './deviceChoice';

export type TextSize = 'default' | 'large' | 'larger';
export const TEXT_SIZE_KEY = 'multiscale.textsize';
/** How many times the usual size words are: --text in tokens.css (textSize.test.ts checks they agree). */
export const TEXT_SCALE: Record<TextSize, number> = { default: 1, large: 19 / 15, larger: 23 / 15 };
const choice = deviceChoice<TextSize>({ key: TEXT_SIZE_KEY, mark: 'textsize', usual: 'default', others: ['large', 'larger'] });

export const setTextSize = choice.set;
export const useTextSize = choice.use;

/** How many times the usual size a computer's words are, for what's measured in px in code, such as a calendar's hours. */
export const useTextScale = (): number => TEXT_SCALE[useTextSize()];
