// Desktop's list of the day's tasks with no time: "For today", a column beside the Now card and the timeline, held in
// view as the page scrolls. Every open row shows, then Add task; ticked ones fold away under "N done". Last, the
// week's tasks with no day fold away under No day yet (useNoDay). It's there with nothing on it too.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayBlock, DayListRow } from '../../../core/dayList';
import { listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useDayRows } from '../../components/day/useDayRows';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { nothingTagged } from '../../components/ds/TagFilter';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { AddLine } from './AddLine';
import { useRowActions } from './useRowActions';

/** tags: the tag filter, for each row's pills, less the tags it chose, and for saying so when it leaves nothing. */
export function DayListColumn(props: { rows: DayListRow[]; blocks: readonly DayBlock[]; today: LocalDate; tags?: CalendarTags }) {
  const { rows, blocks, today } = props;
  const titleId = useId();
  const doneId = useId();
  const column = useRef<HTMLElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const [showDone, setShowDone] = useState(false);
  const actions = useRowActions(today, blocks);
  const { listed, done, draw } = useDayRows(rows, today, column, head, actions, props.tags);
  const count = listCount(rows);
  // Its height, for a column taller than the window to scroll to its end before it's held (today.css).
  useLayoutEffect(() => {
    const el = column.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sizes = new ResizeObserver(() => el.style.setProperty('--dlcol', `${el.offsetHeight}px`));
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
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
      {listed.length > 0 && (
        <ul role="list" className="dllist">
          {listed.map(draw)}
        </ul>
      )}
      {!rows.length && props.tags?.filter && <p className="small quiet dlnone">{nothingTagged('For today', props.tags.filter)}</p>}
      <AddLine day={today} today={today}>
        {done.length > 0 && (
          <Button variant="quiet" size="compact" className="dldone" type="button" aria-expanded={showDone} aria-controls={doneId} onClick={() => setShowDone(!showDone)}>
            {done.length} done
          </Button>
        )}
      </AddLine>
      <Fold open={showDone && done.length > 0} id={doneId}>
        <ul role="list" className="dllist">
          {done.map(draw)}
        </ul>
      </Fold>
      {actions.shown}
    </section>
  );
}
