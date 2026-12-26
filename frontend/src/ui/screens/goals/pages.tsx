// A project's page, with params { project: id }, and a goal's own tasks', with { backlog: goal id }. Plan opens both on
// its own stack, and any other screen can link to them there.

import { useMemo } from 'react';
import type { PlanContext } from '../../../core/plan';
import { useNav } from '../../app/nav';
import type { RouteParams } from '../../app/registry';
import { useApp, useQuery, useToday } from '../../app/store';
import { backlogId } from '../../../core/backlog';
import { BacklogPage } from './BacklogView';
import { loadGoalPages } from './data';
import { ProjectPage } from './ProjectView';

export function GoalPages(props: { params: RouteParams }) {
  const { clock } = useApp();
  const nav = useNav();
  const day = useToday();
  const { data } = useQuery((sql) => loadGoalPages(sql), [day]);
  const ctx = useMemo<PlanContext | null>(() => (data ? { settings: data.settings, clock, away: data.away } : null), [data, clock]);
  if (!data || !ctx) return null;

  const goalId = props.params.backlog;
  if (goalId) {
    const plan = data.backlogs.find((b) => b.project.id === backlogId(goalId));
    return <BacklogPage goal={data.objectives.find((g) => g.id === goalId)} plan={plan} touches={data.touches} settings={data.settings} known={data.known} />;
  }
  const plan = data.plans.find((p) => p.project.id === props.params.project);
  const goal = data.objectives.find((g) => g.id === plan?.project.objective_id)?.title;
  return <ProjectPage plan={plan} goal={goal} goals={data.objectives} ctx={ctx} settings={data.settings} known={data.known} onClosed={nav.back} />;
}
