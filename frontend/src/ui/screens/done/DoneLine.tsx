// Today's line for what got done, '4 done · 4h 30m worked', which opens Done on today: the last line on the page, or its
// first once nothing's left on the day. Not there until something's done or some time's worked. `named` says it's today's,
// for the phone's Today while it shows another day.

import { doneWords } from '../../../core/done';
import { useNav } from '../../app/nav';
import { useQuery, useToday } from '../../app/store';
import { loadDoneDay } from './data';
import './done.css';
import { Icon } from '../../components/ds/Icon';

export function DoneLine(props: { named?: boolean }) {
  const nav = useNav();
  const day = useToday();
  const done = useQuery((sql, clock) => loadDoneDay(sql, clock, day), [day]).data;
  const words = done && doneWords(done.total);
  if (!words) return null;
  return (
    <button className="attn doneline" type="button" aria-label={`${words.said} today`} onClick={() => nav.go('done', { day })}>
      <span>
        <span className="strong">{words.shown}</span>
        {props.named && <span className="quiet"> today</span>}
      </span>
      <Icon name="chevron-right" className="chev" />
    </button>
  );
}
