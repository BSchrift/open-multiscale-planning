// "Use 8:30am in future weeks too?" after a practice session with a set time moved to a new one on its day, or a session
// got a new length, on Week and in planning's Schedule step. A group labelled by its question and described by what moved. It's announced
// when it appears rather than taking focus, so arrow keys can go on moving the session; from inside it, Escape is No.

import { useEffect, useId, useState } from 'react';
import type { LocalDate, Minutes, Practice, TimeOfDay, Weekday } from '../../../core/types';
import { useApp } from '../../app/store';
import { keepQuestion } from './PracticeSchedule';
import type { KeepChoice } from './PracticeSchedule';
import { Button } from '../ds/Button';
import { Sheet } from '../Sheet';

export function KeepAsk(props: {
  practice: Practice;
  slot: { date: LocalDate; start: TimeOfDay; end: TimeOfDay };
  /** The weekday the session is on. */
  day: Weekday;
  wasMin: Minutes;
  onKeep(choice: KeepChoice): void;
  onNo(): void;
  /** Over the page, as on phone where the question has no room beside the day, with the question for its heading. */
  sheet?: boolean;
}) {
  const { layout } = useApp();
  const id = useId();
  const q = keepQuestion(props.practice, props.slot, props.day, props.wasMin);
  // Set after it appears, so a screen reader hears it.
  const [said, setSaid] = useState('');
  useEffect(() => setSaid(q ? `${q.what} ${q.question}` : ''), [q?.what, q?.question]);
  if (!q) return null;
  const btn = { size: 'compact' as const, className: layout === 'phone' ? 'grow' : undefined };
  const asked = (
    <div
      className="panel stack8 wkask"
      role="group"
      aria-labelledby={`${id}-q`}
      aria-describedby={`${id}-what`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        props.onNo();
      }}
    >
      <div id={`${id}-what`}>{q.what}</div>
      <div className={props.sheet ? 'sr' : 'strong small'} id={`${id}-q`}>
        {q.question}
      </div>
      <div className={layout === 'phone' ? 'stack8' : 'row'}>
        <Button {...btn} variant="primary" type="button" data-esc onClick={props.onNo}>
          No, just this week
        </Button>
        {q.choices.map((c) => (
          <Button key={c.label} {...btn} type="button" onClick={() => props.onKeep(c)}>
            {c.label}
          </Button>
        ))}
      </div>
      {q.replaces && <div className="small quiet">{q.replaces}</div>}
      <div className="sr" role="status">
        {said}
      </div>
    </div>
  );
  return props.sheet ? (
    <Sheet label={q.question} onClose={props.onNo}>
      {asked}
    </Sheet>
  ) : (
    asked
  );
}
