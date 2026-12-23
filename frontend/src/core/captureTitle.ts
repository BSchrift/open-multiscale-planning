// The one rule for a title that capture makes, from the capture field, setup, the Mac's tray capture or the iPhone
// share sheet. The Mac's main process is built with it too, so a change here means reinstalling the Mac app.

/** The longest title, so a paste or a share can't make a record too large to sync. */
export const MAX_TITLE = 2000;

/** The text as one line with single spaces, cut on a whole word if it's too long, or null if there's nothing in it. */
export function captureTitle(text: string): string | null {
  const title = text.replace(/\s+/g, ' ').trim();
  return title ? clampText(title, MAX_TITLE) : null;
}

/** The text cut to max UTF-16 units, at the last space or line break that fits, else at max, never between a pair. */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  // From the character just past the limit, so a space there still ends the last word that fits.
  const space = Math.max(text.lastIndexOf(' ', max), text.lastIndexOf('\n', max));
  if (space > 0) return text.slice(0, space);
  const high = text.charCodeAt(max - 1);
  return text.slice(0, high >= 0xd800 && high <= 0xdbff ? max - 1 : max);
}
