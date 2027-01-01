// An overdue milestone asks one question: move its date, drop it, or mark it done. The question goes with its answer,
// whose toast has Undo.

import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { addDays, formatDate, today } from '../../../core/dates';
import { markMilestoneDone, moveMilestone } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { fixSummary, previewMove, status, withStatusLine } from '../../../core/status';
import { MilestoneDiamond } from '../MilestoneDiamond';
import { DropMilestone } from './DropMilestone';
import { diamondFor } from './MilestoneEditor';
import { usePlanChange } from './usePlanChange';
import { Button } from '../ds/Button';

/** With `within`, it's on its milestone's own card, which has said its name, its date and how many tasks are done. */
export function OverdueFix(props: { plan: ProjectPlan; ctx: PlanContext; within?: boolean }) {
  const { plan, ctx } = props;
  const late = status(plan, ctx).late;
  // Keyed by the milestone, so the next overdue one starts on the question.
  return late ? (
    <div className="panel stack8 fixpanel" role="group" aria-label={fixSummary(plan, late.id, ctx).title}>
      <OverdueQuestion key={late.id} plan={plan} ctx={ctx} milestoneId={late.id} within={!!props.within} />
    </div>
  ) : null;
}

/** The question itself, for a container of the caller's choosing. footer shows under the first question only. */
export function OverdueQuestion(props: { plan: ProjectPlan; ctx: PlanContext; milestoneId: string; onSaved?(): void; footer?: ReactNode; within?: boolean }) {
  const { plan, ctx, milestoneId } = props;
  const id = useId();
  const apply = usePlanChange();
  const [mode, setMode] = useState<'ask' | 'move' | 'drop'>('ask');
  const [date, setDate] = useState(() => addDays(today(ctx.clock), 7));
  const f = fixSummary(plan, milestoneId, ctx);
  const move = previewMove(plan, milestoneId, date, ctx);
  const m = plan.milestones.find((x) => x.id === milestoneId)!;
  const open = plan.tasks.filter((t) => t.milestone_id === milestoneId && !t.done_at && !t.cancelled_at).map((t) => t.id);
  const heading = !props.within && (
    <div className="strong">
      <MilestoneDiamond state={diamondFor(plan, m, ctx)} />
      {`Milestone: ${f.title}`}
    </div>
  );

  const said = (message: string, name: string) => ({ message, name, subject: { type: 'milestone' as const, id: m.id }, focusUndo: true });
  const ticked = open.length ? `, and ticked ${open.length} ${open.length === 1 ? 'task' : 'tasks'}` : '';
  const saved = (reverse: unknown) => {
    if (reverse) props.onSaved?.();
  };

  return (
    <>
      {mode === 'ask' && (
        <>
          {heading}
          {/* What's left alone, where the tasks done are said over it. */}
          <div className="small">{props.within ? f.sub.replace(/^\d+ of \d+ tasks? done, /, '') : f.sub}</div>
          <div className="row fixacts">
            <Button variant="primary" size="compact" type="button" onClick={() => setMode('move')}>
              Update date
            </Button>
            <Button variant="destructive" size="compact" type="button" onClick={() => setMode('drop')}>
              Drop milestone
            </Button>
            <Button
              size="compact"
              type="button"
              onClick={() => apply((work) => withStatusLine(plan, markMilestoneDone(plan, milestoneId, work, ctx), ctx), { closing: open, ...said(`Marked ${m.title} done${ticked}.`, 'Mark done') }).then(saved)}
            >
              {f.markLabel}
            </Button>
          </div>
          {props.footer}
        </>
      )}
      {mode === 'move' && (
        <>
          {heading}
          <div className="stack8">
            <label className="small" htmlFor={id}>
              New due date
            </label>
            <input
              id={id}
              className="field datefield"
              type="date"
              autoFocus
              min={addDays(today(ctx.clock), 1)}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className="small">{move.preview}</div>
          {move.warnings.map((w) => (
            <div key={w} className="small quiet">
              {w}
            </div>
          ))}
          <div className="row fixacts">
            <Button
              variant="primary" size="compact"
              type="button"
              disabled={!move.valid}
              onClick={() => apply(() => withStatusLine(plan, moveMilestone(plan, milestoneId, date, ctx), ctx), said(`${m.title} now due ${formatDate(date)}.`, 'Update date')).then(saved)}
            >
              {move.moveLabel}
            </Button>
            <Button size="compact" type="button" onClick={() => setMode('ask')}>
              Back
            </Button>
          </div>
        </>
      )}
      {mode === 'drop' && (
        <DropMilestone plan={plan} ctx={ctx} milestoneId={milestoneId} onBack={() => setMode('ask')} {...(props.onSaved ? { onDone: props.onSaved } : {})} />
      )}
    </>
  );
}
