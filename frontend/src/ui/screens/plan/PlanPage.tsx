// The Plan page: the current plan's card, with its projects on one timeline, then a card a goal (cards/Cards.tsx). A card
// opens in full on a page of its own (cards/Views.tsx), with params { show }: the current plan, or a goal by its id, or
// what has no goal. A practice's id opens its popup over its goal.

import { useContext, useEffect, useRef } from 'react';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import { PaneShown, useNav } from '../../app/nav';
import type { RouteParams } from '../../app/registry';
import { useOpenPractice } from '../../components/blocks/BlockName';
import { useFocusLanding } from '../../components/useFocusLanding';
import { Cards } from './cards/Cards';
import { PLAN } from './cards/model';
import { usePlan } from './cards/usePlan';
import type { PlanModel } from './cards/usePlan';
import { GoalView, PlanView } from './cards/Views';
import type { PlanData } from './data';

const pageClass = (plan: PlanModel) => (plan.phone ? 'planpage' : 'planpage wide');

/**
 * The cards. Back from what one opened, focus goes to what was pressed: a goal, a project's bar, its name on its goal's
 * card or in Archived. Gone from there, as a project marked done on its page has, it goes to another of those that opens
 * the same, or to Archived.
 */
function CardsPage(props: { plan: PlanModel }) {
  const { plan } = props;
  const nav = useNav();
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef<string | null>(null);
  const shown = useContext(PaneShown);
  const land = useFocusLanding();
  const pressed = useRef<HTMLElement | null>(null);
  const placeOf = (key: string) => {
    if (pressed.current?.isConnected) return pressed.current;
    const id = CSS.escape(key);
    return box.current?.querySelector<HTMLElement>(`[data-card="${id}"] .pcopen, .pcgoals [data-project="${id}"]`) ?? box.current?.querySelector<HTMLElement>('.archived .seclabel');
  };
  useEffect(() => {
    const key = opened.current;
    if (!shown || !key) return;
    opened.current = null;
    // Its goal deleted, focus is on the toast's Undo.
    if (document.activeElement?.closest('.toast')) return;
    placeOf(key)?.focus({ preventScroll: true });
    // It's still here as the page shows, and goes, or moves, once the page has read what changed on what it opened.
    land(() => (placeOf(key) === document.activeElement ? null : placeOf(key)));
  }, [shown]);
  const open = (key: string, more: RouteParams = {}) => {
    opened.current = key;
    nav.go('plan', { show: key, ...more });
  };
  const openProject = (id: string) => {
    opened.current = id;
    nav.go('plan', { project: id });
  };
  return (
    <div ref={box} className={pageClass(plan)} onClickCapture={(event) => (pressed.current = (event.target as Element).closest('button'))}>
      <Cards plan={plan} onOpen={open} onProject={openProject} onCadence={() => open(PLAN, { cadence: 'edit' })} />
    </div>
  );
}

/** What a card opens. It names its page, which back says on a page opened from it. */
function Opened(props: { plan: PlanModel; show: string; params: RouteParams }) {
  const { plan, show, params } = props;
  const nav = useNav();
  const card = show === PLAN ? undefined : plan.cardOf(show);
  const title = show === PLAN ? 'Current plan' : card?.title;
  useEffect(() => {
    if (title) nav.nameRoute(params, title);
  }, [title]);
  return (
    <div className={pageClass(plan)}>
      {show === PLAN ? <PlanView plan={plan} cadence={!!params.cadence} /> : card ? <GoalView plan={plan} card={card} onGone={nav.back} /> : <p className="quiet">This goal is no longer active.</p>}
    </div>
  );
}

export function PlanPage(props: { data: PlanData; params: RouteParams }) {
  const { data, params } = props;
  const plan = usePlan(data);
  const openPractice = useOpenPractice();
  // Drawn once this week and the stretch's planning, each read on its own, are in.
  useDrawn('nav.plan', plan.loaded);
  useDrawnMark('plan', plan.loaded);
  // A practice's goal, which its popup can change, and which stays once it's dropped.
  const home = useRef<string | null>(null);
  const practice = data.practices.find((p) => p.id === params.show && p.state !== 'ended');
  if (practice) home.current = plan.homeOf(practice.id);
  useEffect(() => {
    if (practice) openPractice({ practice: practice.id });
  }, [params.show]);
  const show = params.cadence ? PLAN : (home.current ?? params.show);
  if (!show) return <CardsPage plan={plan} />;
  // Whole from the first, so nothing in it moves down as it opens.
  return plan.loaded ? <Opened plan={plan} show={show} params={params} /> : null;
}
