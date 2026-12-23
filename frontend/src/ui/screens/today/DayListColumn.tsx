// Desktop's list of the day's tasks with no time: "For today", a column beside the Now card and the timeline, held in
// view as the page scrolls. Every open row shows; ticked ones fold away under "N done". What's left from before this
// week is one row at the top that opens planning, counted in the heading.

import { useId, useRef, useState } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useDayRows } from '../../components/day/useDayRows';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { NewTimeRow } from './NewTimeRow';
import { useRowActions } from './useRowActions';

/** tags: the tag filter, for each row's pills, less the tags it chose. */
export function DayListColumn(props: { rows: DayListRow[]; before: DayListRow[]; today: LocalDate; tags?: CalendarTags }) {
  const { rows, before, today } = props;
  const titleId = useId();
  const column = useRef<HTMLElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const [showDone, setShowDone] = useState(false);
  const actions = useRowActions(today);
  const { listed, done, draw } = useDayRows(rows, today, column, head, actions, props.tags);
  const count = listCount([...rows, ...before]);
  if (!rows.length && !before.length) return null;
  return (
    <section ref={column} className="card dlcol" aria-labelledby={titleId}>
      <div className="dlchead">
        <h2 ref={head} id={titleId} className="dlt" tabIndex={-1}>
          For today
        </h2>
        <span className="dlcount" aria-hidden="true">
          {count.shown}
        </span>
        <span className="sr">{count.said}</span>
      </div>
      <NewTimeRow rows={before} today={today} />
      {listed.length > 0 && <ul className="dllist">{listed.map(draw)}</ul>}
      {done.length > 0 && (
        <Button variant="quiet" size="compact" className="dldone" type="button" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
          {done.length} done
        </Button>
      )}
      <Fold open={showDone && done.length > 0}>
        <ul className="dllist">{done.map(draw)}</ul>
      </Fold>
      {actions.shown}
    </section>
  );
}
