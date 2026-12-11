// A day's whole list, from "3 more" on Week's band: "For Fri", each row ticking as it does on Today.

import { useRef } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { dayListTitle } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { Button } from '../ds/Button';
import { Sheet } from '../Sheet';
import { useDayRows } from './useDayRows';

export function DaySheet(props: { day: LocalDate; rows: readonly DayListRow[]; today: LocalDate; onClose(): void }) {
  const list = useRef<HTMLUListElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const { listed, draw } = useDayRows(props.rows, props.today, list, head);
  const title = dayListTitle(props.day, props.today);
  return (
    <Sheet label={title} onClose={props.onClose}>
      <h2 ref={head} tabIndex={-1}>
        {title}
      </h2>
      <ul ref={list} className="dllist">
        {listed.map(draw)}
      </ul>
      <Button type="button" onClick={props.onClose}>
        Close
      </Button>
    </Sheet>
  );
}
