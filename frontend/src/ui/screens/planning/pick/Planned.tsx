// The rows in Planned: what the week's time is for, each with its kind's mark: a row for each project, for each goal with
// tasks of its own in the week, for Practices and for One offs. Against an aim a row has its meter; with neither an aim
// nor anything in the week there's no row. A row opens what it's made of, beside it on desktop with an arrow, and in a
// sheet on phone: its tasks, each with a name that opens its popup, its time this week, to change, and a way out of the
// week; or the practices, each with a way to skip it this week.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { AimRow } from '../../../../core/capacity';
import { formatMinutes } from '../../../../core/dates';
import { minutesLeft } from '../../../../core/plan';
import type { Minutes } from '../../../../core/types';
import { plural } from '../../../../core/words';
import { useOverlay } from '../../../app/nav';
import { useOpenPractice } from '../../../components/blocks/BlockName';
import { Button } from '../../../components/ds/Button';
import { Fold } from '../../../components/ds/Fold';
import { Icon } from '../../../components/ds/Icon';
import { EstimateSlider } from '../../../components/EstimateSlider';
import { Popover } from '../../../components/Popover';
import { Said } from '../../../components/SheetSays';
import { TaskName } from '../../../components/task/TaskName';
import { useToast } from '../../../components/Toast';
import { aimWords, allOnCalendar, weekText } from './model';
import type { PickView, PlannedTask } from './model';
import type { PickProps } from './PickStep';

/** How far the week goes toward an aim. */
export function AimBar(props: { aim: AimRow }) {
  const w = aimWords(props.aim);
  return (
    <span className="mmeter" role="img" aria-label={w.alt}>
      {/* Short of its aim, or past it, is calm blue, never amber or red, which say how full the week is. Green is met. */}
      <span className={`mfill ${props.aim.got > props.aim.aim && !props.aim.skipped ? 'calm' : w.cls || 'calm'}`} style={{ width: `${props.aim.pct}%` }} />
      <span className="mtick" style={{ left: `${props.aim.tickPct}%` }} />
    </span>
  );
}

/** A kind's mark before its name, as the key over the rows has it. */
export const KindMark = (props: { kind?: 'pr' | 'oo' }) => <span className={`projmark${props.kind ? ` ${props.kind}` : ''}`} aria-hidden="true" />;

interface Row {
  key: string;
  mark: ReactNode;
  title: string;
  minutes: Minutes;
  aim?: AimRow | undefined;
  tasks: PlannedTask[];
  practices?: PickView['practices'];
}

const noEstimate = (x: PlannedTask) => !x.minutes && !minutesLeft(x.row.c.task);

/** A row's figure: its time against its aim, or its time. */
function figure({ aim, tasks, minutes }: Row) {
  if (aim) return aimWords(aim).value;
  return tasks.length > 0 && tasks.every(noEstimate) ? 'No estimate' : formatMinutes(minutes);
}

/** head: Planned's heading, where focus goes when the row it would go back to has gone. */
export function PlannedRows(props: PickProps & { phone: boolean; head: RefObject<HTMLHeadingElement | null> }) {
  const { view, plannedOpen: open, openPlanned, head } = props;
  const id = useId();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const shows = (r: Row) => r.tasks.length > 0 || !!r.practices?.length || !!r.aim || r.key === open;
  const groups: { name: string; rows: Row[] }[] = [
    {
      name: 'Projects',
      rows: view.projects.map((p) => ({ key: p.plan.project.id, mark: <KindMark />, title: p.plan.project.title, minutes: p.planned, aim: p.aim, tasks: p.inPlan })),
    },
    {
      name: 'No project',
      rows: view.backlogs.map((b) => ({ key: b.goalId, mark: <Icon name="goals" size={16} />, title: b.goal, minutes: b.planned, tasks: b.inPlan })),
    },
    {
      name: '',
      rows: [
        { key: 'practices', mark: <KindMark kind="pr" />, title: 'Practices', minutes: view.practices.reduce((sum, x) => sum + x.minutes, 0), tasks: [], practices: view.practices },
        { key: 'oneoffs', mark: <KindMark kind="oo" />, title: 'One offs', minutes: view.oneOffs.planned, aim: view.oneOffs.aim, tasks: view.oneOffs.inPlan },
      ],
    },
  ]
    .map((g) => ({ ...g, rows: (g.rows as Row[]).filter(shows) }))
    .filter((g) => g.rows.length > 0);
  const row = groups.flatMap((g) => g.rows).find((r) => r.key === open);
  // Its project done or dropped from a task's popup, there's nothing left to be open.
  useEffect(() => {
    if (open && !row) openPlanned(null);
  }, [open, row, openPlanned]);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && (!document.activeElement || document.activeElement === document.body)) head.current?.focus();
    was.current = open;
  }, [open, head]);
  if (!groups.length) return null;
  return (
    <div className="wsrows">
      {groups.map((g, i) => (
        <div key={g.name} className="wsgroup">
          {g.name && (
            <h4 id={`${id}-${i}`} className="wsh">
              {g.name}
            </h4>
          )}
          <ul className="picklist" aria-labelledby={g.name ? `${id}-${i}` : undefined}>
            {g.rows.map((r) => (
              <li key={r.key}>
                <button
                  ref={(el) => void (el ? buttons.current.set(r.key, el) : buttons.current.delete(r.key))}
                  className="wsr"
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={r.key === open}
                  aria-label={`${r.title}, ${r.aim?.skipped ? aimWords(r.aim).alt : `${figure(r)} planned`}`}
                  onClick={() => openPlanned(r.key === open ? null : r.key)}
                >
                  <span className="wsm">{r.mark}</span>
                  <span className="wsn">
                    <span className="wn">{r.title}</span>
                    {r.aim && <AimBar aim={r.aim} />}
                  </span>
                  <span className="wv">{figure(r)}</span>
                  <Icon name="chevron-right" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {row && <PlannedPopup key={row.key} {...props} row={row} at={buttons.current.get(row.key) ?? null} onClose={() => openPlanned(null)} />}
    </div>
  );
}

function PlannedPopup(props: PickProps & { row: Row; phone: boolean; at: HTMLElement | null; onClose(): void }) {
  const { row, phone, onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const n = row.practices?.length ?? row.tasks.length;
  // What was pressed goes with its row, so focus goes on to the next one's, or with none left to the popup. WebKit, which
  // doesn't focus a button that's tapped, has it on the popup already.
  const left = useRef(-1);
  useEffect(() => {
    const popup = box.current!.closest<HTMLElement>('[role="dialog"]')!;
    const at = document.activeElement;
    if (at && at !== document.body && !(at === popup && left.current >= 0)) return;
    const outs = popup.querySelectorAll<HTMLElement>('[data-out]');
    (outs[Math.min(left.current, outs.length - 1)] ?? popup).focus();
    left.current = -1;
  }, [n]);
  // A popup opened over the sheet says what it did in the app's toast. As it closes the sheet says that instead, before
  // the toast is painted: iOS reads nothing outside an open sheet (SheetSays).
  const toast = useToast();
  const over = useOverlay();
  const was = useRef(over);
  useLayoutEffect(() => {
    const said = phone && was.current && !over ? toast.take() : null;
    was.current = over;
    if (said) toast.show(said.message, said.undo ? { undo: said.undo } : {});
  }, [over, phone, toast]);
  return (
    <Popover label={row.title} at={props.at} onClose={onClose}>
      <div ref={box} className="stack8 pdpop">
        <div className="between pdhead">
          <div>
            <h2>
              {row.mark}
              {row.title}
            </h2>
            <div className="small quiet">{`${plural(n, row.practices ? 'practice' : 'task')} · ${formatMinutes(row.minutes)}`}</div>
          </div>
          {phone && <Button variant="icon" icon="close" label="Close" type="button" onClick={onClose} />}
        </div>
        {n > 0 ? (
          <ul className="picklist pdlist">
            {row.practices?.map((x, i) => (
              <PracticeRow
                key={x.practice.id}
                {...x}
                onSkip={() => {
                  left.current = i;
                  props.skipPractice(x.practice.id, x.practice.title);
                }}
              />
            ))}
            {row.tasks.map((x, i) => (
              <TaskTime
                key={x.row.c.task.id}
                x={x}
                open={editing === x.row.c.task.id}
                onOpen={(on) => setEditing(on ? x.row.c.task.id : null)}
                onTime={(minutes) => {
                  // More than is left of it raises its estimate, or its time left, to match.
                  const more = minutes - x.placed > x.row.c.left;
                  props.saveTime(x.row, minutes, more ? x.row.c.ahead + minutes - x.placed : minutesLeft(x.row.c.task));
                }}
                onRemove={() => {
                  left.current = i;
                  props.dropFromWeek(x.row);
                }}
              />
            ))}
          </ul>
        ) : (
          <p className="small quiet">Nothing planned.</p>
        )}
      </div>
      {phone && <Said />}
    </Popover>
  );
}

function PracticeRow(props: PickView['practices'][number] & { onSkip(): void }) {
  const { practice, minutes } = props;
  const open = useOpenPractice();
  return (
    <li className="pdrow">
      <button className="taskname rowname" type="button" onClick={() => open({ practice: practice.id })}>
        {practice.title}
      </button>
      <span className="pdtime">{formatMinutes(minutes)}</span>
      <Button variant="quiet" size="compact" type="button" data-out aria-label={`Skip ${practice.title} this week`} onClick={props.onSkip}>
        Skip
      </Button>
    </li>
  );
}

function TaskTime(props: { x: PlannedTask; open: boolean; onOpen(on: boolean): void; onTime(minutes: Minutes): void; onRemove(): void }) {
  const { x, open } = props;
  const { c, title, oneOff } = x.row;
  const id = useId();
  const edit = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) edit.current?.querySelector<HTMLElement>('input[type="range"]')?.focus();
  }, [open]);
  const text = noEstimate(x) ? 'No estimate' : allOnCalendar(c) ? weekText(c) : formatMinutes(x.minutes);
  return (
    <li className="pdrow">
      <TaskName className="rowname" id={c.task.id} title={title} />
      <button className="pdtime" type="button" aria-expanded={open} aria-controls={id} aria-label={`${text} this week: ${title}`} onClick={() => props.onOpen(!open)}>
        <span className={`tp on${oneOff ? ' oo' : ''}`}>
          {text}
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
        </span>
      </button>
      <Button variant="icon" size="compact" icon="close" type="button" data-out label={`Remove ${title} from this week`} onClick={props.onRemove} />
      <Fold open={open} id={id} className="pdedit">
        <div ref={edit}>
          <EstimateSlider label="This week" value={x.minutes} min={x.placed} noneLabel="0m" onChange={props.onTime} />
          {x.placed > 0 && <p className="small quiet">{`${formatMinutes(x.placed)} on your calendar`}</p>}
        </div>
      </Fold>
    </li>
  );
}
