// Goals: the goal hierarchy, or one project's page with params { project: id }, which other areas can link to.
// params { show: id } opens a practice or goal on the hierarchy, and { backlog: goal id } is a goal's backlog page. On
// desktop a project and a backlog open in place on the hierarchy instead, so a project only ever shows one way there.

import { useMemo } from 'react';
import type { PlanContext } from '../../../core/plan';
import { useDrawnMark } from '../../app/drawn';
import { useNav } from '../../app/nav';
import type { ScreenProps } from '../../app/registry';
import { useApp, useQuery, useToday } from '../../app/store';
import { backlogId } from '../../../core/backlog';
import { BacklogPage } from './BacklogView';
import { loadGoals } from './data';
import { GoalsPage } from './GoalsPage';
import { ProjectPage } from './ProjectView';
import './goals.css';

export default function Screen(props: ScreenProps) {
  const { clock, layout } = useApp();
  const nav = useNav();
  const day = useToday();
  const page = layout === 'phone' && !!(props.params.project || props.params.backlog);
  const { data } = useQuery((sql, c) => loadGoals(sql, c, page), [day, page]);
  const ctx = useMemo<PlanContext | null>(() => (data ? { settings: data.settings, clock, away: data.away } : null), [data, clock]);
  // The hierarchy's, not a project's page, which Plan's tab can show too.
  useDrawnMark('goals', !!ctx && !page);
  if (!data || !ctx) return null;

  if (!page) return <GoalsPage data={data} ctx={ctx} show={props.params.project ?? props.params.show} backlog={props.params.backlog} />;
  const goalId = props.params.backlog;
  if (goalId) {
    const plan = data.backlogs.find((b) => b.project.id === backlogId(goalId));
    return <BacklogPage goal={data.objectives.find((g) => g.id === goalId)} plan={plan} touches={data.touches} settings={data.settings} known={data.known} />;
  }
  const id = props.params.project;
  if (id) {
    const plan = data.plans.find((p) => p.project.id === id);
    const goal = data.objectives.find((g) => g.id === plan?.project.objective_id)?.title;
    return <ProjectPage plan={plan} goal={goal} goals={data.objectives} ctx={ctx} settings={data.settings} known={data.known} onClosed={nav.back} />;
  }
  return null;
}
