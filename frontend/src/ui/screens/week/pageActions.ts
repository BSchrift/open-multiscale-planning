// Week's one list of page actions (week-04 B): desktop's PageHead shows the first two as buttons and the rest under More,
// and the phone's View and week menu lists them all, in the same order, Reset… last after a separator.

import type { PageAction } from '../../components/ds/PageHead';

export function weekPageActions(o: {
  /** This week, planned or not, while nothing is being placed: desktop only, as phone's strip has its own. */
  shift?: { open: boolean; run(): void };
  /** This week, once planned: changes on Schedule. */
  change?: () => void;
  start?: { label: 'Start planning' | 'Plan next week'; run(): void };
  analytics?: { label: string; run(): void };
  reset?: { label: string; run(): void };
}): PageAction[] {
  return [
    ...(o.shift ? [{ id: 'week.shift', label: 'Shift days', run: o.shift.run, expanded: o.shift.open }] : []),
    ...(o.change ? [{ id: 'week.change', label: "Change this week's plan", run: o.change }] : []),
    ...(o.start ? [{ id: 'week.next', label: o.start.label, run: o.start.run }] : []),
    ...(o.analytics ? [{ id: 'week.analytics', label: o.analytics.label, run: o.analytics.run }] : []),
    ...(o.reset ? [{ id: 'week.reset', label: o.reset.label, run: o.reset.run, danger: true }] : []),
  ];
}
