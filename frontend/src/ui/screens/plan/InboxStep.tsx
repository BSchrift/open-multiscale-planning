// The Inbox step: every item waiting. The frame's Process gives each a home, and its Continue leaves them for weekly
// planning. Process opens over the flow; once it closes, a line says what was sorted and takes focus. The tag filter's
// slot after the title shows only the items with the chosen tags, and Process then walks only those.

import type { ReactNode, Ref } from 'react';
import type { InboxRow } from '../../../core/queries';
import { InboxClear } from '../../components/inbox/InboxClear';
import type { TagColour, TagFilter } from '../../../core/tags';
import { InboxList } from '../../components/inbox/InboxList';
import { StepHead } from './StepHead';
import type { Head } from './StepHead';
import { nothingTagged } from '../../components/ds';

const itemCount = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

export function InboxStep(props: {
  /** The items the tag filter shows, and how many wait in all. */
  rows: readonly InboxRow[];
  total: number;
  /** The tag filter: its slot, the id of its status while the slot shows, and the colours rows draw tags in. */
  tags: { filter: TagFilter | null; slot: ReactNode; statusId: string | undefined; colourOf(tag: string): TagColour };
  phone: boolean;
  head: Head;
  /** What Process sorted, once it has run since this step opened. */
  summary: string | null;
  summaryRef: Ref<HTMLParagraphElement>;
  onProcess(item?: string): void;
}) {
  const { rows, total, phone, summary, tags } = props;
  const n = rows.length;
  const head = (
    <StepHead head={props.head} describedBy={tags.statusId}>
      Give each item a home
    </StepHead>
  );
  return (
    <div className={phone ? 'stack' : 'wrap stack'}>
      <div className="stack8">
        {phone ? (
          <>
            {head}
            {tags.slot}
          </>
        ) : (
          <div className="tagtitle">
            {head}
            {tags.slot}
          </div>
        )}
        {n ? (
          <p className={phone ? 'small quiet' : 'quiet'}>{itemCount(n)}. If one needs a new project, practice or goal, make it from its card.</p>
        ) : tags.filter && total ? (
          <p className={phone ? 'small quiet' : 'quiet'}>{nothingTagged('the Inbox', tags.filter)}</p>
        ) : (
          <InboxClear inline />
        )}
        {summary && (
          <p ref={props.summaryRef} className={phone ? 'small' : undefined} tabIndex={-1}>
            {summary}
          </p>
        )}
      </div>
      <InboxList rows={rows} phone={phone} onOpen={props.onProcess} colourOf={tags.colourOf} filter={tags.filter} />
    </div>
  );
}
