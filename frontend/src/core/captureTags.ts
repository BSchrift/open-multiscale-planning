// The tags typed in a capture's line, from Capture and the Mac's capture window. Beside captureTitle.ts rather than in
// it, since the Mac's main process is built with that file, and a change there means reinstalling the Mac app; this one
// runs in the page. Never for shared text, whose #words stay as shared, nor for a description or a note, where # is
// Markdown.

import { MAX_TAGS, tagWords } from './tags';

/**
 * What a capture's line saves: the title, and the tags typed in it. A tag word (tagWords) becomes a tag only if someone
 * has that tag (known) or it was picked as New tag, so for someone with no tags every #word stays text, as before. Only
 * the run of tags at the end of the line leaves the title, with any punctuation right after them; a tag before other
 * words keeps its words in the title. The item's other tags, such as ones picked from the Tags sheet, take room too: a
 * tag past MAX_TAGS stays text, and over says so. The title is what's left, trimmed, and empty when the line is only
 * tags.
 */
export function captureTags(
  line: string,
  known: readonly string[],
  picked: readonly string[] = [],
  other: readonly string[] = [],
): { title: string; tags: string[]; over: boolean } {
  const tags: string[] = [];
  let over = false;
  const words = tagWords(line).filter(({ tag }) => {
    if (!known.includes(tag) && !picked.includes(tag)) return false;
    if (tags.includes(tag) || other.includes(tag)) {
      if (!tags.includes(tag)) tags.push(tag);
      return true;
    }
    if (other.length + tags.filter((t) => !other.includes(t)).length >= MAX_TAGS) {
      over = true;
      return false;
    }
    tags.push(tag);
    return true;
  });
  let end = line.length;
  for (let i = words.length - 1; i >= 0 && /^[\s\p{P}]*$/u.test(line.slice(words[i]!.end, end)); i--) end = words[i]!.start;
  return { title: line.slice(0, end).trim(), tags, over };
}
