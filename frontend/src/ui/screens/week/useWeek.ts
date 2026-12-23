import { createContext, useContext, useMemo } from 'react';
import type { LocalDate } from '../../../core/types';
import { useApp, useQuery } from '../../app/store';
import { loadWeek, weekModel } from './data';
import type { WeekData, WeekModel } from './data';

interface ReadWeek {
  data: WeekData;
  model: WeekModel;
}

/**
 * The weeks the screen around has read and worked out, for everything drawn in it. On a long history working one out
 * takes a phone long enough to hold up the next tap or key, and each change has it all done again, so it's done once.
 */
export const WeeksRead = createContext<readonly ReadWeek[]>([]);

/** A week and its figures: the screen's own where it has read that week, and otherwise read here. Null until it's read. */
export function useWeek(week: LocalDate): ReadWeek | null {
  const { clock } = useApp();
  const held = useContext(WeeksRead).find((w) => w.data.week === week);
  const data = useQuery((sql, c) => (held ? Promise.resolve(null) : loadWeek(sql, c, week)), [week, !held]).data;
  const own = useMemo(() => (data ? { data, model: weekModel(data, clock) } : null), [data, clock]);
  return held ?? own;
}
