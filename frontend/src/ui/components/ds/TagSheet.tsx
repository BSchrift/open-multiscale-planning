// The Tags sheet on phone, from the Tags field's Add tag and Capture's + Tag: a search over every tag, each a row with a
// checkmark where the item has it, a tap toggling it, and New tag for a name no item has.

import { useState } from 'react';
import type { ReactNode } from 'react';
import { normalTag } from '../../../core/tags';
import type { TagColour } from '../../../core/tags';
import { Sheet } from '../Sheet';
import { Button } from './Button';
import { TagChooser, tagRows } from './TagChooser';
import type { TagRow } from './TagChooser';

const items = (n: number) => (n === 1 ? '1 item' : `${n} items`);

/** Done, a swipe down or a tap outside closes it. onToggle says whether it added the tag, which clears the search. */
export function TagSheet(props: {
  tags: readonly string[];
  known: readonly { tag: string; n: number }[];
  colourOf(tag: string): TagColour;
  onToggle(tag: string): boolean;
  onClose(): void;
  /** Between the search and the list, such as why a tag wasn't added. */
  children?: ReactNode;
}) {
  const { tags, onClose } = props;
  const [q, setQ] = useState('');
  const fresh = normalTag(q.trim());
  const rows: TagRow[] = tagRows(props.known, tags, q).map((t) => ({ tag: t.tag, said: `#${t.tag}, ${items(t.n)}`, count: items(t.n), checked: t.checked }));
  if (fresh && !rows.some((r) => r.tag === fresh)) rows.push({ tag: fresh, said: `New tag #${fresh}`, count: '', checked: false, fresh: true });
  return (
    <Sheet label="Tags" tall className="tagsheet" onClose={onClose}>
      <div className="tagsheethead">
        <h2>Tags</h2>
        <Button variant="quiet" type="button" onClick={onClose}>
          Done
        </Button>
      </div>
      <TagChooser groups={[{ key: 'all', rows }]} q={q} onSearch={setQ} colourOf={props.colourOf} phone whole onToggle={(tag) => props.onToggle(tag) && setQ('')}>
        {props.children}
      </TagChooser>
    </Sheet>
  );
}
