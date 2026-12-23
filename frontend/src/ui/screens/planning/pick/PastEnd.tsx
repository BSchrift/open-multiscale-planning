// A project past its end date asks first: Mark project done, Update end date or Drop project, or Skip for now. Mark
// done and Drop ask again, since they drop the hours left, and both offer Undo. Its mark and the buttons' words say
// it's a project, since it sits over a list of tasks and milestones.

import { formatDate, formatMinutes } from '../../../../core/dates';
import type { PlanContext, ProjectPlan } from '../../../../core/plan';
import type { ProjectStatus } from '../../../../core/status';
import { CloseProject } from '../../../components/editors';
import { Pill } from '../../../components/Pill';
import { Button } from '../../../components/ds/Button';
import { KindMark } from '../../../components/ds/Parts';

export function pastEndLine(plan: ProjectPlan, status: ProjectStatus): string {
  return `Ended ${formatDate(plan.project.end)}, ${formatMinutes(status.doneMin)} done and ${formatMinutes(status.leftMin)} left`;
}

export function PastEnd(props: { plan: ProjectPlan; status: ProjectStatus; ctx: PlanContext; onSkip(): void; heading?: boolean }) {
  const { plan, status, ctx } = props;
  const mark = <KindMark kind="project" />;
  const skip = (
    <Button variant={props.heading ? 'secondary' : 'link'} size="compact" className={props.heading ? undefined : 'small'} type="button" onClick={props.onSkip}>
      Skip for now
    </Button>
  );
  return (
    <>
      <div className="between">
        <div className="row">
          {props.heading ? <h2>{mark}{plan.project.title}</h2> : <h3>{mark}{plan.project.title}</h3>}
          <Pill tone="red">Past end date</Pill>
        </div>
        {!props.heading && skip}
      </div>
      <div className="small latetext">{pastEndLine(plan, status)}</div>
      <CloseProject plan={plan} ctx={ctx} named {...(props.heading ? { extra: skip } : {})} />
    </>
  );
}
