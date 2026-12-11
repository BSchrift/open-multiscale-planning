// The Inbox: everything captured, in added order, waiting for a home. Its main action is Process, which opens the
// cards over the page; a single row opens them on that item. The tag filter's slot after the title shows only the items
// with the chosen tags, and Process then walks only those.

import { useId, useRef } from 'react';
import { inboxTasks, tagList } from '../../../core/queries';
import { getSettings } from '../../../core/records';
import { colourOf, hereCounts, matchesFilter } from '../../../core/tags';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import { InboxClear } from '../../components/inbox/InboxClear';
import { InboxList } from '../../components/inbox/InboxList';
import { useHeadingAfterProcess } from '../../components/inbox/useHeadingAfterProcess';
import { Button, nothingTagged, TagFilter, useTagFilter } from '../../components/ds';
import './inbox.css';

export default function Screen(props: ScreenProps) {
  const nav = useNav();
  const data = useQuery(async (sql) => {
    const [rows, tags, settings] = await Promise.all([inboxTasks(sql), tagList(sql), getSettings(sql)]);
    return { rows, known: tags.map((t) => t.tag), settings };
  }, []).data;
  const { filter, setFilter, notice } = useTagFilter(data?.known);
  const statusId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const shown = data?.rows.filter((r) => matchesFilter(r.tags, filter));
  useHeadingAfterProcess(heading, shown?.length === 0, start);
  if (!data || !shown) return null;
  const { rows, known, settings } = data;
  const phone = props.layout === 'phone';
  const process = (item?: string) => nav.openOverlay('process', item ? { item } : {});
  const tagColour = (tag: string) => colourOf(tag, settings);
  // With a tag chosen the button counts what shows, and its name says which tags: the slot above it names them.
  const n = shown.length;
  const startText = filter ? `Process ${n === 1 ? 'this' : 'these'} ${n}` : `Process ${n} ${n === 1 ? 'item' : 'items'}`;
  const startName = filter ? `${startText}, tagged ${filter.tags.join(filter.match === 'all' ? ' and ' : ' or ')}` : undefined;
  const slotted = known.length > 0 || !!filter;
  const slot = (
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
  const title = (
    <h1 ref={heading} tabIndex={-1} aria-describedby={slotted ? statusId : undefined}>
      Inbox
    </h1>
  );
  const nothing = filter && rows.length > 0 && n === 0 && <p className="quiet">{nothingTagged('the Inbox', filter)}</p>;
  const list = <InboxList rows={shown} phone={phone} onOpen={process} colourOf={tagColour} filter={filter} />;

  if (phone) {
    return (
      <div className={rows.length ? 'stack inboxdocked' : 'stack inboxempty'}>
        {title}
        {slot}
        {rows.length === 0 && <InboxClear />}
        {nothing}
        {list}
        {n > 0 && (
          <button ref={start} className="tray go" type="button" aria-label={startName} onClick={() => process()}>
            {startText}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={rows.length ? 'wrap stack8' : 'wrap stack8 inboxempty'}>
      <div className="inboxtitle">
        {title}
        {slot}
      </div>
      <p className="quiet inboxintro">Things you've captured. Give each one a home, now or when you plan.</p>
      {rows.length === 0 ? (
        <InboxClear />
      ) : (
        nothing || (
          <Button ref={start} variant="primary" className="pxstart" type="button" label={startName} onClick={() => process()}>
            {startText}
          </Button>
        )
      )}
      {list}
    </div>
  );
}
