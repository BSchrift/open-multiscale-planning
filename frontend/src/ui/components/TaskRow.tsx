// A task with its check circle. Ticking fills the circle and strikes through the title, and the rest of the row opens the task (ListRow).

import type { MouseEvent, ReactNode } from 'react';
import { ListRow } from './ds/Layout';
import { NoteMark } from './notes/NoteMark';
import './task/task.css';

/** The circle alone. Its 44pt target surrounds the visible circle. */
export function CheckCircle(props: { checked: boolean; label: string; onChange(checked: boolean, box: HTMLInputElement): void }) {
  return (
    <label className="checktarget">
      <input
        type="checkbox"
        className="checkcircle"
        aria-label={props.label}
        checked={props.checked}
        onChange={(event) => props.onChange(event.target.checked, event.target)}
      />
    </label>
  );
}

/** Words shown, and said in full where they're short for something, such as '10m' said '10 minutes'. */
export function Said(props: { shown: ReactNode; said: string }) {
  return (
    <>
      <span aria-hidden="true">{props.shown}</span>
      <span className="sr">{props.said}</span>
    </>
  );
}

export function TaskRow(props: {
  title: string;
  checked: boolean;
  onToggle(checked: boolean, box: HTMLInputElement): void;
  /** The meta line under the title, such as its next date. A control in it, such as its day, is beside the title's button. */
  line?: ReactNode;
  /** Its tags as pills, at the end of that line. */
  pills?: ReactNode;
  /** Whether it has details, such as a description, which a mark beside the title shows. */
  details?: boolean;
  /** Opens the task, from anywhere on the row but its controls. */
  onOpen(): void;
  /** Actions or details under the title. */
  children?: ReactNode;
  /** A right-click's menu, on desktop. */
  onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  /** One action at the row's end, such as Bring back; under the words in the large-text layout. */
  trailing?: ReactNode;
  /** Its tick at rest: quieter in a list of what's done. */
  quietTick?: boolean;
}) {
  return (
    <ListRow
      className={`tickrow${props.quietTick ? ' past' : ''}`}
      title={
        <>
          <span className={props.checked ? 'tickname done' : 'tickname'}>{props.title}</span>
          {props.details && (
            <span aria-hidden="true">
              <NoteMark />
            </span>
          )}
        </>
      }
      states={[...(props.details ? ['has details'] : []), ...(props.checked ? ['done'] : [])]}
      onOpen={props.onOpen}
      onContextMenu={props.onContextMenu}
      leading={<CheckCircle checked={props.checked} label={`${props.title} done`} onChange={props.onToggle} />}
      meta={
        (props.line || props.pills) && (
          <>
            {props.line}
            {props.pills}
          </>
        )
      }
      trailing={props.trailing}
    >
      {props.children}
    </ListRow>
  );
}
