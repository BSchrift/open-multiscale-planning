// Counted words for screen text.

/** '1 task', '3 tasks'. `many` is for plurals that aren't `one` plus an s. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Blocks that ended with no answer yet, in the glossary's words: '1 missed block', '2 missed blocks' (ts-07 A2). */
export const missedBlocks = (n: number) => `${n} missed ${n === 1 ? 'block' : 'blocks'}`;

/** '30 minutes', '1 hour 15 minutes': what a screen reader says for '1h 15m', and what a toast shows (foundation 13). */
export function spokenMinutes(minutes: number): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? unit(h, 'hour') : '', m || !h ? unit(m, 'minute') : ''].filter(Boolean).join(' ');
}
