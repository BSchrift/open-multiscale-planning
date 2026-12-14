// Counted words for screen text.

/** '1 task', '3 tasks'. `many` is for plurals that aren't `one` plus an s. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
