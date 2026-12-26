import { pauseProject, resumeProject } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { reopenProject } from '../../../core/tasks';
import type { Project } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useMutation } from '../../app/store';
import { useToast } from '../Toast';
import { usePlanChange } from './usePlanChange';

/** Done or dropped, so it's off the plan until it's opened again. */
export const isClosed = (project: Pick<Project, 'state'>) => project.state === 'finished' || project.state === 'dropped';

/**
 * What changes a project beside closing it: Pause, Resume, and opening it again, which is Unmark done for a done one and
 * Restore for a dropped one. Each has Undo in its toast. `focusUndo` is for a row that goes as it's restored.
 */
export function useProjectChanges() {
  const apply = usePlanChange();
  const toast = useToast();
  const reopen = useMutation(async (w, id: string) => recorded(w.sql, await reopenProject(w, id)));
  const of = (project: Project) => ({ type: 'project' as const, id: project.id });
  return {
    pause: (plan: ProjectPlan, ctx: PlanContext) =>
      apply(() => pauseProject(plan, ctx), { message: `Paused ${plan.project.title}.`, name: 'Pause', subject: of(plan.project) }),
    resume: (plan: ProjectPlan, ctx: PlanContext) =>
      apply(() => resumeProject(plan, ctx), { message: `Resumed ${plan.project.title}.`, name: 'Resume', subject: of(plan.project) }),
    reopen: async (project: Project, name = project.state === 'finished' ? 'Unmark done' : 'Restore') => {
      const done = await reopen.run(project.id);
      if (done) toast.show(`${name === 'Restore' ? 'Restored' : 'Unmarked'} ${project.title}.`, { step: { name, subject: of(project), ...done } });
    },
  };
}
