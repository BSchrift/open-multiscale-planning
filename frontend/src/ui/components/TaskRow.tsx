// A task with its check circle. Ticking fills the circle and strikes through the title, and the title opens the task.

import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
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

export function TaskRow(props: {
  title: string;
  checked: boolean;
  onToggle(checked: boolean, box: HTMLInputElement): void;
  /** A quiet line under the title, such as its next date. */
  line?: ReactNode;
  /** Its tags as pills, at the end of that line. */
  pills?: ReactNode;
  /** Whether it has details, such as a description, which a mark beside the title shows. */
  details?: boolean;
  /** Opens the task, from its title. */
  onOpen?(): void;
  /** Actions or details under the title. */
  children?: ReactNode;
  /** A right-click's menu, on desktop. */
  onContextMenu?(event: MouseEvent<HTMLElement>): void;
  /** Shift-F10 and the menu key, for the same menu. */
  onKeyDown?(event: KeyboardEvent<HTMLElement>): void;
}) {
  return (
    <div className="maintrow" onContextMenu={props.onContextMenu} onKeyDown={props.onKeyDown}>
      <CheckCircle checked={props.checked} label={`${props.title} done`} onChange={props.onToggle} />
      <div className="grow">
        <div className={props.checked ? 'done' : undefined}>
          {props.onOpen ? (
            <button className="taskname rowname" type="button" aria-haspopup="dialog" aria-label={[props.title, props.details && 'has details', props.checked && 'done'].filter(Boolean).join(', ')} onClick={props.onOpen}>
              {props.title}
              {props.details && <NoteMark />}
            </button>
          ) : (
            <>
              {props.title}
              {props.details && <NoteMark />}
            </>
          )}
        </div>
        {props.pills ? (
          <div className="small quiet rowmeta">
            {props.line && <span>{props.line}</span>}
            {props.pills}
          </div>
        ) : (
          props.line && <div className="small quiet">{props.line}</div>
        )}
        {props.children}
      </div>
    </div>
  );
}
