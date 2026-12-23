// The Inbox: everything captured, in added order, waiting for a home. Its main action is Process, which opens the
// cards over the page; a single row opens them on that item. The tag filter's slot shows only the items with the chosen
// tags, and Process then walks only those. Its head is the shared PageHead: on desktop the title, Tags and Select share
// one row, with Process under it; on phone Tags and Select share the row under the title, Capture sits in the head, and
// Process is pinned to the list's foot. An empty Inbox shows only its title and Inbox clear.

import { useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { inboxTasks } from '../../../core/queries';
import { getSettings } from '../../../core/records';
import { colourOf, hereCounts, matchesFilter } from '../../../core/tags';
import { useDrawnMark } from '../../app/drawn';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import { InboxClear } from '../../components/inbox/InboxClear';
import { InboxList, processWords } from '../../components/inbox/InboxList';
import { useHeadingAfterProcess } from '../../components/inbox/useHeadingAfterProcess';
import { Button, nothingTagged, TagFilter, useFilterTags, useTagFilter } from '../../components/ds';
import { PinnedBar } from '../../components/ds/Bars';
import { PageHead } from '../../components/ds/PageHead';
import './inbox.css';

export default function Screen(props: ScreenProps) {
  const nav = useNav();
  const data = useQuery(async (sql) => {
    const [rows, settings] = await Promise.all([inboxTasks(sql), getSettings(sql)]);
    return { rows, settings };
  }, []).data;
  const tags = useFilterTags(!!data)?.known;
  const { filter, setFilter, notice } = useTagFilter(tags);
  const statusId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const shown = data?.rows.filter((r) => matchesFilter(r.tags, filter));
  useHeadingAfterProcess(heading, shown?.length === 0, start);
  useDrawnMark('inbox', !!shown);
  if (!data || !shown) return null;
  const { rows, settings } = data;
  const known = tags ?? [];
  const phone = props.layout === 'phone';
  const process = (item?: string) => nav.openOverlay('process', item ? { item } : {});
  const tagColour = (tag: string) => colourOf(tag, settings);
  const n = shown.length;
  const { text: startText, name: startName } = processWords(n, filter);
  // Nothing to filter in an empty Inbox, so no slot.
  const slotted = rows.length > 0 && (known.length > 0 || !!filter);
  const slot = slotted && (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known}
      here={hereCounts(rows.map((r) => r.tags))}
      shown={n}
      total={rows.length}
      colourOf={tagColour}
      phone={phone}
      statusId={statusId}
      notice={notice}
    />
  );
  const nothing = filter && rows.length > 0 && n === 0 && <p className="quiet">{nothingTagged('the Inbox', filter)}</p>;
  // One head on both layouts: the title, Tags and Select, and on phone Capture, since the + doesn't float over a page
  // with a head of its own.
  const head = (controls?: ReactNode) => (
    <PageHead
      title="Inbox"
      titleRef={heading}
      titleDescribedBy={slotted ? statusId : undefined}
      onCapture={phone ? () => nav.openOverlay('capture') : undefined}
      slot={(slot || controls) && (
        <>
          {slot}
          {controls}
        </>
      )}
    />
  );

  if (rows.length === 0) {
    return (
      <div className={phone ? 'stack inboxempty' : 'wrap stack8 inboxempty'}>
        {head()}
        <InboxClear />
      </div>
    );
  }

  const go = (
    <Button ref={start} variant="primary" className="pxstart" type="button" label={startName} onClick={() => process()}>
      {startText}
    </Button>
  );
  return (
    <div className={phone ? 'stack inboxpage' : 'wrap stack8 inboxpage'}>
      <InboxList rows={shown} phone={phone} onOpen={process} colourOf={tagColour} filter={filter} head={head} under={!phone && (nothing || go)} />
      {phone && nothing}
      {/* On phone Process is pinned to the list's foot, which it pads as it measures itself. */}
      {phone && n > 0 && (
        <PinnedBar edge="bottom" className="inboxgo">
          {go}
        </PinnedBar>
      )}
    </div>
  );
}
