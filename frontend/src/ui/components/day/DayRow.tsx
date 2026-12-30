// A row of a day's list, plain as Unscheduled's cards are: the kind's edge, the check circle, the name and a short meta
// line. No tint, since a tint is for what holds time. The phone's list and the desktop column draw it, and Week's band
// draws it as a chip.

import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { DayListRow } from '../../../core/dayList';
import { rowWords, timesSaid } from '../../../core/dayWords';
import { pastDeadline } from '../../../core/schedule';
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

/** What a row does besides its tick (useRowActions): a press that drags it onto the day, and its menu on desktop. */
export interface RowActions {
  /** A control at the row's end, such as its day (GiveDay). */
  end?: ((row: DayListRow) => ReactNode) | undefined;
  press?(e: ReactPointerEvent<HTMLElement>, row: DayListRow): void;
  menu?(e: MouseEvent<HTMLElement>, row: DayListRow): void;
  menuKey?(e: KeyboardEvent<HTMLElement>, row: DayListRow): void;
}

/** A press on the row itself, rather than on the control at its end or in what that opens, which is drawn over the page. */
const own = (e: MouseEvent<HTMLElement>) => e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest('.dlend');

export function DayRow(props: {
  row: DayListRow;
  today: string;
  leaving?: boolean;
  /** Its tags as pills, after its meta. */
  pills?: ReactNode;
  onToggle(row: DayListRow, box: HTMLInputElement): void;
  onLeft?(): void;
  actions?: RowActions;
}) {
  const { row } = props;
  const { task } = row;
  const open = useOpenTask();
  const kind = KIND[task.kind] ?? KIND.one_off!;
  const words = rowWords(row, props.today);
  const end = props.actions?.end?.(row);
  // Ticked, it shows as done for a moment, then fades into "N done".
  const done = row.done || !!props.leaving;
  const cls = ['dlrow', kind.cls, done ? 's-done' : 's-planned', props.leaving ? 'leaving' : ''].filter(Boolean).join(' ');
  return (
    <li
      className={`${cls}${props.actions?.press ? ' dldrag' : ''}${row.unplanned && end ? ' dldue' : ''}`}
      data-row={task.id}
      onAnimationEnd={props.leaving ? props.onLeft : undefined}
      onPointerDown={props.actions?.press && ((e) => own(e) && props.actions!.press!(e, row))}
      onContextMenu={props.actions?.menu && ((e) => own(e) && props.actions!.menu!(e, row))}
    >
      <CheckCircle checked={done} label={`${task.title} done`} onChange={(_, box) => props.onToggle(row, box)} />
      <span className="dlrt">
        <button
          className="dlname"
          type="button"
          aria-label={[task.title, kind.name, words.said, row.why].filter(Boolean).join(', ')}
          onClick={() => open(task.id)}
          onKeyDown={props.actions?.menuKey && ((e) => props.actions!.menuKey!(e, row))}
        >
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
        {props.pills && <span className="dlmeta">{props.pills}</span>}
        {row.why && (
          <span className="dlwhy" aria-hidden="true">
            {/* It wraps between its parts, never inside a date. */}
            {row.why.replace(/ (?=\d)/g, '\u00a0')}
          </span>
        )}
      </span>
      {/* It stays while a ticked row fades, out of use, so nothing in the row moves. */}
      {end && (
        <div className="dlend" inert={done}>
          {end}
        </div>
      )}
    </li>
  );
}

/**
 * A practice's session waiting for a time, drawn as the tasks above it are, with its own edge. It has no circle, since
 * a session is answered from its block, so its name starts where theirs do.
 */
export function SessionRow(props: {
  id: string;
  title: string;
  /** How long it takes: '30m', or '30m each'. */
  meta: string;
  /** Its line: 'Thu, usually 7am', or with warn why its set time can't be used, 'Thu, 7am is taken'. */
  why: string;
  warn?: boolean;
  onOpen(): void;
  press?: ((e: ReactPointerEvent<HTMLElement>) => void) | undefined;
  end: ReactNode;
}) {
  const { press } = props;
  return (
    <li className={`dlrow k-practice s-planned${press ? ' dldrag' : ''}`} data-row={props.id} onPointerDown={press && ((e) => own(e) && press(e))}>
      <span className="dlnocheck" />
      <span className="dlrt">
        <button className="dlname" type="button" aria-label={[props.title, 'Practice', timesSaid(props.meta), props.why].filter(Boolean).join(', ')} onClick={props.onOpen}>
          <span className="blktitle">{props.title}</span>
        </button>
        <span className="dlmeta" aria-hidden="true">
          {props.meta}
        </span>
        {props.why && (
          <span className="dlwhy" aria-hidden="true">
            {props.warn && <Icon name="warning" size={16} className="dlwarn" />}
            {props.why}
          </span>
        )}
      </span>
      <div className="dlend">{props.end}</div>
    </li>
  );
}

/**
 * A day's row as a chip on Week's band, one line across the days it's for: the kind's edge, the circle and the name,
 * with Due on a deadline's day, and the warning icon on a day after it. Missed, it's drawn gone by, as a block whose time passed is.
 */
export function DayChip(props: {
  row: DayListRow;
  today: string;
  style: CSSProperties;
  onToggle(row: DayListRow, box: HTMLInputElement): void;
  /** Dragging it onto a day's hours gives it a time there. */
  onPointerDown?(event: ReactPointerEvent<HTMLElement>): void;
}) {
  const { row } = props;
  const { task } = row;
  const open = useOpenTask();
  const kind = KIND[task.kind] ?? KIND.one_off!;
  const words = rowWords(row, props.today);
  const missed = row.reason === 'overdue' || row.day < props.today;
  const said = [task.title, kind.name, words.said, missed && !words.overdue ? 'missed' : ''].filter(Boolean).join(', ');
  return (
    <div className={`dlchip ${kind.cls}${missed ? ' goneby' : ''}`} style={props.style} onPointerDown={props.onPointerDown}>
      <CheckCircle checked={row.done} label={`${task.title} done`} onChange={(_, box) => props.onToggle(row, box)} />
      <button className="dlname" type="button" title={task.title} aria-label={said} onClick={() => open(task.id)}>
        {task.kind === 'inbox' && <Icon name="inbox" size={16} className="dlinbox" />}
        {task.title}
      </button>
      {row.reason === 'deadline' ? (
        <span className="dlmeta" aria-hidden="true">
          Due
        </span>
      ) : (
        pastDeadline(task) && <Icon name="warning" size={16} className="dlwarn" />
      )}
    </div>
  );
}
