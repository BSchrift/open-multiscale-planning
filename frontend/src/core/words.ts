// Counted words for screen text.

/** '1 task', '3 tasks'. `many` is for plurals that aren't `one` plus an s. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Blocks that ended with no answer yet, in the glossary's words: '1 block to answer', '2 blocks to answer'. */
export const toAnswer = (n: number) => `${plural(n, 'block')} to answer`;
