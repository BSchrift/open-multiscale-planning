// Adds or edits a milestone: a popover on desktop, a sheet on phone. Adding stays open with the last one named.
// Editing previews what a new date does to the project's status. Its state, In this plan and Mark done or Mark not done,
// sits under the heading and acts at once; Drop milestone… starts the foot, before Cancel and Save, and asks in place.
// Its fields wait for Save, and Esc or a click outside keeps any changes rather than dropping them.

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { formatDate, isDay, today } from '../../../core/dates';
import {
  applyPlanChange,
  doneInPlan,
  effectiveDue,
  markMilestoneDone,
  markMilestoneNotMet,
  milestoneWarnings,
  moveDone,
  moveMilestone,
  msInPlan,
  msReached,
  planStretch,
  toggleInPlan,
  withChange,
} from '../../../core/plan';
import type { PlanChange, PlanContext, ProjectPlan } from '../../../core/plan';
import { status, withStatusLine } from '../../../core/status';
import type { Milestone } from '../../../core/types';
import { useMutation } from '../../app/store';
import type { DiamondState } from '../MilestoneDiamond';
import { Popover } from '../Popover';
import { DropMilestone } from './DropMilestone';
import { UNSAVED, useLeave } from './useLeave';
import { usePlanChange } from './usePlanChange';
import { Button } from '../ds/Button';
import { ActionBar } from '../ds/ActionBar';
import { MAX_TITLE } from '../../../core/captureTitle';
import { FieldError, Switch, useFieldError } from '../ds/Controls';

/** How a milestone's diamond reads: solid in the plan, hollow not, red when overdue, grey once met. */
export function diamondFor(plan: ProjectPlan, m: Milestone, ctx: PlanContext): DiamondState {
  if (msReached(plan, m)) return { met: true };
  const on = !m.dropped_at && msInPlan(plan, m, planStretch(ctx.settings, today(ctx.clock), ctx.planning));
  return { on, late: status(plan, ctx).late?.id === m.id };
}

/** The same for the project's implicit Done, ringed so it reads as the end. */
export function doneDiamond(plan: ProjectPlan, ctx: PlanContext): DiamondState {
  const on = today(ctx.clock);
  if (plan.project.state === 'finished') return { done: true, met: true };
  return { done: true, on: doneInPlan(plan, planStretch(ctx.settings, on, ctx.planning)), late: plan.project.state === 'active' && plan.project.end < on };
}

/** "Project stays On track." or "Project goes from Overdue to Behind." */
const statusPreview = (plan: ProjectPlan, change: PlanChange, ctx: PlanContext) => {
  const before = status(plan, ctx).pill;
  const after = status(withChange(plan, change), ctx).pill;
  return before === after ? `Project stays ${before}.` : `Project goes from ${before} to ${after}.`;
};

export function MilestoneEditor(props: { plan: ProjectPlan; ctx: PlanContext; milestoneId?: string; onClose(): void }) {
  const { plan, ctx, onClose } = props;
  const m = props.milestoneId ? plan.milestones.find((x) => x.id === props.milestoneId) : undefined;
  return <Fields plan={plan} ctx={ctx} milestone={m} heading={m ? 'Edit milestone' : 'Add milestone'} onClose={onClose} />;
}

function Fields(props: { plan: ProjectPlan; ctx: PlanContext; milestone?: Milestone; heading: string; onClose(): void }) {
  const { plan, ctx, milestone: m, onClose } = props;
  const ids = { name: useId(), start: useId(), due: useId() };
  const on = today(ctx.clock);
  const apply = usePlanChange();
  const [name, setName] = useState(m?.title ?? '');
  const [due, setDue] = useState(m?.due ?? '');
  const [start, setStart] = useState(m?.start ?? '');
  const [startOpen, setStartOpen] = useState(!!m?.start);
  const [error, setError] = useState('');
  const tie = useFieldError(error !== UNSAVED && error);
  const [last, setLast] = useState('');
  const [dropping, setDropping] = useState(false);
  const formId = useId();

  const add = useMutation(async (w, title: string) => {
    await w.create('milestone', { project_id: plan.project.id, title, due, start: start || null, added_on: on });
    // Project end stays last, so a date past the end moves it.
    if (due > plan.project.end) await applyPlanChange(w, moveDone(plan, due, ctx));
    return true;
  });

  const met = !!m && msReached(plan, m);
  const dateChanged = !!m && due !== (m.due ?? '');
  const dateValid = isDay(due) && due >= on;
  const live = m ? plan.tasks.filter((t) => t.milestone_id === m.id && !t.cancelled_at) : [];
  const stretch = planStretch(ctx.settings, on, ctx.planning);
  const moved = m && dateChanged && dateValid ? withStatusLine(plan, moveMilestone(plan, m.id, due, ctx), ctx) : null;
  const draft: Milestone = m ?? { id: 'new', project_id: plan.project.id, title: name, due };
  const warnings = dateValid && (!m || dateChanged) ? milestoneWarnings({ ...plan, milestones: m ? plan.milestones : [...plan.milestones, draft] }, draft.id, due, ctx) : [];
  // Adding stays as it was: Esc or a click outside closes it.
  const { saveRef, leave } = useLeave(!!m && (name !== m.title || dateChanged || start !== (m.start ?? '')), onClose, setError);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const title = name.trim();
    if (!title) return setError('Give it a name.');
    if ((!m || dateChanged) && !dateValid) return setError('Pick today or a later date.');
    if (start && start > (due || (m ? effectiveDue(plan, m, ctx) : ''))) return setError('A start date has to be on or before the due date.');
    // A failed save keeps the form as it was, and has said so.
    if (!m) {
      if (!(await add.run(title))) return;
      setName('');
      setDue('');
      setStart('');
      setStartOpen(false);
      setLast(title);
      return;
    }
    const writes = [{ type: 'milestone' as const, id: m.id, fields: { title, start: start || null } }, ...(moved?.writes ?? [])];
    if (await apply(() => ({ writes }), { message: `Changed ${title}.`, name: 'Save', subject: { type: 'milestone', id: m.id } })) onClose();
  };

  const togglePlan = async () => {
    if (!m) return;
    const change = withStatusLine(plan, toggleInPlan(plan, m.id, stretch, ctx), ctx);
    if (await apply(() => change)) setDue(withChange(plan, change).milestones.find((x) => x.id === m.id)?.due ?? '');
  };

  const after = (make: () => PlanChange) => async () => {
    if (await apply(make)) onClose();
  };

  const inPlan = !!m && !met && !m.dropped_at && !!ctx.settings.plan_cadence;
  const markDone = !!m && !met && live.length === 0;
  const markNotDone = !!m && !!m.met_at && live.length === 0;
  const fieldError = error !== UNSAVED && error;
  const under = (start: string) => fieldError && fieldError.startsWith(start) && (
      <div role="alert">
        <FieldError id={tie.message.id}>{fieldError}</FieldError>
      </div>
    );

  return (
    <Popover
      label={props.heading}
      title={props.heading}
      onClose={() => void leave()}
      footer={
        dropping ? undefined : (
          <>
            {error === UNSAVED && (
              <p id={`${formId}-unsaved`} className="fielderr" role="alert">
                {UNSAVED}
              </p>
            )}
            <ActionBar
              primary={
                <Button ref={saveRef} variant="primary" type="submit" form={formId}>
                  {m ? 'Save' : 'Add'}
                </Button>
              }
            >
              <Button type="button" onClick={onClose}>
                {last && !name.trim() ? 'Close' : 'Cancel'}
              </Button>
            </ActionBar>
          </>
        )
      }
    >
      {m && dropping ? (
        <DropMilestone plan={plan} ctx={ctx} milestoneId={m.id} onBack={() => setDropping(false)} onDone={onClose} />
      ) : (
        <>
          <form id={formId} className="fields editor" onSubmit={save}>
            <div className="popfield">
              <label htmlFor={ids.name}>Name</label>
              <input
                id={ids.name}
                maxLength={MAX_TITLE}
                className="field"
                autoFocus
                {...tie.field(error.startsWith('Give'))}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError('');
                }}
              />
              {under('Give')}
            </div>
            {!met && (
              <>
                <div className="popfield">
                  <label htmlFor={ids.due}>Due date</label>
                  <input
                    id={ids.due}
                    className="field datefield"
                    {...tie.field(error.startsWith('Pick'))}
                    type="date"
                    value={due}
                    onChange={(event) => {
                      setDue(event.target.value);
                      setError('');
                    }}
                  />
                  {under('Pick')}
                  {m && !due && <div className="small quiet">By {formatDate(effectiveDue(plan, m, ctx))}</div>}
                </div>
                {startOpen ? (
                  <div className="popfield">
                    <label htmlFor={ids.start}>Start date (optional)</label>
                    <input id={ids.start} className="field datefield" {...tie.field(error.startsWith('A start'))} type="date" value={start} onChange={(event) => setStart(event.target.value)} />
                    {under('A start')}
                  </div>
                ) : (
                  <div>
                    <Button variant="quiet" size="compact" type="button" onClick={() => setStartOpen(true)}>
                      Add start date
                    </Button>
                  </div>
                )}
              </>
            )}
            {moved && <div className="small">{statusPreview(plan, moved, ctx)}</div>}
            {warnings.map((w) => (
              <div key={w} className="small quiet">
                {w}
              </div>
            ))}
          </form>
          <div className="small quiet" role="status">
            {last && `Added ${last}.`}
          </div>
          {/* The milestone's own actions, which act at once with Undo; Drop milestone… asks in place. */}
          {m && (inPlan || markDone || markNotDone || !met) && (
            <div className="editacts">
              {inPlan && <Switch checked={msInPlan(plan, m, stretch)} onChange={() => void togglePlan()} label={`In this plan, ${formatDate(stretch.start)} to ${formatDate(stretch.end)}`} />}
              <div className="btnrow">
                {markDone && (
                  <Button size="compact" type="button" onClick={after(() => withStatusLine(plan, markMilestoneDone(plan, m.id, {}, ctx), ctx))}>
                    Mark done
                  </Button>
                )}
                {markNotDone && (
                  <Button size="compact" type="button" onClick={after(() => withStatusLine(plan, markMilestoneNotMet(plan, m.id, ctx), ctx))}>
                    Mark not done
                  </Button>
                )}
                {!met && (
                  <Button variant="destructive" size="compact" type="button" onClick={() => setDropping(true)}>
                    Drop milestone…
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </Popover>
  );
}
