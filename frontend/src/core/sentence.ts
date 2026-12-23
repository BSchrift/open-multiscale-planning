/**
 * One sentence of several, each past-tense verb first: 'Moved Call Sam to Home.' and 'Placed it at 2pm.' become 'Moved Call
 * Sam to Home and placed it at 2pm.' Empty ones are left out. A toast says everything a change did in one sentence.
 */
export function oneSentence(...said: readonly (string | false | null | undefined)[]): string {
  const parts = said.filter((s): s is string => !!s).map((s, i) => (i ? s.charAt(0).toLowerCase() + s.slice(1) : s).replace(/\.$/, ''));
  if (!parts.length) return '';
  const last = parts.pop()!;
  return `${parts.length ? `${parts.join(', ')} and ${last}` : last}.`;
}

/** What a one off's new day says: 'Moved Call Sam to Nov 5.', or with no day left, 'Removed the day from Call Sam.' */
export const dayMoved = (title: string, when: string) => (when ? `Moved ${title} to ${when}.` : `Removed the day from ${title}.`);
