// Dropping a milestone asks first: done tasks stay on record, and open ones move to the next open milestone or are
// dropped, chosen in the question's choice. The project's change line says it, with Undo.

import { useState } from 'react';
import { formatMinutes } from '../../../core/dates';
import { dropMilestone, minutesLeft } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { fixSummary, withStatusLine } from '../../../core/status';
import { isOpenTask } from '../../../core/tasks';
import { usePlanChange } from './usePlanChange';
import { ConfirmQuestion } from '../ds/Parts';

export function DropMilestone(props: { plan: ProjectPlan; ctx: PlanContext; milestoneId: string; onBack(): void; onDone?(): void }) {
  const { plan, ctx, milestoneId } = props;
  const apply = usePlanChange();
  const [rest, setRest] = useState<'keep' | 'cancel'>('keep');
  const m = plan.milestones.find((x) => x.id === milestoneId);
  if (!m) return null;
  const f = fixSummary(plan, milestoneId, ctx);
  const open = plan.tasks.filter((t) => t.milestone_id === milestoneId && isOpenTask(t));
  const left = formatMinutes(open.reduce((sum, t) => sum + minutesLeft(t), 0));
  const line = !open.length ? 'Nothing under it is still open.' : `${open.length === 1 ? open[0]!.title : `${open.length} open tasks`}, ${left}, still open.`;
  const cancel = rest === 'cancel';

  const drop = async () => {
    const reverse = await apply((work) => withStatusLine(plan, dropMilestone(plan, milestoneId, { cancelOpen: cancel, ...work }, ctx), ctx), {
      closing: cancel ? open.map((t) => t.id) : [],
    });
    if (reverse) props.onDone?.();
  };

  return (
    <ConfirmQuestion<'keep' | 'cancel'>
      question={`Drop ${m.title}?`}
      line={line}
      yes="Yes, drop"
      verb="destructive"
      onYes={drop}
      onCancel={props.onBack}
      {...(open.length
        ? {
            choice: {
              label: open.length === 1 ? 'Its open task' : 'Its open tasks',
              options: [
                ['keep', f.keepLabel],
                ['cancel', f.cancelLabel],
              ] as const,
              value: rest,
              onChange: setRest,
            },
          }
        : {})}
    />
  );
}
