// A time range on a timeline (docs/design.md, Time range): a rail along the lane's trailing edge across its hours, in
// the kind's colour and edge style, and at its top, with no box, the circle, the name and the hours. Missed, the rail
// takes the line colour and the row says Overdue with the no-answer badge. Today's day and Week's columns draw it.

import type { CSSProperties } from 'react';
import type { DayListRow, DayRange } from '../../../core/dayList';
import { rowWords } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { AnswerBadge } from '../ds/AnswerBadge';
import { Icon } from '../ds/Icon';
import { useOpenTask } from '../task/TaskName';
import { CheckCircle } from '../TaskRow';
import './day.css';

const KIND = { project: ['k-project', 'Project'], one_off: ['k-oneoff', 'One off'], inbox: ['k-inbox', 'Inbox'] } as const;

/** The range as a row of a day's list, for its words and its tick. */
export const rangeRow = (r: DayRange, day: LocalDate): DayListRow => ({ task: r.task, reason: r.missed ? 'overdue' : 'range', day, between: r.between, done: r.done });

export function RangeRail(props: {
  range: DayRange;
  day: LocalDate;
  today: LocalDate;
  /** The rail's top and height, in the timeline's pixels. */
  top: number;
  height: number;
  /** Narrowed to the rail's side, where a block shares the row's time. */
  beside?: boolean;
  /** On Week's narrow columns: the circle and as much of the name as fits, the full name on hover and focus. */
  narrow?: boolean;
  onToggle(row: DayListRow, box: HTMLInputElement): void;
}) {
  const { range, top, height } = props;
  const { task } = range;
  const open = useOpenTask();
  const [cls, name] = KIND[task.kind as keyof typeof KIND] ?? KIND.one_off;
  const row = rangeRow(range, props.day);
  const words = rowWords(row, props.today);
  const style: CSSProperties = { top, height };
  return (
    <>
      <div className={`rngrail ${cls}${range.missed ? ' goneby' : ''}`} style={style} aria-hidden="true" />
      <div className={`rngrow ${cls}${range.done ? ' s-done' : ''}${props.beside ? ' beside' : ''}${props.narrow ? ' narrow' : ''}`} style={{ top }}>
        <CheckCircle checked={range.done} label={`${task.title} done`} onChange={(_, box) => props.onToggle(row, box)} />
        <span className="rngt">
          <button className="dlname" type="button" data-tip={task.title} aria-label={[task.title, name, words.said].join(', ')} onClick={() => open(task.id)}>
            {task.kind === 'inbox' && <Icon name="inbox" size={16} className="dlinbox" />}
            <span className="blktitle">{task.title}</span>
          </button>
          {!props.narrow && (
            <span className="dlmeta" aria-hidden="true">
              {range.missed ? (
                <>
                  <AnswerBadge answer="none" />
                  <span className="pill p-r">
                    <Icon name="warning" size={16} />
                    Overdue
                  </span>
                </>
              ) : (
                <>
                  <Icon name="clock" size={16} />
                  {rowWords({ ...row, reason: 'range' }, props.today).meta}
                </>
              )}
            </span>
          )}
        </span>
      </div>
    </>
  );
}
