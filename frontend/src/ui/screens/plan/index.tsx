// The Plan area: the Plan page and what its cards open; a project's page and a goal's own tasks', opened from there and by
// a link from anywhere; and planning ahead as a flow (full screen on phone).

import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import { GoalPages } from '../goals/pages';
import { loadPlan } from './data';
import { PlanFlow } from './Flow';
import { PlanPage } from './PlanPage';
import '../goals/goals.css';
import './plan.css';
import './cards/cards.css';

export default function PlanScreen(props: ScreenProps) {
  const { params } = props;
  if ((params.project || params.backlog) && props.presentation !== 'flow') return <GoalPages params={params} />;
  return <Planning {...props} />;
}

function Planning(props: ScreenProps) {
  const flow = props.presentation === 'flow';
  const { data } = useQuery((sql, clock) => loadPlan(sql, clock, flow), [flow], flow ? {} : { keep: 'plan' });
  if (!data) return null;
  return flow ? (
    <PlanFlow data={data} tour={!!props.params.tour} layout={props.layout} close={props.close} />
  ) : (
    <PlanPage data={data} params={props.params} />
  );
}
