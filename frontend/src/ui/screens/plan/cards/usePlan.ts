// What the Plan page and each opened view read of the plan: the stretch, where planning stands, this week, and every
// goal's projects.

import { useMemo } from 'react';
import { addDays, addMonths, localDate, thisWeek } from '../../../../core/dates';
import { cadenceBefore, planningOpens } from '../../../../core/plan';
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
import { goalCards, isActive, NO_GOAL } from './model';
import type { GoalCard } from './model';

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
  const pw = useQuery((sql, c) => loadPlanWeek(sql, c), [thisWeek(clock)], { keep: `plan-week ${thisWeek(clock)}` }).data;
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
  const homes = useMemo(() => goalCards(data, rows, st), [data, rows, st]);
  // What has no goal has a card only while there's something in it.
  const cards = homes.filter((c) => c.goal || isActive(c));

  /** Where a goal stands with nothing active under it: not now, until a date, or asked about. */
  const goalState = (card: GoalCard) => {
    const { goal } = card;
    if (!goal || isActive(card)) return { notNow: false, asks: false };
    const notNow = goal.state === 'not_now' && !!goal.not_now_until && goal.not_now_until > on;
    // Asked once a Not now runs out, or when nothing under the goal has changed for a cadence.
    const changed = data.changed[goal.id];
    const quiet = changed !== undefined && localDate(changed, clock.zone()) <= cadenceBefore(settings, on);
    return { notNow, asks: !notNow && (goal.state === 'not_now' || quiet) };
  };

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
    open,
    /** Every project in the current plan, goal by goal. */
    now: cards.flatMap((c) => c.now),
    cards,
    /** A goal's own card, or what has no goal, with or without anything in it. Nothing for a goal dropped or deleted. */
    cardOf: (key: string) => homes.find((c) => c.key === key),
    /** Where a practice is. */
    homeOf: (practice: string) => homes.find((c) => c.practices.some((p) => p.id === practice))?.key ?? NO_GOAL,
    goalState,
  };
}

export type PlanModel = ReturnType<typeof usePlan>;
