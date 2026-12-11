// A row of a day's list, plain as To schedule's cards are: the kind's edge, the check circle, the name and a short meta
// line. No tint, since a tint is for what holds time. The phone's list, the desktop column and Week's chips draw it.

import type { DayListRow } from '../../../core/dayList';
import { rowWords } from '../../../core/dayWords';
import type { TaskKind } from '../../../core/types';
import { useOpenTask } from '../task/TaskName';
import { Icon } from '../ds/Icon';
import { CheckCircle } from '../TaskRow';
import './day.css';

const KIND: Partial<Record<TaskKind, { cls: string; name: string }>> = {
  project: { cls: 'k-project', name: 'Project' },
  one_off: { cls: 'k-oneoff', name: 'One off' },
  inbox: { cls: 'k-inbox', name: 'Inbox' },
};

export function DayRow(props: { row: DayListRow; today: string; leaving?: boolean; onToggle(row: DayListRow, box: HTMLInputElement): void; onLeft?(): void }) {
  const { row } = props;
  const { task } = row;
  const open = useOpenTask();
  const kind = KIND[task.kind] ?? KIND.one_off!;
  const words = rowWords(row, props.today);
  // Ticked, it shows as done for a moment, then fades into "N done".
  const done = row.done || !!props.leaving;
  const cls = ['dlrow', kind.cls, done ? 's-done' : 's-planned', props.leaving ? 'leaving' : ''].filter(Boolean).join(' ');
  return (
    <li className={cls} onAnimationEnd={props.leaving ? props.onLeft : undefined}>
      <CheckCircle checked={done} label={`${task.title} done`} onChange={(_, box) => props.onToggle(row, box)} />
      <span className="dlrt">
        <button className="dlname" type="button" aria-label={[task.title, kind.name, words.said].filter(Boolean).join(', ')} onClick={() => open(task.id)}>
          {task.kind === 'inbox' && <Icon name="inbox" size={16} className="dlinbox" />}
          <span className="blktitle">{task.title}</span>
        </button>
        {words.overdue ? (
          <span className="dlmeta" aria-hidden="true">
            <span className="pill p-r">
              <Icon name="warning" size={16} />
              Overdue
            </span>
          </span>
        ) : (
          words.meta && (
            <span className="dlmeta" aria-hidden="true">
              {words.clock && <Icon name="clock" size={16} />}
              {words.meta}
            </span>
          )
        )}
      </span>
    </li>
  );
}
