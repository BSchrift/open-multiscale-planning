// What today came to, '4 done · 4h 30m worked', which opens Done on today: Today's last line, or on phone its first once
// nothing's left. Nothing before there's something to say.

import { doneWords } from '../../../core/done';
import { useNav } from '../../app/nav';
import { useQuery, useToday } from '../../app/store';
import { loadDoneDay } from './data';
import './done.css';
import { Icon } from '../../components/ds/Icon';

/** named: says it's today's, under another day's name. */
export function DoneLine(props: { named?: boolean }) {
  const nav = useNav();
  const day = useToday();
  const done = useQuery((sql, clock) => loadDoneDay(sql, clock, day), [day]).data;
  const words = done && doneWords(done.total);
  if (!words) return null;
  return (
    <button className="attn doneline" type="button" aria-label={`${words.said} today`} onClick={() => nav.go('done', { day })}>
      <span className="strong">{props.named ? `${words.shown} today` : words.shown}</span>
      <Icon name="chevron-right" className="chev" />
    </button>
  );
}
