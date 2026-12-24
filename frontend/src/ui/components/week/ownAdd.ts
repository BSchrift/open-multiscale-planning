// Says when the person here adds something to a week, so planning's week-fit ring can show that add and no other change:
// not one a sync brings, an Undo or what the app fills in on its own (screens/planning/WeekFit.tsx).

import type { LocalDate } from '../../../core/types';

const hearing = new Set<(week: LocalDate) => void>();

/** Called once the add is saved, by what the person pressed: once for however many it added. */
export const addedToWeek = (week: LocalDate): void => hearing.forEach((hear) => hear(week));

/** Calls back with the week of each add. Returns what stops it. */
export function onAddedToWeek(hear: (week: LocalDate) => void): () => void {
  hearing.add(hear);
  return () => void hearing.delete(hear);
}
