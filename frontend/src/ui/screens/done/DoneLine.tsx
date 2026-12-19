// The last line on Today, which opens Done on today: 'Done today 4 done · 4h 30m worked', the day's finishes and time
// worked. Done counts what Done's Done card lists; blocks answered Done or Partly add to the time worked.

import type { Ref } from 'react';
import { doneWorked } from '../../../core/dayWords';
import { useNav } from '../../app/nav';
import { useQuery, useToday } from '../../app/store';
import { loadDoneDay } from './data';
import './done.css';
import { Icon } from '../../components/ds/Icon';

export function DoneLine(props: { ref?: Ref<HTMLButtonElement> }) {
  const nav = useNav();
  const day = useToday();
  const done = useQuery((sql, clock) => loadDoneDay(sql, clock, day), [day]).data;
  if (!done) return null;
  const words = doneWorked(done.total.finished, done.total.worked_min);
  const label = words ? `Done today: ${words.said}` : 'Done: nothing done yet today';
  return (
    <button ref={props.ref} className="attn doneline" type="button" aria-label={label} onClick={() => nav.go('done', { day })}>
      {words ? (
        <span>
          <span className="strong">Done today</span> <span className="quiet">{words.shown}</span>
        </span>
      ) : (
        <span className="quiet">Nothing done yet today</span>
      )}
      <Icon name="chevron-right" className="chev" />
    </button>
  );
}
