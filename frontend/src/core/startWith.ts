// Where to start a task next time, in the person's own words: a line of its own on the task, start_with, never part of its
// description. It's written where Partly asks how much is left, or in the task's popup, and shows until Start is pressed.

import { clampText } from './captureTitle';
import type { BlockRow } from './queries';

/** The longest it may be. The server takes maxStartWithChars (config/protocol.yaml), which is more. */
export const MAX_START_WITH = 200;

/** What's typed as one line, cut on a whole word if it's too long, or null for none. */
export const startWithOf = (text: string): string | null => clampText(text.replace(/\s+/g, ' ').trim(), MAX_START_WITH) || null;

/** The line on a block not yet started, with the words before it. */
export const startLine = (b: BlockRow): string | null => (b.start_with && !b.started_at && !b.ended_at && !b.result ? `Start with: ${b.start_with}` : null);
