// Week's one list of page actions: desktop's PageHead shows Shift days and the week's plan as buttons and the rest under
// More, and the phone's View and week menu lists them all, in the same order, Reset… last after a separator.

import type { PageAction } from '../../components/ds/PageHead';

export function weekPageActions(o: {
  /** This week, planned or not, while nothing is being placed: desktop only, as phone's strip has its own. */
  shift?: { open: boolean; run(): void };
  /** The week's own way into planning: Change this week's plan, or on desktop Start planning while the card to plan doesn't offer it. */
  plan?: { label: string; run(): void };
  analytics?: { label: string; run(): void };
  /** Plan next week, from this week. */
  next?(): void;
  reset?: { label: string; run(): void };
}): PageAction[] {
  return [
    ...(o.shift ? [{ id: 'week.shift', label: 'Shift days', run: o.shift.run, expanded: o.shift.open }] : []),
    ...(o.plan ? [{ id: 'week.plan', label: o.plan.label, run: o.plan.run }] : []),
    ...(o.analytics ? [{ id: 'week.analytics', label: o.analytics.label, run: o.analytics.run, menu: true }] : []),
    ...(o.next ? [{ id: 'week.next', label: 'Plan next week', run: o.next, menu: true }] : []),
    ...(o.reset ? [{ id: 'week.reset', label: o.reset.label, run: o.reset.run, apart: true }] : []),
  ];
}
