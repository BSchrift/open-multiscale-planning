// A web address in a task's name or description, offered to become one of its links. Addresses are found as the
// description finds its links (notes.ts), a bare one in the name and any in the description, and offered one at a time.
// One taken or dismissed is never offered on that task again, on any device: the task keeps a short fingerprint of each
// in link_offers_answered, never the address itself.

import { linkName, MAX_LINK } from './attachments';
import { notesLinks } from './notes';

/** The most answered addresses a task keeps, the oldest dropped first: under a kilobyte. */
export const MAX_ANSWERED = 50;

/** An address found in a task's name or description. */
export interface FoundLink {
  /** Where the link goes. */
  url: string;
  /** The link's name: a Markdown link's words, or else its site. */
  name: string;
  /** The site, as the offer names it and as the name takes it in place of the address. */
  site: string;
  /** The address as written in the name, or null when it's only in the description. */
  inTitle: string | null;
  /** The form addresses compare in. */
  key: string;
}

/** The form two addresses compare in: the same with the site's letters lowercased and a trailing slash left off. */
export function addressKey(url: string): string {
  let href = url;
  try {
    href = new URL(url).href;
  } catch {
    // Compared as written.
  }
  return href.replace(/\/$/, '');
}

/** The web addresses in a task's name, then its description, each once, in reading order. */
export function findLinks(title: string, notes: string | null | undefined): FoundLink[] {
  const found: FoundLink[] = [];
  const seen = new Set<string>();
  const add = (url: string, words: string | null, inTitle: string | null) => {
    if (!/^https?:\/\//i.test(url) || url.length > MAX_LINK) return;
    const key = addressKey(url);
    if (seen.has(key)) return;
    seen.add(key);
    const site = linkName(url);
    found.push({ url, name: words ?? site, site, inTitle, key });
  };
  // A name is plain text, so only a bare address in it counts.
  for (const link of notesLinks(title)) if (link.bare) add(link.href, null, link.words);
  for (const link of notesLinks(notes ?? '')) add(link.href, link.bare ? null : link.words, null);
  return found;
}

/** The start of the SHA-256 of an address's compared form, in 12 hex characters. */
export async function fingerprint(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return Array.from(digest.subarray(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The first address in the name or description that isn't one of the task's links and hasn't been answered. */
export async function nextOffer(
  title: string,
  notes: string | null | undefined,
  links: readonly { url?: string | null }[],
  answered: readonly string[] | null | undefined,
): Promise<FoundLink | null> {
  // One this app can't read, as another device's encrypted copy might be, means nothing is offered, so nothing is
  // written over it.
  if (answered != null && !Array.isArray(answered)) return null;
  const linked = new Set(links.map((l) => addressKey(l.url ?? '')));
  const done = new Set(answered ?? []);
  for (const found of findLinks(title, notes)) {
    if (!linked.has(found.key) && !done.has(await fingerprint(found.key))) return found;
  }
  return null;
}

/** The task's answered addresses with this one added, as its link_offers_answered. */
export async function answerOffer(answered: readonly string[] | null | undefined, found: FoundLink): Promise<string[]> {
  const fp = await fingerprint(found.key);
  return [...(answered ?? []).filter((a) => a !== fp), fp].slice(-MAX_ANSWERED);
}

/** The name with the site in place of the address, once taken. A name without it, such as one changed since, stays. */
export function tidyTitle(title: string, found: FoundLink): string {
  // A function, so a $ in the site is taken as written, never as a replacement pattern.
  return found.inTitle ? title.replace(found.inTitle, () => found.site) : title;
}
