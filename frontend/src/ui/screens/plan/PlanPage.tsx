// The Plan page: the current plan's card, with its projects on one timeline, then a card a goal (cards/Cards.tsx). A card
// opens in full (cards/Views.tsx): as a page on phone, which with ?option=1 grows out of its card; and on desktop beside
// the cards with ?option=1 and 2, and as a page with 3.

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDrawnMark } from '../../app/drawn';
import { growFrom, shrinkInto } from '../../app/grow';
import { ms, still } from '../../app/motion';
import { PaneShown, useNav } from '../../app/nav';
import type { RouteParams } from '../../app/registry';
import { useOpenPractice } from '../../components/blocks/BlockName';
import { Cards } from './cards/Cards';
import { NO_GOAL, PLAN, planOption } from './cards/model';
import { usePlan } from './cards/usePlan';
import type { PlanModel } from './cards/usePlan';
import { GoalView, PlanView } from './cards/Views';
import type { PlanData } from './data';

export function Diamond(props: { cls: string; phone: boolean }) {
  return props.phone ? (
    <span className={`msdia ${props.cls}`.trim()} aria-hidden="true" />
  ) : (
    <span className="pkey" aria-hidden="true">
      <span className={`pdot ${props.cls}`.trim()} />
    </span>
  );
}

const buttonOf = (key: string, within: ParentNode | null) => within?.querySelector<HTMLElement>(`[data-card="${CSS.escape(key)}"] .pcopen`);

/** What a card opens: the current plan, or a goal. */
function Opened(props: { plan: PlanModel; id: string; panel?: boolean; focus?: boolean; cadence?: boolean; onClose?: () => void; onGone(): void }) {
  const { plan, id } = props;
  if (id === PLAN) return <PlanView {...props} />;
  const card = plan.cards.find((c) => c.key === id);
  return card ? <GoalView {...props} card={card} /> : <p className="quiet">This goal is no longer active.</p>;
}

/** The cards on a page of their own. Back from a card's page, focus goes to the card again. */
function CardsPage(props: { plan: PlanModel }) {
  const nav = useNav();
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef<string | null>(null);
  const shown = useContext(PaneShown);
  useEffect(() => {
    if (!shown || !opened.current) return;
    buttonOf(opened.current, box.current)?.focus({ preventScroll: true });
    opened.current = null;
  }, [shown]);
  const open = (key: string, more: RouteParams = {}) => {
    opened.current = key;
    const title = key === PLAN ? 'Current plan' : (props.plan.cards.find((c) => c.key === key)?.title ?? '');
    nav.go('plan', { ...(key === PLAN ? { view: PLAN } : { goal: key }), title, ...(planOption() === 1 ? { card: key } : {}), ...more });
  };
  return (
    <div ref={box} className={props.plan.phone ? 'planpage' : 'planpage wide'}>
      <Cards plan={props.plan} onOpen={(key) => open(key)} onCadence={() => open(PLAN, { cadence: 'edit' })} />
    </div>
  );
}

/** A still copy of what a panel showed, where it was, for it to leave by. */
function copyOf(panel: HTMLElement): HTMLElement {
  const copy = panel.cloneNode(true) as HTMLElement;
  for (const el of copy.querySelectorAll('[id], [name]')) {
    el.removeAttribute('id');
    el.removeAttribute('name');
  }
  for (const name of ['role', 'aria-label', 'tabindex']) copy.removeAttribute(name);
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  copy.dataset.scrolled = String(panel.scrollTop);
  panel.parentElement!.append(copy);
  copy.scrollTop = panel.scrollTop;
  return copy;
}

/**
 * Desktop: the cards with one open beside them. With thin bars nothing is open to begin with: a card's view grows out of
 * it over the timeline, the cards' names staying beside it, and closes back into it. With a lane a goal the current plan
 * is open from the start, and another card's view slides in from the side of the list it's on.
 */
function Beside(props: { plan: PlanModel; start: string | null; cadence?: boolean }) {
  const { plan } = props;
  const grows = planOption() === 1;
  const [open, setOpen] = useState(props.start ?? (grows ? null : PLAN));
  const [cadence, setCadence] = useState(!!props.cadence);
  // The cards give up the room under the view once it has grown over it.
  const [settled, setSettled] = useState(open !== null);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const turn = useRef<{ from: string | null; copy: HTMLElement | null } | null>(null);
  const pressed = useRef(false);
  const order = [PLAN, ...plan.cards.map((c) => c.key)];
  const cardOf = (key: string | null) => (key ? box.current!.querySelector<HTMLElement>(`[data-card="${CSS.escape(key)}"]`) : null);

  const show = (to: string | null, editing = false) => {
    if (to === open && !editing) return;
    turn.current?.copy?.remove();
    turn.current = { from: open, copy: panel.current && !still() ? copyOf(panel.current) : null };
    pressed.current = true;
    setCadence(editing);
    if (!to || !open) setSettled(false);
    setOpen(to);
  };
  useLayoutEffect(() => {
    const { from, copy } = turn.current ?? { from: null, copy: null };
    if (!turn.current) return;
    if (!open) buttonOf(from ?? '', box.current)?.focus({ preventScroll: true });
    if (still()) {
      setSettled(open !== null);
      return;
    }
    let moves: (Animation | null)[];
    if (grows) {
      moves = [open ? growFrom(panel.current!, cardOf(open)) : copy && shrinkInto(copy, cardOf(from))];
      // Under the view growing over it, and dimmed, so the one's edge shows on the other.
      if (open && copy) {
        copy.style.zIndex = '0';
        copy.animate([{ filter: 'none' }, { filter: 'brightness(0.86)' }], { duration: ms('--dur-fast'), fill: 'both' });
      }
    } else {
      const down = order.indexOf(open ?? PLAN) > order.indexOf(from ?? PLAN) ? 1 : -1;
      const how = { duration: ms('--dur-slow'), easing: getComputedStyle(document.documentElement).getPropertyValue('--ease'), fill: 'both' as const };
      moves = [
        panel.current?.animate?.([{ transform: `translateY(${down * 100}%)` }, { transform: 'none' }], { ...how, fill: 'none' }) ?? null,
        copy?.animate?.([{ transform: 'none' }, { transform: `translateY(${down * -100}%)` }], how) ?? null,
      ];
    }
    const mine = turn.current;
    void Promise.allSettled(moves.map((m) => m?.finished)).then(() => {
      copy?.remove();
      if (turn.current === mine && open) setSettled(true);
    });
  }, [open]);

  const close = grows ? () => show(null) : undefined;
  return (
    <div
      ref={box}
      className={`planpage wide pcbeside o${planOption()}${open ? ' open' : ''}${open && settled ? ' opened' : ''}`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || !close || !open || !panel.current?.contains(e.target as Node)) return;
        close();
      }}
    >
      {/* Before the cards on the page but after them in it: it's placed beside them, and stays as they scroll. */}
      <Cards plan={plan} current={open} beside onOpen={(key) => (grows && key === open ? show(null) : show(key))} onCadence={() => show(PLAN, true)} />
      <div className="pcslot">
        {open && (
          <div key={`${open}${cadence ? ':cadence' : ''}`} ref={panel} className="pcpanel" role="region" aria-label={open === PLAN ? 'Current plan' : (plan.cards.find((c) => c.key === open)?.title ?? 'Goal')}>
            <Opened plan={plan} id={open} panel focus={pressed.current} cadence={cadence} {...(close ? { onClose: close } : {})} onGone={() => show(grows ? null : PLAN)} />
          </div>
        )}
      </div>
    </div>
  );
}

export function PlanPage(props: { data: PlanData; params: RouteParams }) {
  const { params } = props;
  const plan = usePlan(props.data);
  const nav = useNav();
  const openPractice = useOpenPractice();
  // Drawn once this week and the stretch's planning, each read on its own, are in.
  useDrawnMark('plan', plan.loaded);
  // A link to a practice, such as from what an Inbox item became, opens it over its goal.
  const practice = props.data.practices.find((p) => p.id === params.show && p.state !== 'ended');
  useEffect(() => {
    if (practice) openPractice({ practice: practice.id });
  }, [params.show]);
  const home = practice && (plan.cards.find((c) => c.practices.includes(practice))?.key ?? NO_GOAL);
  const id = params.view || params.cadence ? PLAN : (params.goal ?? home ?? params.show ?? null);
  const cadence = !!params.cadence;
  if (!plan.phone && planOption() !== 3) return <Beside plan={plan} start={id} cadence={cadence} />;
  if (!id) return <CardsPage plan={plan} />;
  // Whole from the first, so nothing in it moves down as it opens.
  if (!plan.loaded) return null;
  return (
    <div className={`planpage pcpage o${planOption()}${plan.phone ? '' : ' wide'}`}>
      <Opened plan={plan} id={id} focus cadence={cadence} onGone={nav.back} />
    </div>
  );
}
