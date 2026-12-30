// A day's whole list, from "3 more" on Week's band: "For Fri", each row ticking as it does on Today, then No day yet
// (useNoDay), from which the day can be given more of the week's tasks.

import { useRef } from 'react';
import type { DayListRow, NoDayRow } from '../../../core/dayList';
import { dayListTitle } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { Sheet } from '../Sheet';
import { useDayRows } from './useDayRows';
import { useNoDay } from './useNoDay';

export function DaySheet(props: { day: LocalDate; rows: readonly DayListRow[]; noDay: readonly NoDayRow[]; today: LocalDate; onClose(): void }) {
  const list = useRef<HTMLUListElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const { listed, draw } = useDayRows(props.rows, props.today, list, head);
  const noDay = useNoDay({ listed: props.rows, rows: props.noDay, day: props.day, today: props.today, head });
  const title = dayListTitle(props.day, props.today);
  return (
    <Sheet label={title} headRef={head} onClose={props.onClose}>
      <ul ref={list} role="list" className="dllist">
        {listed.map(draw)}
      </ul>
      {noDay.turn}
      {noDay.list}
    </Sheet>
  );
}
