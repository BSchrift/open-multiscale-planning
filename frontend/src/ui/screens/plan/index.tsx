// The Plan area: the Plan page, a project opened from it on phone, and planning ahead as a flow (full screen on phone).

import { AREAS } from '../../app/registry';
import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import { loadPlan } from './data';
import { PlanFlow } from './Flow';
import { PlanPage } from './PlanPage';
import '../goals/goals.css';
import './plan.css';
import './cards/cards.css';

export default function PlanScreen(props: ScreenProps) {
  const flow = props.presentation === 'flow';
  const { data } = useQuery((sql, clock) => loadPlan(sql, clock, flow), [flow]);
  // A project's page and a goal's own tasks', opened from here on phone and by a link from anywhere.
  if ((props.params.project || props.params.backlog) && !flow) {
    const Goals = AREAS.goals.Screen;
    return <Goals {...props} />;
  }
  if (!data) return null;
  return flow ? (
    <PlanFlow data={data} layout={props.layout} close={props.close} />
  ) : (
    <PlanPage data={data} params={props.params} />
  );
}
