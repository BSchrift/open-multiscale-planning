// The Inbox: everything captured, in added order, waiting for a home. Its main action is Process, which opens the
// cards over the page; a single row opens them on that item. The tag filter's slot shows only the items with the chosen
// tags, and Process then walks only those. On desktop the title, Tags and Select share one row, with Process under it; on
// phone Tags and Select share the row under the title, and Process is the bar over the tab bar, where the floating +
// steps aside for it, so the title's row ends with Capture. An empty Inbox shows only its title and Inbox clear.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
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
  const title = (
    <h1 ref={heading} tabIndex={-1} aria-describedby={slotted ? statusId : undefined}>
      Inbox
    </h1>
  );
  const nothing = filter && rows.length > 0 && n === 0 && <p className="quiet">{nothingTagged('the Inbox', filter)}</p>;

  if (rows.length === 0) {
    return (
      <div className={phone ? 'stack inboxempty' : 'wrap stack8 inboxempty'}>
        {title}
        <InboxClear />
      </div>
    );
  }

  if (phone) {
    // While Process's bar shows, the + steps aside for it, so the title's row ends with Capture.
    const capture = n > 0 && <Button icon="plus" label="Capture a task" type="button" onClick={() => nav.openOverlay('capture')} />;
    return (
      <div className="stack inboxdocked" style={tray ? ({ '--tray': `${tray}px` } as CSSProperties) : undefined}>
        <div className="inboxhead">
          {title}
          {capture}
        </div>
        <InboxList rows={shown} phone onOpen={process} colourOf={tagColour} filter={filter} lead={(selecting) => !selecting && slot} />
        {nothing}
        {n > 0 && (
          <Button ref={start} variant="primary" className="tray go" type="button" label={startName} onClick={() => process()}>
            {startText}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="wrap stack8 inboxpage">
      <InboxList
        rows={shown}
        phone={false}
        onOpen={process}
        colourOf={tagColour}
        filter={filter}
        lead={() => (
          <>
            {title}
            {slot}
          </>
        )}
        under={
          nothing || (
            <Button ref={start} variant="primary" className="pxstart" type="button" label={startName} onClick={() => process()}>
              {startText}
            </Button>
          )
        }
      />
    </div>
  );
}
