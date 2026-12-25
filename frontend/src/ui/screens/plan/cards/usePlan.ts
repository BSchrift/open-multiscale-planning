// PROTOTYPE: Plan as cards. What the page and each opened view read of the plan: the stretch, where planning stands, this
// week, and every goal's projects.

import { useMemo } from 'react';
import { addDays, addMonths, thisWeek } from '../../../../core/dates';
import { planningOpens } from '../../../../core/plan';
import { updateSettings } from '../../../../core/records';
import type { Fields } from '../../../../core/types';
import { useNav } from '../../../app/nav';
import { useApp, useMutation, useQuery, useToday } from '../../../app/store';
import type { MenuEntry } from '../../../components/Menu';
import { usePlanningActions } from '../../../components/planning/usePlanning';
import { useStretchPlanning } from '../../../components/planning/useStretchPlanning';
import { loadPlanWeek } from '../data';
import type { PlanData } from '../data';
import { adoptProgress, beginFlow, readFlow, usePlanFlow, withProgress } from '../flowState';
import { firstStretch, planContext, stretchCounts, stretchRows, stretchWeek, weekOnPlan, whereNow } from '../model';
import { goalCards } from './model';
import { useGoalState } from './parts';

export function usePlan(data: PlanData) {
  const { settings } = data;
  const { clock, layout } = useApp();
  const nav = useNav();
  const on = useToday();
  // Planning begun on another device counts as under way here too.
  const flow = withProgress(usePlanFlow(), settings, on);
  const where = whereNow(settings, on, flow);
  const save = useMutation((w, fields: Fields<'settings'>) => updateSettings(w, fields));
  const planning = useStretchPlanning();
  const act = usePlanningActions();
  const ctx = useMemo(() => planContext(data, clock, false), [data, clock]);
  const pw = useQuery((sql, c) => loadPlanWeek(sql, c), [thisWeek(clock)]).data;
  const wk = useMemo(() => (pw ? weekOnPlan(pw, data, ctx) : null), [pw, data, ctx]);

  // Planning resumes where it was, here or on another device, or begins at its first step. A plan that's due gets a
  // planning block from now, as every Start does.
  const open = () => {
    adoptProgress(settings, on);
    if (!readFlow().begun) beginFlow();
    if (planning.due) void act.start(planning.due);
    else nav.openFlow('plan');
  };
  // A first stretch asks how often first: the flow starts on that question, from a cadence of quarters from tomorrow.
  const startCadence = async () => {
    if ((await save.run({ plan_cadence: { every: 1, unit: 'quarters', anchor: addDays(on, 1) } })) === undefined) return;
    beginFlow({ restart: false });
    nav.openFlow('plan');
  };

  const cadence = !!settings.plan_cadence;
  const { cur, next, planned, firstPlan } = where;
  const ever = !!settings.plan_stretch.last_planned;
  const lastWeek = !!cur && on >= planningOpens(cur);
  // At most one button, by where planning stands; never "first" to someone who has planned before.
  const cta: { label: string; run(): void } | null = flow.begun
    ? { label: 'Keep planning the stretch', run: open }
    : !cur && !cadence && !ever
      ? { label: 'Plan your first stretch', run: () => void startCadence() }
      : planned
        ? null
        : !cur
          ? { label: ever ? 'Plan the next stretch' : 'Plan your first stretch', run: open }
          : firstPlan
            ? { label: 'Plan your first stretch', run: open }
            : lastWeek
              ? { label: 'Plan the next stretch', run: open }
              : null;
  const entries: MenuEntry[] = [
    ...(!cur && !cadence && !ever && !flow.begun ? [{ id: 'plain', label: 'Plan without a cadence' }] : []),
    ...(cadence || cur || ever ? [{ id: 'cadence', label: 'Change planning cadence' }] : []),
    ...(cur && !cta && !planned && !lastWeek ? [{ id: 'early', label: 'Plan the next stretch early' }] : []),
  ];

  // With no stretch, projects show over the months a new one would take.
  const st = useMemo(() => cur ?? { start: on, end: addMonths(on, 3) }, [cur?.start, cur?.end, on]);
  const rows = useMemo(() => stretchRows(data, st, ctx), [data, st, ctx]);
  const cards = useMemo(() => goalCards(data, rows, st), [data, rows, st]);
  const goalState = useGoalState(data, ctx);
  return {
    data,
    on,
    ctx,
    phone: layout === 'phone',
    wk,
    /** The stretch the timelines are drawn over. */
    st,
    cur,
    next,
    planned,
    cadence,
    ever,
    lastWeek,
    /** The dates shown: a first plan's run from the day it began. */
    shown: cur && firstPlan ? firstStretch(settings, cur, on, flow) : cur,
    week: cur && stretchWeek(cur, on),
    counts: cur && stretchCounts(data, cur, ctx),
    /** 'Planning: Sat Dec 26, 9am', once planning has a time. */
    at: planning.at,
    loaded: !!pw && planning.loaded,
    cta,
    entries,
    /** Starts or resumes planning. */
    plan: open,
    /** Every project in the current plan, goal by goal. */
    now: cards.flatMap((c) => c.now),
    cards,
    goalState: (key: string) => {
      const card = cards.find((c) => c.key === key);
      return card?.goal ? goalState(card.goal, card.now.length + card.future.length + card.practices.length > 0) : { notNow: false, asks: false };
    },
  };
}

export type PlanModel = ReturnType<typeof usePlan>;
