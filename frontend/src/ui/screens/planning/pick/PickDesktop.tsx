// Pick tasks on desktop: what needs you first, the overdue line and Needs a new time, then one list, this stretch first.
// Each project's name is over its tasks, with its overdue question on the milestone's line, then One offs, with the
// week's shape beside it. The lede line says how much is
// outside this stretch and where, and is the toggle; the end of the list repeats it. Select ticks rows that show to act
// on together.

import { useEffect, useId, useRef } from 'react';
import { BacklogsSection } from './Backlogs';
import { EmptyCard, folds, OneOffsSection, OtherProjects, Others, ProjectSection } from './Cards';
import type { ListProps } from './Cards';
import { LATER_GROUP } from './model';
import type { PickProject } from './model';
import { ProjectAdder, useAdding, usePickAddMenu } from './Adders';
import { EndToggle, Lede, StretchLine, useOutside } from './Outside';
import { NewTimeGroup } from './NewTime';
import { OverdueLine } from './OverdueDates';
import type { Outside } from './Outside';
import { PastEnd } from './PastEnd';
import type { PickProps } from './PickStep';
import { SelectBar, useSelection } from './Select';
import { WeekShape } from './WeekShape';
import { needOf } from './NeedYou';
import { useNextName } from '../WeekFit';
import { Button } from '../../../components/ds/Button';

/** A project whose tasks show: not one closed under Other projects. */
export const showsTasks = (props: PickProps, out: Outside, s: PickProject) => out.visible(s) && (!(s.quiet && !props.tags.filter) || out.quietOpen(s.plan.project.id));

/** Every row that can be selected: open and showing. A folded row never is, nor one in Needs a new time. */
export const selectable = (props: PickProps, out: Outside) =>
  [
    ...props.view.projects.filter((s) => showsTasks(props, out, s)).flatMap((s) => s.groups.filter((g) => out.isOpen(s, g)).flatMap((g) => g.rows)),
    ...props.view.backlogs.filter((b) => out.backlogOpen(b.goalId)).flatMap((b) => [...b.rows, ...(out.laterOpen(b.goalId) ? b.later : [])]),
    ...props.view.oneOffs.groups.filter((g) => !g.later || out.laterOpen(LATER_GROUP)).flatMap((g) => g.rows),
  ].filter((r) => !props.isDone(r));

/** The list itself, the same at both sizes: projects, goal backlogs, One offs, Other projects, what can't be planned now, then the toggle again. */
export function PickList(props: ListProps & { descId: string }) {
  const { view, model, out } = props;
  return (
    <>
      {view.pastEnd.map(({ plan, status }) => (
        <div key={plan.project.id} className="card stack8" data-ask={plan.project.id} tabIndex={-1}>
          <PastEnd plan={plan} status={status} ctx={model.ctx} onSkip={() => props.skipPastEnd(plan.project.id)} />
        </div>
      ))}
      <div className="card plist">
        {view.projects
          .filter((s) => !folds(props, s))
          .map((s) => (
            <ProjectSection key={s.plan.project.id} {...props} s={s} />
          ))}
        <BacklogsSection {...props} />
        <OneOffsSection {...props} />
        <OtherProjects {...props} />
        <Others {...props} />
      </div>
      <EndToggle view={view} out={out} descId={props.descId} />
      <div className="sr" role="status" data-outside>
        {out.said}
      </div>
    </>
  );
}

export function PickDesktop(props: PickProps) {
  const { view } = props;
  const sel = useSelection();
  const adder = useAdding();
  const out = useOutside(view, props.week);
  const descId = useId();
  // Continue, at the end of the step tabs, is named with what still needs you.
  const namesId = useId();
  const need = needOf(view, props.next);
  useNextName({ label: need.words.next, ...(need.words.n ? { describedBy: namesId } : {}) });
  // + Add's task and milestone go to the first project whose tasks show.
  usePickAddMenu(props, adder, view.projects.find((s) => s.listed && showsTasks(props, out, s))?.plan.project.id, sel.exit);
  const root = useRef<HTMLDivElement>(null);
  const selectRef = useRef<HTMLButtonElement>(null);
  const empty = view.projects.length === 0 && view.pastEnd.length === 0;
  const rows = selectable(props, out);
  const adding = rows.filter((r) => sel.has(r) && !r.c.picked);
  const preview = { project: adding.filter((r) => !r.oneOff).reduce((sum, r) => sum + r.adds, 0), oneOff: adding.filter((r) => r.oneOff).reduce((sum, r) => sum + r.adds, 0) };
  // Starting select mode puts focus on the first checkbox.
  useEffect(() => {
    if (sel.on) root.current?.querySelector<HTMLElement>('.selbox')?.focus();
  }, [sel.on]);
  const list = { ...props, phone: false, select: sel, adder, out };
  const projectAdder = <ProjectAdder {...props} adder={adder} onAdded={(id) => adder.setAdding({ kind: 'task', project: id })} />;

  return (
    <div ref={root} className="colC">
      <div className="cleft">
        <div className="between pickhead">
          <div className="tagtitle">
            <h2 tabIndex={-1} aria-describedby={props.tags.statusId}>Pick tasks</h2>
            {props.tags.slot}
          </div>
          {!empty && (
            <Button ref={selectRef} variant="quiet" size="compact" className="selbtn" type="button" aria-pressed={sel.on} onClick={() => (sel.on ? sel.exit() : sel.start())}>
              Select
            </Button>
          )}
        </div>
        {props.tags.nothing && <p className="quiet">{props.tags.nothing}</p>}
        <OverdueLine {...list} />
        <NewTimeGroup {...list} />
        <Lede view={view} out={out} phone={false} descId={descId} />
        <StretchLine view={view} />
        {sel.on && (
          <SelectBar
            {...props}
            rows={rows}
            sel={sel}
            phone={false}
            onCancel={() => {
              sel.exit();
              selectRef.current?.focus();
            }}
          />
        )}
        {empty && <EmptyCard>{projectAdder}</EmptyCard>}
        <PickList {...list} descId={descId} />
        {!empty && !sel.on && <div className="addline">{projectAdder}</div>}
        <div className="sr" role="status">
          {props.said}
        </div>
        <span id={namesId} className="sr">
          {need.names}
        </span>
      </div>
      <div className="cright">
        <WeekShape {...props} phone={false} preview={preview} />
      </div>
    </div>
  );
}
