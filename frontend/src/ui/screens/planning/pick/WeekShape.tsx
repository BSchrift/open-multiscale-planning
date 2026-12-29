// Planned, beside the list on desktop and as a tab on phone, named apart from This week, which goes back to the current
// week: how what's planned splits between projects, practices and One offs (core/weekNumbers.ts), then a row for each
// project, Practices and One offs (Planned.tsx). How full the week is is Does it fit's ring. On desktop it holds Add
// suggested, Change aims, what still needs you, and Continue, named with it; on phone, the week's tasks follow it, each
// with its time and a way out of the week, and its name opens the task's popup.

import { useId, useRef, useState } from 'react';
import type { AimRow } from '../../../../core/capacity';
import { formatMinutes } from '../../../../core/dates';
import type { Minutes } from '../../../../core/types';
import { KIND_LABELS } from '../../../../core/weekNumbers';
import { KIND_SEG } from '../../../components/week/TimeUse';
import { TaskName } from '../../../components/task/TaskName';
import { AimsPopover } from './Aims';
import { aimWords, weekText } from './model';
import { needOf, NeedYou } from './NeedYou';
import type { PickProps } from './PickStep';
import { AimBar, KindMark, PlannedRows } from './Planned';
import { SuggestPreview } from './Suggest';
import { TimePopover } from './TimePopover';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';

const pct = (share: number) => `${(share * 100).toFixed(1)}%`;

/** A project's aim on its heading in the list: its meter, then its figures. */
export function AimMeter(props: { aim: AimRow }) {
  return (
    <>
      <AimBar aim={props.aim} />
      <span>{aimWords(props.aim).value}</span>
    </>
  );
}

export function WeekShape(props: PickProps & { phone: boolean; preview: { project: Minutes; oneOff: Minutes } }) {
  const { view, model, phone } = props;
  const [open, setOpen] = useState<'suggest' | 'aims' | null>(null);
  const suggestRef = useRef<HTMLButtonElement>(null);
  const aimsRef = useRef<HTMLButtonElement>(null);
  const namesId = useId();
  const head = useRef<HTMLHeadingElement>(null);
  const need = needOf(view, props.next);
  const { preview } = props;
  const planned = model.numbers.planned;
  const scale = Math.max(planned.total + preview.project + preview.oneOff, 1);
  const close = (back: HTMLButtonElement | null) => () => {
    setOpen(null);
    back?.focus();
  };
  const segs = KIND_LABELS.map(({ kind, label }) => ({ cls: KIND_SEG[kind], label, min: planned[kind], adds: kind === 'project' ? preview.project : kind === 'one_off' ? preview.oneOff : 0 }));
  return (
    <section className="card wkshape" aria-label="Planned">
      <h3 ref={head} className="ct" tabIndex={-1}>
        Planned
      </h3>
      <div className="shapebar">
        <div className="capbar" role="img" aria-label={segs.map((g) => `${g.label} ${formatMinutes(g.min)}`).join(', ')}>
          {/* What a selection would add shows pale after its kind, before it's added. */}
          {segs.map((g) => [
            <span key={g.cls} className={g.cls} style={{ width: pct(g.min / scale) }} />,
            g.adds > 0 && <span key={`${g.cls}-adds`} className={`${g.cls} pale`} style={{ width: pct(g.adds / scale) }} />,
          ])}
        </div>
      </div>
      <div className="legend">
        {segs.map((g) => (
          <span key={g.cls}>
            <i className={`swatch ${g.cls}`} />
            {`${g.label} ${formatMinutes(g.min)}`}
          </span>
        ))}
      </div>
      <PlannedRows {...props} head={head} />
      {!phone && (
        <>
          {view.hintMin > 0 && (
            <div className="editrow">
              <Button ref={suggestRef} size="compact" type="button" aria-haspopup="dialog" aria-expanded={open === 'suggest'} onClick={() => setOpen(open === 'suggest' ? null : 'suggest')}>
                Add suggested {formatMinutes(view.hintMin)}
              </Button>
              {open === 'suggest' && <SuggestPreview {...props} onClose={close(suggestRef.current)} />}
            </div>
          )}
          {(view.projects.length > 0 || !!view.oneOffs.aim) && (
            <div className="editrow">
              <button ref={aimsRef} className="link small" type="button" aria-haspopup="dialog" aria-expanded={open === 'aims'} onClick={() => setOpen(open === 'aims' ? null : 'aims')}>
                Change aims for this week
              </button>
              {open === 'aims' && <AimsPopover {...props} onClose={close(aimsRef.current)} />}
            </div>
          )}
          <NeedYou {...props} phone={false} />
          <span id={namesId} className="sr">
            {need.names}
          </span>
          <Button variant="primary" type="button" data-continue aria-label={need.words.next} aria-describedby={need.words.n ? namesId : undefined} onClick={props.onNext}>
            {props.next}
          </Button>
        </>
      )}
    </section>
  );
}

/** The week's tasks on phone, each with its time, which opens the time popover, and a way out of the week. */
export function WeekList(props: PickProps) {
  const { view } = props;
  const [timeId, setTimeId] = useState<string | null>(null);
  // A task that needed a new time, once added, is listed under its project here.
  const asked = (project: string | null) => view.newTime.rows.filter((r) => (r.c.task.project_id ?? null) === project && (project !== null || r.oneOff));
  const all = [
    ...view.projects.map((p) => ({ key: p.plan.project.id, mark: <KindMark />, name: p.plan.project.title, rows: [...asked(p.plan.project.id), ...p.groups.flatMap((g) => g.rows)] })),
    ...view.backlogs.map((b) => ({ key: b.goalId, mark: <Icon name="goals" size={16} />, name: b.goal, rows: [...asked(b.plan.project.id), ...b.rows, ...b.later] })),
    { key: 'oneoffs', mark: <KindMark kind="oo" />, name: 'One offs', rows: [...asked(null), ...view.oneOffs.rows] },
  ].map((g) => ({ ...g, rows: g.rows.filter((r) => !props.isDone(r)) }));
  // The task as it is now, so an open time popover follows it as an Undo is read back, even one that takes it out of the week.
  const timeFor = all.flatMap((g) => g.rows).find((r) => r.c.task.id === timeId);
  const groups = all.map((g) => ({ ...g, rows: g.rows.filter((r) => r.c.picked) })).filter((g) => g.rows.length);
  return (
    <>
      {!groups.length && <p className="small quiet">Nothing yet. Add tasks from your projects or One offs.</p>}
      {groups.length > 0 && (
        <section className="card wklist" aria-label="In this week">
          {groups.map((g) => (
            <div key={g.key}>
              <h3 className="pig">
                {g.mark}
                {g.name}
              </h3>
              <ul className="picklist">
                {g.rows.map((r) => (
                  <li key={r.c.task.id} className={`pi${r.oneOff ? ' oo' : ''}`}>
                    <span className="pit">
                      <TaskName className="rowname" id={r.c.task.id} title={r.title} />
                    </span>
                    <button className="pim" type="button" aria-haspopup="dialog" aria-label={`Change time: ${r.title}, ${weekText(r.c)}`} onClick={() => setTimeId(r.c.task.id)}>
                      {weekText(r.c)}
                    </button>
                    <button className="pix" type="button" aria-label={`Remove ${r.title} from this week`} onClick={() => props.dropFromWeek(r, true)}>
                      <Icon name="close" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
      {timeFor && (
        <TimePopover
          row={timeFor}
          week={props.week}
          phone
          onSave={(week, estimate, when) => props.saveTime(timeFor, week, estimate, when)}
          onDone={() => {
            setTimeId(null);
            props.markDone(timeFor, true);
          }}
          onRemove={() => {
            setTimeId(null);
            props.dropFromWeek(timeFor, true);
          }}
          names={props.weekNames}
          onMove={() => {
            setTimeId(null);
            props.toNextWeek([timeFor]);
          }}
          onClose={() => setTimeId(null)}
        />
      )}
    </>
  );
}
