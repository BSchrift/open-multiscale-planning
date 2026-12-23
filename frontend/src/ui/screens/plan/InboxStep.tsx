// The Inbox step: every item waiting, with Process to give each a home, or Skip the Inbox this time to leave them for
// weekly planning. Process opens over the flow; once it closes, a line says what was sorted and takes focus. The tag
// filter's slot after the title shows only the items with the chosen tags, and Process then walks only those.

import type { ReactNode, Ref } from 'react';
import type { InboxRow } from '../../../core/queries';
import { InboxClear } from '../../components/inbox/InboxClear';
import type { TagColour, TagFilter } from '../../../core/tags';
import { InboxList, processWords } from '../../components/inbox/InboxList';
import { StepHead } from './StepHead';
import type { Head } from './StepHead';
import { Button, nothingTagged } from '../../components/ds';

export const itemCount = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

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
  /** The phone's main button already says Process, so the step doesn't say it twice. */
  mainProcesses: boolean;
  onProcess(item?: string): void;
  onSkip(): void;
  onNext(): void;
}) {
  const { rows, total, phone, summary, tags } = props;
  const n = rows.length;
  const start = processWords(n, tags.filter);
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
          <p className={phone ? 'small quiet' : 'quiet'}>{`${itemCount(n)}. If one needs a new project, practice or goal, make it from its card.`}</p>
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
      {n > 0 && !props.mainProcesses && (
        <div>
          <Button variant="primary" className="pxstart" type="button" label={start.name} onClick={() => props.onProcess()}>
            {start.text}
          </Button>
        </div>
      )}
      <InboxList rows={rows} phone={phone} onOpen={props.onProcess} colourOf={tags.colourOf} filter={tags.filter} />
      {total > 0 && !summary && (
        <div>
          <Button variant={phone ? 'secondary' : 'link'} className={phone ? undefined : 'small'} type="button" onClick={props.onSkip}>
            Skip the Inbox this time
          </Button>
        </div>
      )}
      {!phone && (
        <div>
          <Button variant={summary || !total ? 'primary' : 'secondary'} type="button" onClick={props.onNext}>
            Continue to Finish
          </Button>
        </div>
      )}
    </div>
  );
}
