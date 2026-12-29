// The one tick for done, and a task's row in a list: Goals, a goal's own tasks and One offs. The row is a day's list's
// (DayRow): its kind's edge, the check circle, its name, which opens it, and what's known about it in quiet text. Ticking
// fills the circle and strikes through the name. Under a finger or a pointer it can also be held to move, and a control
// can end it, such as the handle that reorders.

import type { MouseEvent, PointerEventHandler, ReactNode } from 'react';
import './day/day.css';
import './task/task.css';
import { NoteMark } from './notes/NoteMark';
import { Checkbox } from './ds/Checkbox';

/**
 * The circle alone, the only thing that marks work done or not done. Its 44pt target surrounds the visible circle. A tick
 * that chooses something is a Checkbox.
 */
export function CheckCircle(props: { checked: boolean; label: string; disabled?: boolean | undefined; onChange(checked: boolean, box: HTMLInputElement): void }) {
  return (
    <label className="checktarget">
      <input
        type="checkbox"
        className="checkcircle"
        aria-label={props.label}
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.checked, event.target)}
      />
    </label>
  );
}

const EDGE = { project: 'k-project', one_off: 'k-oneoff' } as const;
type Kind = keyof typeof EDGE;

/** Words as a row shows them, "Nov 12, 1h", and as they're read aloud, "Nov 12, 1 hour", since "1h" reads badly. */
export function Said(props: { shown: ReactNode; said: string }) {
  if (props.shown === props.said) return props.shown;
  return (
    <>
      <span aria-hidden="true">{props.shown}</span>
      <span className="sr">{props.said}</span>
    </>
  );
}

/** What's known about a task, after its name on the same line, or under it where the two don't fit. */
function Meta(props: { line: ReactNode; pills?: ReactNode }) {
  if (!props.line && !props.pills) return null;
  return (
    <span className="dlmeta">
      {props.line && <span>{props.line}</span>}
      {props.pills}
    </span>
  );
}

export function TaskRow(props: {
  title: string;
  kind: Kind;
  checked: boolean;
  onToggle(checked: boolean, box: HTMLInputElement): void;
  /** It can't be ticked, as a task that was dropped can't. */
  locked?: boolean | undefined;
  /** What's known about it, such as its next date and its estimate. */
  line?: ReactNode;
  /** Its tags as pills, after that. */
  pills?: ReactNode;
  /** Whether it has details, such as a description, which a mark beside the title shows. */
  details?: boolean;
  /** Opens the task, from its title. */
  onOpen?(): void;
  /** Actions or details under the title. */
  children?: ReactNode;
  /** A control at the row's end, such as the handle that reorders it. */
  end?: ReactNode;
  /** A press on its title, which holding turns into a drag. */
  onPress?: PointerEventHandler<HTMLElement> | undefined;
  /** A right-click's menu, on desktop. */
  onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  /** Its tick at rest: quieter in a list of what's done. */
  quietTick?: boolean;
  className?: string | undefined;
  'data-task'?: string | undefined;
  'data-drop'?: string | undefined;
}) {
  const { title, details } = props;
  const name = (
    <>
      <span className="blktitle">{title}</span>
      {details && <NoteMark />}
    </>
  );
  const cls = ['taskline dlrow', EDGE[props.kind], props.checked ? 's-done' : '', props.onPress ? 'dldrag' : '', props.quietTick ? 'past' : '', props.className].filter(Boolean).join(' ');
  return (
    <div className={cls} data-task={props['data-task']} data-drop={props['data-drop']} onContextMenu={props.onContextMenu}>
      <CheckCircle checked={props.checked} disabled={props.locked} label={`${title} done`} onChange={props.onToggle} />
      <div className="dlrt">
        {props.onOpen ? (
          <button className="dlname" type="button" aria-haspopup="dialog" aria-label={[title, details && 'has details', props.checked && 'done'].filter(Boolean).join(', ')} onPointerDown={props.onPress} onClick={props.onOpen}>
            {name}
          </button>
        ) : (
          <span className="dlname">{name}</span>
        )}
        <Meta line={props.line} pills={props.pills} />
        {props.children && <div className="dlunder">{props.children}</div>}
      </div>
      {props.end}
    </div>
  );
}

/** A task's row while selecting: its box picks it, and nothing else on the row acts. */
export function SelectRow(props: { title: string; kind: Kind; picked: boolean; onPick(): void; line?: ReactNode; pills?: ReactNode; details?: boolean }) {
  return (
    <label className={`taskline dlrow ${EDGE[props.kind]}${props.picked ? ' picked' : ''}`}>
      <span className="checktarget">
        <Checkbox aria-label={`Select ${props.title}`} checked={props.picked} onChange={props.onPick} />
      </span>
      <span className="dlrt">
        {/* The box says it. */}
        <span className="dlname" aria-hidden="true">
          {props.title}
          {props.details && <NoteMark />}
        </span>
        <Meta line={props.line} pills={props.pills} />
      </span>
    </label>
  );
}
