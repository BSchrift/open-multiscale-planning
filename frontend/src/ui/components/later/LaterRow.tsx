// A Later task's row in its list's Later group, and a returned task's Back, where a row's date would be. Lines read
// their estimate in words and Back with its whole weekday, since "30m" and "Mon" read badly aloud (core/later.ts).

import type { ReactNode, Ref } from 'react';
import { formatMinutes } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import { backWords, untilWords } from '../../../core/later';
import type { LocalDate, Minutes, Task } from '../../../core/types';
import { useToday } from '../../app/store';
import { Button } from '../ds/Button';
import { useOpenTask } from '../task/TaskName';
import { Said, TaskRow } from '../TaskRow';
import './later.css';

/** Words shown, then said, with the estimate after them when there is one. */
function Line(props: { text: ReactNode; spoken: string; estimate?: Minutes | null }) {
  const { estimate } = props;
  return estimate ? <Said shown={<>{props.text}, {formatMinutes(estimate)}</>} said={`${props.spoken}, ${minutesSaid(estimate)}`} /> : <Said shown={props.text} said={props.spoken} />;
}

/** "Back today, 1h" on a returned task's line. */
export function BackLine(props: { since: LocalDate; today: LocalDate; estimate?: Minutes | null }) {
  const words = backWords(props.since, props.today);
  return <Line text={<span className="laterback">{words.text}</span>} spoken={words.spoken} estimate={props.estimate} />;
}

/**
 * A row of a Later group: its circle, when it comes back, 'Until Mon Mar 1, 2h' said 'Until Monday, March 1, 2 hours',
 * and Bring back, a compact secondary in its trailing column.
 */
export function LaterRow(props: { task: Task; kind: 'project' | 'one_off'; onToggle(box: HTMLInputElement): void; onBringBack(): void; bringBackRef?: Ref<HTMLButtonElement> }) {
  const { task } = props;
  const openTask = useOpenTask();
  const until = untilWords(task.later_until, useToday());
  return (
    <TaskRow
      title={task.title}
      kind={props.kind}
      checked={false}
      line={<Line text={until.text} spoken={until.spoken} estimate={task.estimate_min} />}
      details={!!task.notes}
      onOpen={() => openTask(task.id)}
      onToggle={(_, box) => props.onToggle(box)}
      end={
        <div className="rowtrail">
          <Button ref={props.bringBackRef} size="compact" type="button" aria-label={`Bring back: ${task.title}`} onClick={props.onBringBack}>
            Bring back
          </Button>
        </div>
      }
    />
  );
}
