// Planning opens with the Inbox while it has items. Process opens its cards over the flow, told which week is being
// planned, so Add to this week adds to that plan; a single row opens the cards on that item. Once Process files the last
// item, planning moves on. The tag filter's slot after the title shows only the items with the chosen tags, and Process
// then walks only those.

import { useEffect, useId, useRef } from 'react';
import { inboxTasks } from '../../../../core/queries';
import { getSettings } from '../../../../core/records';
import { colourOf, hereCounts, matchesFilter } from '../../../../core/tags';
import type { LocalDate } from '../../../../core/types';
import { useDrawn } from '../../../app/drawn';
import { useNav } from '../../../app/nav';
import type { Layout } from '../../../app/registry';
import { useQuery } from '../../../app/store';
import { InboxClear } from '../../../components/inbox/InboxClear';
import { InboxList, processWords } from '../../../components/inbox/InboxList';
import { useHeadingAfterProcess } from '../../../components/inbox/useHeadingAfterProcess';
import { Button, nothingTagged, TagFilter, useFilterTags, useTagFilter } from '../../../components/ds';

/** onEmptied: Process has closed with the Inbox empty. onDrawn: what's in it has been read, and drawn. */
export function InboxStep(props: { week: LocalDate; layout: Layout; onNext(): void; onEmptied(): void; onDrawn(): void }) {
  const { week, layout } = props;
  const nav = useNav();
  const data = useQuery(async (sql) => {
    const [rows, settings] = await Promise.all([inboxTasks(sql), getSettings(sql)]);
    return { rows, settings };
  }, []).data;
  const tags = useFilterTags(!!data)?.known;
  const { filter, setFilter, notice } = useTagFilter(tags);
  const statusId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = data?.rows.filter((r) => matchesFilter(r.tags, filter));
  // With tags chosen, Process can leave the items without them, so only an empty Inbox moves on.
  useHeadingAfterProcess(heading, shown?.length === 0, undefined, data?.rows.length === 0 ? props.onEmptied : undefined);
  const drawn = !!data && !!shown;
  useDrawn('plan.step', drawn);
  useEffect(() => {
    if (drawn) props.onDrawn();
  }, [drawn]);
  if (!data || !shown) return null;
  const { rows, settings } = data;
  const known = tags ?? [];
  const process = (item?: string) => nav.openOverlay('process', item ? { planning: week, item } : { planning: week });
  const phone = layout === 'phone';
  const tagColour = (tag: string) => colourOf(tag, settings);
  const start = processWords(shown.length, filter);
  const title = (
    <h2 ref={heading} tabIndex={-1} aria-describedby={known.length > 0 || filter ? statusId : undefined}>
      Inbox
    </h2>
  );
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known}
      here={hereCounts(rows.map((r) => r.tags))}
      shown={shown.length}
      total={rows.length}
      colourOf={tagColour}
      phone={phone}
      statusId={statusId}
      notice={notice}
    />
  );
  return (
    <div className={phone ? 'scroll' : 'wrap stack24'}>
      <div className="stack8">
        {phone ? (
          <>
            {title}
            {slot}
          </>
        ) : (
          <div className="tagtitle">
            {title}
            {slot}
          </div>
        )}
        {rows.length === 0 ? (
          <InboxClear />
        ) : filter && shown.length === 0 ? (
          <p className="quiet">{nothingTagged('the Inbox', filter)}</p>
        ) : (
          <div>
            <Button variant="primary" className="pxstart" type="button" data-tour="inbox-process" label={start.name} onClick={() => process()}>
              {start.text}
            </Button>
          </div>
        )}
        <InboxList rows={shown} phone={phone} onOpen={process} colourOf={tagColour} filter={filter} />
      </div>
      {!phone && (
        <div className="row">
          <Button variant="primary" type="button" onClick={props.onNext}>
            Continue to picking tasks
          </Button>
        </div>
      )}
    </div>
  );
}
