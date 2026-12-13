// Which page load the database's calls come from. A page being replaced, by a reload or an update, keeps running until
// the next one commits, so it can begin a transaction after its navigation started and never end it, and every write
// of the next page would then fail. Each load names itself on every call (preload.ts): the first call from a new one
// rolls back what an older one left open, and an older one's calls are refused from then on.

/** Checks the page a call names, rolling back as a new page starts. Throws for a page that was replaced. */
export function pageCalls(rollback: () => void): (page: unknown) => void {
  let current: string | undefined;
  const replaced = new Set<string>();
  return (page) => {
    if (typeof page !== 'string' || !page) throw new Error('A database call must name its page');
    if (replaced.has(page)) throw new Error('This page was replaced');
    if (page === current) return;
    if (current !== undefined) replaced.add(current);
    current = page;
    rollback();
  };
}
