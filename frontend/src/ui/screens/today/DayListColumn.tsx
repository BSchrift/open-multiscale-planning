// Desktop's list of the day's tasks with no time: "For today", a column beside the Now card and the timeline, held in
// view as the page scrolls. Every open row shows, then Add task; ticked ones fold away under "N done". What's left from
// before this week is one row at the top that opens planning, counted in the heading. Last, the week's tasks with no day
// fold away under No day yet (useNoDay). It's there with nothing on it too.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { DayBlock, DayListRow } from '../../../core/dayList';
import { listCount } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useDayRows } from '../../components/day/useDayRows';
import { useNoDay } from '../../components/day/useNoDay';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { noDayRows } from '../week/data';
import { AddLine } from './AddLine';
import { NewTimeRow } from './NewTimeRow';
import { useRowActions } from './useRowActions';

export function DayListColumn(props: { rows: DayListRow[]; before: DayListRow[]; blocks: readonly DayBlock[]; today: LocalDate }) {
  const { rows, before, blocks, today } = props;
  const titleId = useId();
  const doneId = useId();
  const column = useRef<HTMLElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const [showDone, setShowDone] = useState(false);
  const actions = useRowActions(today, blocks);
  const { listed, done, draw } = useDayRows(rows, today, column, head, actions);
  const noDay = useNoDay({ rows: noDayRows(actions.noDay, blocks, today), day: today, today, head, actions });
  const count = listCount([...rows, ...before]);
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
      <NewTimeRow rows={before} today={today} />
      {listed.length > 0 && (
        <ul role="list" className="dllist">
          {listed.map(draw)}
        </ul>
      )}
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
      {noDay.turn}
      {noDay.list}
      {actions.shown}
    </section>
  );
}
