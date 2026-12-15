// A calendar block's tags (docs/design.md, Calendar blocks): Caption pills on a line under the title, drawn only when
// the block has room for that line (block.css), two then "+2". With the tag filter on, a block without its tags goes
// under the veil, and one with them leaves the chosen tags out, as rows do. Screen readers hear every tag in the
// block's name, on blocks too short to draw them too, so the pills themselves are hidden from them.

import { hereCounts, matchesFilter, tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import { TagPills } from '../ds/TagPill';

/** What a calendar needs to draw its blocks' tags: the filter, when one is chosen, and each tag's colour. */
export interface CalendarTags {
  filter: TagFilter | null;
  colourOf(tag: string): TagColour;
}

export interface BlockTagLook {
  /** Outside the filter: drawn under the veil. Never the block under way. */
  veiled: boolean;
  /** The tags drawn on it: all of them, less the chosen ones where the filter leaves them out. */
  shown: readonly string[];
  /** Said after its kind in its name: ", tags: finance, calls", and ", matches filter" when the filter is on and it has the tags. */
  said: string;
}

/** How a block with these tags is drawn and named. now: the block under way, which is never veiled. */
export function blockTagLook(tags: readonly string[], cal: CalendarTags | undefined, now = false): BlockTagLook {
  const filter = cal?.filter?.tags.length ? cal.filter : null;
  const matches = !!filter && matchesFilter(tags, filter);
  return {
    veiled: !!filter && !matches && !now,
    shown: cal ? tagsShown(tags, filter) : [],
    said: `${tags.length ? `, tags: ${tags.join(', ')}` : ''}${matches ? ', matches filter' : ''}`,
  };
}

/**
 * The slot's figures on a calendar: "5 of 22 blocks" counts the blocks in view with the tags, of every block and event
 * there, and the picker's "3 here" counts the blocks in view and To schedule's cards.
 */
export function calendarCounts(blocks: readonly (readonly string[])[], events: number, cards: readonly (readonly string[])[], filter: TagFilter | null) {
  return { here: hereCounts([...blocks, ...cards]), shown: blocks.filter((tags) => matchesFilter(tags, filter)).length, total: blocks.length + events };
}

/** The pills on a block's second line. block.css shows the line only once the block is tall enough for it. */
export function BlockTags(props: { tags: readonly string[]; colourOf(tag: string): TagColour }) {
  if (!props.tags.length) return null;
  return (
    <span className="blktags" aria-hidden="true">
      <TagPills tags={props.tags} colourOf={props.colourOf} size="caption" />
    </span>
  );
}
