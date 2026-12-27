// Plan's cards: the current plan's, with every project in it as a named bar, then a small one a goal and one for what has
// no goal, with Add goal and Archived after them. Each is one button, which opens it in full (Views.tsx), and on the
// current plan's each bar is one too, which opens its project.

import { Fragment } from 'react';
import { formatDate } from '../../../../core/dates';
import { plural } from '../../../../core/words';
import { useLargeText } from '../../../app/largeText';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';
import { range } from '../model';
import { Months, ThinBars } from './Bars';
import { futureText, needALook, NO_GOAL, PLAN, saidPlan, wrong } from './model';
import type { GoalCard } from './model';
import { NamedBars } from './NamedBars';
import { AddGoalOrPractice, Archived } from './parts';
import type { PlanModel } from './usePlan';
import { PlanMenu } from './Views';

interface CardsProps {
  plan: PlanModel;
  onOpen(key: string): void;
  onProject(id: string): void;
  onCadence(): void;
}

/** The current plan's card: the stretch's week, a bar a project, and what needs a look. */
function PlanCard({ plan, onOpen, onProject }: CardsProps) {
  const { st, on, cur, now, week, cta } = plan;
  const large = useLargeText();
  const when = cur && week ? `Week ${week.week} of ${week.weeks}` : plan.cadence || plan.planned ? `Starts ${formatDate(plan.next.start)}` : plan.ever ? 'No stretch now' : 'No stretch yet';
  const dates = cur && range(plan.shown ?? cur);
  const open = () => onOpen(PLAN);
  // Its button lies over the whole card, and under its bars and the control for cut names. What's drawn is outside it, so the words on
  // it are the start of its name, which goes on to say what's drawn (WCAG 2.5.3 Label in Name).
  return (
    <section className={`card pccard${now.length ? ' pcnamed' : ''}`} data-card={PLAN}>
      <button type="button" className="pcopen" aria-label={`Current plan, ${when}${dates ? `, ${dates}` : ''}. ${saidPlan(now)}`} onClick={open}>
        <span className="pctop">
          <span className="pcname strong">Current plan</span> <span className="pcwhen small quiet">{when}</span>
        </span>{' '}
        <Icon name="chevron-right" size={16} />
        {!now.length && <span className="small quiet">{[dates, 'No projects'].filter(Boolean).join(' · ')}</span>}
      </button>
      {/* At the accessibility text sizes a bar has no room for a name, so the projects that need a look are named under them. */}
      {large && now.length > 0 && (
        <div className="pcdrawing" aria-hidden="true">
          <Months st={st} on={on} large />
          <ThinBars st={st} on={on} groups={plan.cards.map((c) => c.now)} />
          <span className="pcwrong small">
            {needALook(now).map((r) => (
              <span key={r.plan.project.id}>
                {r.plan.project.title} <span className={r.st.tone === 'red' ? 'latetext' : 'pcwarn'}>{r.st.pill}</span>
              </span>
            ))}
          </span>
        </div>
      )}
      {!large && now.length > 0 && <NamedBars rows={now} st={st} on={on} phone={plan.phone} onProject={onProject} />}
      {cta && (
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
  const { notNow, asks } = plan.goalState(card);
  if (notNow) return `Not now until ${formatDate(card.goal!.not_now_until!)}`;
  if (asks) return 'Still a goal?';
  return card.practices.length ? plural(card.practices.length, 'practice') : card.future.length ? '' : 'Nothing active';
}

/** A goal's card, in words alone: its name, what's wrong, or how many projects where nothing is, and what's ahead. */
function GoalTile(props: { plan: PlanModel; card: GoalCard; onOpen(): void }) {
  const { plan, card } = props;
  const counts = wrong(card.now);
  const lines = [!counts.length && card.now.length > 0 && plural(card.now.length, 'project'), idle(plan, card), card.future.length > 0 && futureText(card.future.length)].filter((line) => !!line) as string[];
  return (
    <button type="button" className="pcopen" aria-label={[card.title, counts.map((c) => c.text).join(', '), ...lines].filter(Boolean).join('. ')} onClick={props.onOpen}>
      {/* Spaces between what stands apart, so a name's words are the ones shown. */}
      <span className="pcname strong">{card.title}</span>{' '}
      <span className="pcwords small quiet">
        {counts.length > 0 && (
          <span className="pccounts">
            {counts.map(({ look, text }) => (
              <Fragment key={look}>
                <span className={look === 'is-late' ? 'latetext' : 'pcwarn'}>{text}</span>{' '}
              </Fragment>
            ))}
          </span>
        )}
        {lines.map((line) => (
          <Fragment key={line}>
            <span>{line}</span>{' '}
          </Fragment>
        ))}
      </span>
      <Icon name="chevron-right" size={16} />
    </button>
  );
}

export function Cards(props: CardsProps) {
  const { plan } = props;
  const large = useLargeText();
  return (
    <div className={`pccards${large ? ' pcbig' : ''}`}>
      <div className="plantitle">
        <h1>Plan</h1>
        <PlanMenu plan={plan} onCadence={props.onCadence} />
      </div>
      <PlanCard {...props} />
      {plan.cards.length > 0 && (
        <div className="pcgoals">
          {plan.cards.map((card) => (
            <section key={card.key} className="card pccard" data-card={card.key}>
              <GoalTile plan={plan} card={card} onOpen={() => props.onOpen(card.key)} />
            </section>
          ))}
        </div>
      )}
      <AddGoalOrPractice data={plan.data} loose={plan.cards.some((c) => c.key === NO_GOAL)} />
      <Archived data={plan.data} />
    </div>
  );
}
