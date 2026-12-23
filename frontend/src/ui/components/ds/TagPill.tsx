// TagPill: the one way a tag is drawn (docs/design.md). Its name with its #, in a fully rounded pill of the tag's
// colour, edged in its ink at 30% and written in that ink. One geometry at every size, in em, so it grows with the
// text. Its colour comes from a class, never an inline style. A pill isn't a button: a remove button sits inside its
// end when it can be removed, and what holds the pill gives it any selected or focused look.

import type { TagColour } from '../../../core/tags';
import { Icon } from './Icon';

export type TagSize = 'meta' | 'caption' | 'label';

export function TagPill(props: {
  tag: string;
  colour: TagColour;
  /** Meta in rows, Caption on blocks, Label in fields, buttons and lists. A removable pill is always Label. */
  size?: TagSize;
  /** Draws its remove button, named "Remove tag errands" and kept out of the Tab order: the keyboard removes with Backspace. */
  onRemove?(): void;
  /** Chosen with Backspace in the Tags field, ready to remove: the focus ring. */
  selected?: boolean;
  /** Whole and wrapping inside the pill at large text sizes, as in the Tags field, rather than cut with an ellipsis. */
  whole?: boolean;
  /** Its remove button in the Tab order, where nothing else removes it from the keyboard, as in the tag filter. */
  removable?: 'tab';
}) {
  const { tag, onRemove } = props;
  const size = onRemove ? 'label' : (props.size ?? 'label');
  const cls = `tagpill tag-${props.colour} ${size}${onRemove ? ' removable' : ''}${props.selected ? ' selected' : ''}${props.whole ? ' whole' : ''}`;
  return (
    <span className={cls}>
      {/* The remove button names a removable pill in full, so its name isn't read twice. */}
      <span className="tagname" aria-hidden={onRemove ? true : undefined}>
        #{tag}
      </span>
      {onRemove && (
        <button type="button" className="tagx" tabIndex={props.removable === 'tab' ? undefined : -1} aria-label={`Remove tag ${tag}`} onClick={onRemove}>
          <Icon name="close" size={16} />
        </button>
      )}
    </span>
  );
}

/**
 * A row's or a block's tags: the first two as pills, then "+3" for the rest. Screen readers hear one string naming every
 * tag, "tags: errands, calls", rather than the pills.
 */
export function TagPills(props: { tags: readonly string[]; colourOf(tag: string): TagColour; size: 'meta' | 'caption'; max?: number }) {
  const { tags, size, max = 2 } = props;
  if (!tags.length) return null;
  const more = tags.length - max;
  return (
    <span className="tagpills">
      <span className="tagpillsdrawn" aria-hidden="true">
        {tags.slice(0, max).map((tag) => (
          <TagPill key={tag} tag={tag} colour={props.colourOf(tag)} size={size} />
        ))}
        {more > 0 && <span className="tagmore">+{more}</span>}
      </span>
      <span className="sr">tags: {tags.join(', ')}</span>
    </span>
  );
}
