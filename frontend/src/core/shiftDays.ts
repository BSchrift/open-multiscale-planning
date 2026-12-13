// Shift days: when something takes whole days, the plan moves off them and the days stay free for the rest of their
// week. The days are kept on the week plan, as kept_free_days, which slotContext reads so that no suggestion puts work
// there. The list is one field, so two devices keeping days free offline keep only the later device's list, as with
// skipped_sessions; a lost day only lets suggestions back onto it.

import { weekDates } from './dates';
import type { PlanChange } from './plan';
import { getRecord, weekPlanId } from './records';
import type { Writer } from './records';
import type { LocalDate } from './types';

/**
 * Keeps days of a week free, or releases them. Dates outside the week are left out. Returns the reverse, for Undo,
 * which clears the field of a plan this made rather than deleting the plan.
 */
export async function keepDaysFree(w: Writer, week: LocalDate, dates: readonly LocalDate[], free: boolean): Promise<PlanChange> {
  const id = weekPlanId(week);
  const plan = await getRecord(w.sql, 'week_plan', id);
  const was = Array.isArray(plan?.kept_free_days) ? plan.kept_free_days : [];
  const kept = weekDates(week).filter((d) => (free ? was.includes(d) || dates.includes(d) : was.includes(d) && !dates.includes(d)));
  const kept_free_days = kept.length ? kept : null;
  if (!plan) {
    await w.create('week_plan', { week_start: week, kept_free_days }, id);
    return { writes: [{ type: 'week_plan', id, fields: { kept_free_days: null } }] };
  }
  return { writes: [{ type: 'week_plan', id, fields: await w.set('week_plan', id, { kept_free_days }) }] };
}
