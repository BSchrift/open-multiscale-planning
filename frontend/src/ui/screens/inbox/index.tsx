// The Inbox: everything captured, in added order, waiting for a home. Its main action is Process, which opens the
// cards over the page; a single row opens them on that item. The tag filter's slot after the title shows only the items
// with the chosen tags, and Process then walks only those.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { inboxTasks } from '../../../core/queries';
import { getSettings } from '../../../core/records';
import { colourOf, hereCounts, matchesFilter } from '../../../core/tags';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import { InboxClear } from '../../components/inbox/InboxClear';
import { InboxList, processWords } from '../../components/inbox/InboxList';
import { useHeadingAfterProcess } from '../../components/inbox/useHeadingAfterProcess';
import { Button, nothingTagged, TagFilter, useFilterTags, useTagFilter } from '../../components/ds';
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
  useDrawn('nav.inbox', !!shown);
  useDrawnMark('inbox', !!shown);
  // The docked Process button grows with the text, so the list keeps room under its last row for all of it.
  const [tray, setTray] = useState<number>();
  const docked = props.layout === 'phone' && !!shown?.length;
  useLayoutEffect(() => {
    const button = start.current;
    if (!docked || !button || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setTray(button.offsetHeight));
    watch.observe(button);
    return () => watch.disconnect();
  }, [docked]);
  if (!data || !shown) return null;
  const { rows, settings } = data;
  const known = tags ?? [];
  const phone = props.layout === 'phone';
  const process = (item?: string) => nav.openOverlay('process', item ? { item } : {});
  const tagColour = (tag: string) => colourOf(tag, settings);
  const n = shown.length;
  const { text: startText, name: startName } = processWords(n, filter);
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
      <div className={rows.length ? 'stack inboxdocked' : 'stack inboxempty'} style={tray ? ({ '--tray': `${tray}px` } as CSSProperties) : undefined}>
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
      <p className="quiet inboxintro">Things you've captured.</p>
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
