// A Later task's row in its list's Later group, and a returned task's Back, where a row's date would be. Lines read
// their estimate in words and Back with its whole weekday, since "30m" and "Mon" read badly aloud (core/later.ts).

import type { Ref } from 'react';
import { formatMinutes } from '../../../core/dates';
import { backWords, untilWords } from '../../../core/later';
import type { LocalDate, Minutes, Task } from '../../../core/types';
import { Button } from '../ds/Button';
import { spokenMinutes } from '../planning/usePlanning';
import { useOpenTask } from '../task/TaskName';
import { TaskRow } from '../TaskRow';
import './later.css';

/** Words shown, then said, with the estimate after them when there is one. */
function Line(props: { text: string; spoken: string; estimate?: Minutes | null; className?: string }) {
  const { estimate } = props;
  return (
    <>
      <span aria-hidden="true">
        <span className={props.className}>{props.text}</span>
        {estimate ? `, ${formatMinutes(estimate)}` : ''}
      </span>
      <span className="sr">{estimate ? `${props.spoken}, ${spokenMinutes(estimate)}` : props.spoken}</span>
    </>
  );
}

/** "Back today, 1h" in place of a returned task's "No date, 1h". */
export function BackLine(props: { since: LocalDate; today: LocalDate; estimate?: Minutes | null }) {
  const words = backWords(props.since, props.today);
  return <Line text={words.text} spoken={words.spoken} estimate={props.estimate} className="laterback" />;
}

/** A row of a Later group: its circle, when it comes back, and Bring back as its one trailing action. */
export function LaterRow(props: { task: Task; onToggle(box: HTMLInputElement): void; onBringBack(): void; bringBackRef?: Ref<HTMLButtonElement> }) {
  const { task } = props;
  const openTask = useOpenTask();
  const until = untilWords(task.later_until);
  return (
    <TaskRow
      title={task.title}
      checked={false}
      line={<Line text={until} spoken={until} estimate={task.estimate_min} />}
      details={!!task.notes}
      onOpen={() => openTask(task.id)}
      onToggle={(_, box) => props.onToggle(box)}
      trailing={
        // One press changes the record, so it's compact secondary; repeated down the list, it names its row after a colon.
        <Button ref={props.bringBackRef} size="compact" type="button" aria-label={`Bring back, ${task.title}`} onClick={props.onBringBack}>
          Bring back
        </Button>
      }
    />
  );
}
