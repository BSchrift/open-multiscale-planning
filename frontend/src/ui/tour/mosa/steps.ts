// Which of her moves goes with each step. The first is for the card under the lit part, with her between them on the card.
// The second is for the card over it, with her on the lit part, or on the card where the lit part is too small to stand on.

import type { StepId } from '../tours';
import type { MoveName } from './moves';

export const STEPS: Record<StepId | 'skip', MoveName | readonly [under: MoveName, over: MoveName]> = {
  // The first week.
  'mind-add': 'hook',
  'week-steps': 'listen',
  'inbox-process': ['bat', 'wash'],
  'process-time': 'roll',
  'process-where': 'wash',
  'process-kinds': 'listen',
  'process-week': 'pounce',
  'pick-list': 'listen',
  'week-room': ['bat', 'knead'],
  'week-fit': 'push',
  'hours-calendar': ['hook', 'wash'],
  'hours-free': 'knead',
  'schedule-block': ['bat', 'roll'],
  'schedule-place': 'pounce',
  'schedule-other': 'wash',
  'schedule-remove': 'push',
  'review-unscheduled': ['hook', 'listen'],
  'review-week': 'push',
  // Around the app.
  'today-now': 'dot',
  capture: ['bat', 'listen'],
  'inbox-list': 'box',
  'plan-cards': ['hook', 'listen'],
  'oneoffs-list': ['bat', 'wash'],
  'more-search': 'stretch',
  // The first stretch.
  'stretch-dates': 'listen',
  'stretch-goals': 'push',
  'stretch-practices': 'roll',
  'stretch-fit': 'push',
  'stretch-project': ['hook', 'wash'],
  'stretch-milestone': ['bat', 'pounce'],
  'stretch-finish': 'stretch',
  skip: 'blink',
};

export function moveFor(id: StepId | 'skip', on: 'gap' | 'lit' | 'card'): MoveName {
  const its = STEPS[id];
  return typeof its === 'string' ? its : its[on === 'gap' ? 0 : 1];
}
