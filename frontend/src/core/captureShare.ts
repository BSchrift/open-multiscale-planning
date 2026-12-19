// What text shared from another app becomes, from the iPhone share sheet. Apart from captureTitle.ts, which the Mac's
// main process is built with, so this can change without a new Mac app.

import { MAX_LINK } from './attachments';
import { captureTitle, clampText } from './captureTitle';
import { linkHref, MAX_NOTES } from './notes';

/** Text shared from another app, as an Inbox item. */
export interface Share {
  title: string;
  notes: string | null;
  /** Whether the description was cut to MAX_NOTES. */
  cut: boolean;
  /** A link shared on its own, for a link attachment. */
  link: string | null;
}

/**
 * The first line is the title, and the rest the description, line breaks and all, cut on a whole word to MAX_NOTES so
 * the record syncs. A first line too long for a title stays whole in the description too, so the cut title loses
 * nothing. A web address of up to MAX_LINK shared on its own is a link as well; a longer one stays in the description.
 * A page's title then its address, as a browser shares a page, is a task by the title with the address as its link.
 * Null if there's nothing in it.
 */
export function captureShare(text: string): Share | null {
  // The server stores a control, U+2028 and U+2029 as six-byte escapes, so a description of MAX_NOTES of them would be
  // too large to sync: controls are dropped, and a lone CR, U+2028 and U+2029 end a line like LF.
  const lines = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim().split(/\r\n|[\r\n\u2028\u2029]/);
  const line = lines[0]!.replace(/\s+/g, ' ').trim();
  const title = captureTitle(line);
  if (!title) return null;
  // A page shared from a browser: its title, then its address on a line of its own, which becomes the link.
  const address = lines.length === 2 ? lines[1]!.trim() : '';
  const page = isLink(address) ? address : null;
  const body = lines.slice(title === line ? 1 : 0, page ? 1 : undefined).join('\n').trim();
  const notes = clampText(body, MAX_NOTES).trimEnd();
  const alone = lines.length === 1 && isLink(line);
  return { title, notes: notes || null, cut: notes.length < body.length, link: alone ? line : page };
}

/** A web address of up to MAX_LINK, with nothing else. */
function isLink(text: string): boolean {
  return text.length <= MAX_LINK && /^https?:\/\/\S+$/i.test(text) && !!linkHref(text);
}
