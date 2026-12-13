// The Plan area: the Plan page, and planning ahead as a flow (full screen on phone).

import type { ScreenProps } from '../../app/registry';
import { useQuery } from '../../app/store';
import { loadPlan } from './data';
import { PlanFlow } from './Flow';
import { PlanPage } from './PlanPage';
import './plan.css';

export default function PlanScreen(props: ScreenProps) {
  const flow = props.presentation === 'flow';
  const { data } = useQuery((sql, clock) => loadPlan(sql, clock, flow), [flow]);
  if (!data) return null;
  return flow ? (
    <PlanFlow data={data} layout={props.layout} close={props.close} />
  ) : (
    <PlanPage data={data} layout={props.layout} params={props.params} />
  );
}
