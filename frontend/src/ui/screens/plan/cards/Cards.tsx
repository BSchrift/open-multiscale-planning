// PROTOTYPE: Plan as cards. The cards: the current plan's, then a goal's each, drawn one of three ways (?option=1, 2 or
// 3), with what has no goal, Add goal and Archived after them. A card opens its full view (Views.tsx).

import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate } from '../../../../core/dates';
import { useLargeText } from '../../../app/largeText';
import { Button } from '../../../components/ds/Button';
import { Fold } from '../../../components/ds/Fold';
import { Icon } from '../../../components/ds/Icon';
import { range } from '../model';
import type { StretchRow } from '../model';
import { plural } from '../Timeline';
import { Lanes, Months, NamedBars, Piece, Pieces, ThinBars } from './Bars';
import { futureText, needALook, NO_GOAL, PLAN, planOption, saidGoal, saidPlan, wrong } from './model';
import type { Count, GoalCard } from './model';
import { AddGoalOrPractice, Archived } from './parts';
import type { PlanModel } from './usePlan';
import { PlanMenu } from './Views';

interface CardsProps {
  plan: PlanModel;
  /** The card whose view is open beside them, on desktop. */
  current?: string | null;
  /** Whether a card's view is beside it rather than on a page of its own. */
  beside?: boolean;
  onOpen(key: string): void;
  onCadence(): void;
}

/** What's wrong and what's ahead, as "1 overdue · 2 future projects", each wrong thing in its colour. */
function Counts(props: { first?: string | false; counts: readonly Count[]; rest?: readonly (string | false | null | 0)[]; className?: string }) {
  const parts = [...(props.first ? [{ text: props.first, cls: 'quiet' }] : []), ...props.counts.map((c) => ({ text: c.text, cls: c.tone === 'red' ? 'latetext' : 'pcwarn' })), ...(props.rest ?? []).flatMap((text) => (text ? [{ text, cls: 'quiet' }] : []))];
  if (!parts.length) return null;
  return (
    <span className={`pccounts small ${props.className ?? ''}`}>
      {parts.map((p, i) => (
        <span key={p.text}>
          <span className={p.cls}>{p.text}</span>
          {i < parts.length - 1 && <span className="quiet">&nbsp;· </span>}
        </span>
      ))}
    </span>
  );
}

/** The button a card is. */
function CardButton(props: CardsProps & { id: string; label: string; className?: string; children: ReactNode }) {
  const on = props.current === props.id;
  return (
    <button type="button" className={`pcopen ${props.className ?? ''}`} aria-label={props.label} {...(props.beside ? { 'aria-expanded': on } : {})} onClick={() => props.onOpen(props.id)}>
      {props.children}
    </button>
  );
}

/** The current plan's card: the stretch's dates and week, its timeline, and what's wrong in it. */
function PlanCard(props: CardsProps) {
  const { plan } = props;
  const { st, on, cur, now, week, cta } = plan;
  const option = planOption();
  const large = useLargeText();
  const counts = wrong(now);
  const when = cur && week ? `Week ${week.week} of ${week.weeks}` : plan.cadence || plan.planned ? `Starts ${formatDate(plan.next.start)}` : plan.ever ? 'No stretch now' : 'No stretch yet';
  const label = `Current plan, ${when}${cur ? `, ${range(plan.shown ?? cur)}` : ''}. ${saidPlan(now)}`;
  // At the accessibility text sizes a lane has no room for its name, nor a bar for one.
  const drawing =
    option === 2 && !large ? (
      <Lanes st={st} on={on} cards={plan.cards} />
    ) : (
      <>
        <Months st={st} on={on} large={large} />
        {option === 3 && !large ? <NamedBars st={st} on={on} rows={now} /> : <ThinBars st={st} on={on} groups={plan.cards.map((c) => c.now)} />}
      </>
    );
  return (
    <section className={`card pccard pcplan${props.current === PLAN ? ' on' : ''}`} data-card={PLAN}>
      <CardButton {...props} id={PLAN} label={label}>
        <span className="pctop">
          <span className="pcname strong" data-name>
            Current plan
          </span>
          <span className="pcwhen small quiet">{when}</span>
        </span>
        <Icon name="chevron-right" size={16} />
        {now.length > 0 && <span className="pcdrawing">{drawing}</span>}
        {/* With no room for names on the bars, the ones that need a look are named under them. */}
        {option === 3 && large && counts.length > 0 ? (
          <span className="pcwronglist small">
            {needALook(now).map((r) => (
              <span key={r.plan.project.id}>
                {r.plan.project.title} <span className={r.st.tone === 'red' ? 'latetext' : 'pcwarn'}>{r.st.pill}</span>
              </span>
            ))}
          </span>
        ) : (
          <Counts counts={counts} rest={now.length ? [] : [cur && range(plan.shown ?? cur), 'No projects']} className="pcwrong" />
        )}
      </CardButton>
      {/* Open beside it, the view has the button. */}
      {cta && props.current !== PLAN && (
        <div className="pccta">
          <Button variant="primary" type="button" onClick={cta.run}>
            {cta.label}
          </Button>
        </div>
      )}
    </section>
  );
}

/** What a goal with no projects in the stretch says instead. */
function idle(plan: PlanModel, card: GoalCard): string {
  if (card.now.length) return '';
  const { notNow, asks } = plan.goalState(card.key);
  if (notNow) return `Not now until ${formatDate(card.goal!.not_now_until!)}`;
  if (asks) return 'Still a goal?';
  return card.practices.length ? plural(card.practices.length, 'practice') : card.future.length ? '' : 'Nothing active';
}

const future = (card: GoalCard) => card.future.length > 0 && futureText(card.future.length);

/** Option 1: the goal's name over its bars, on the plan's own scale. */
function ThinCard(props: CardsProps & { card: GoalCard }) {
  const { plan, card } = props;
  return (
    <CardButton {...props} id={card.key} label={`${card.title}. ${idle(plan, card)}${idle(plan, card) && '. '}${saidGoal(card)}`}>
      <span className="pctop">
        <span className="pcname strong" data-name>
          {card.title}
        </span>
        {/* On the name's line where they fit, and under it where they don't. */}
        <Counts counts={wrong(card.now)} rest={[idle(plan, card), future(card)]} />
      </span>
      <Icon name="chevron-right" size={16} />
      {card.now.length > 0 && <ThinBars st={plan.st} on={plan.on} groups={[card.now]} />}
    </CardButton>
  );
}

/** A project in a peek: its name, and its status, or when it ends. */
function PeekLine({ row, later }: { row: StretchRow; later?: boolean }) {
  const { project } = row.plan;
  const bad = row.st.tone === 'red' || row.st.tone === 'amber';
  return (
    <li>
      <Piece row={row} later={!!later} />
      <span className="grow">{project.title}</span>
      <span className={row.st.tone === 'red' ? 'latetext' : bad ? 'pcwarn' : 'quiet'}>
        {later ? (row.st.pill === 'Not started' ? `Starts ${formatDate(project.start)}` : `Ends ${formatDate(project.end)}`) : bad || row.st.pill === 'Paused' ? row.st.pill : formatDate(project.end)}
      </span>
    </li>
  );
}

/** Option 2: a slim row, whose small triangle, as Archived's, opens a line a project in place. */
function SlimCard(props: CardsProps & { card: GoalCard }) {
  const { plan, card } = props;
  const counts = wrong(card.now);
  const [peek, setPeek] = useState(false);
  const id = useId();
  const any = card.now.length + card.future.length > 0;
  return (
    <>
      <div className={`pcslim${any ? '' : ' bare'}`}>
        {any && <button type="button" className="pcpeek" aria-expanded={peek} aria-controls={id} aria-label={`Projects in ${card.title}`} onClick={() => setPeek(!peek)} />}
        <CardButton {...props} id={card.key} label={`${card.title}. ${idle(plan, card)}${idle(plan, card) && '. '}${saidGoal(card)}`}>
          <span className="pcname strong" data-name>
            {card.title}
          </span>
          {/* How many only where nothing is wrong, so it's one line: the lanes and the peek have the rest. */}
          <Counts counts={counts} first={!counts.length && card.now.length > 0 && plural(card.now.length, 'project')} rest={[idle(plan, card), future(card)]} />
          <Icon name="chevron-right" size={16} />
        </CardButton>
      </div>
      <Fold open={peek} id={id}>
        <ul className="pcpeeked small">
          {card.now.map((row) => (
            <PeekLine key={row.plan.project.id} row={row} />
          ))}
          {card.future.map((row) => (
            <PeekLine key={row.plan.project.id} row={row} later />
          ))}
        </ul>
      </Fold>
    </>
  );
}

/** Option 3: a small tile, with a piece a project. */
function Tile(props: CardsProps & { card: GoalCard }) {
  const { plan, card } = props;
  const counts = wrong(card.now);
  return (
    <CardButton {...props} id={card.key} label={`${card.title}. ${idle(plan, card)}${idle(plan, card) && '. '}${saidGoal(card)}`}>
      <span className="pcname strong" data-name>
        {card.title}
      </span>
      {card.now.length > 0 && <Pieces rows={card.now} />}
      <Counts counts={plan.phone ? counts.slice(0, 1) : counts} rest={[!counts.length && !card.future.length && card.now.length > 0 && plural(card.now.length, 'project'), idle(plan, card), future(card)]} />
      <Icon name="chevron-right" size={16} />
    </CardButton>
  );
}

const DRAWN = { 1: ThinCard, 2: SlimCard, 3: Tile };

export function Cards(props: CardsProps) {
  const { plan } = props;
  const option = planOption();
  const large = useLargeText();
  const Drawn = DRAWN[option];
  return (
    <div className={`pccards o${option}${large ? ' pcbig' : ''}`}>
      <div className="plantitle">
        <h1>Plan</h1>
        <PlanMenu plan={plan} onCadence={props.onCadence} />
      </div>
      <PlanCard {...props} />
      <div className="pcgoals">
        {plan.cards.map((card) => (
          <section key={card.key} className={`card pccard${props.current === card.key ? ' on' : ''}`} data-card={card.key}>
            <Drawn {...props} card={card} />
          </section>
        ))}
      </div>
      <AddGoalOrPractice data={plan.data} loose={plan.cards.some((c) => c.key === NO_GOAL)} />
      <Archived data={plan.data} ctx={plan.ctx} />
    </div>
  );
}
