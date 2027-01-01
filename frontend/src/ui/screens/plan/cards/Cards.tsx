// Plan's cards: the current plan's, with every project in it as a named bar, then one a goal and one for what has no goal,
// with Add project, Add goal and Archived after them. The current plan's is one button, which opens it in full (Views.tsx),
// and each bar on it is one too, which opens its project. Under it, one line on the practices opens Analytics. A goal's has
// its name, which opens it in full, then its open projects', each opening its project's page, and its practices', each with
// whether it's being kept and opening its popup.

import { formatDate } from '../../../../core/dates';
import { useLargeText } from '../../../app/largeText';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';
import { Pill } from '../../../components/Pill';
import { KeptLine, PracticeNamed, useKept } from '../../kept/Kept';
import { range } from '../model';
import { Months, ThinBars } from './Bars';
import { lookOf, needALook, NO_GOAL, PLAN, saidPlan, wordClass } from './model';
import type { GoalCard } from './model';
import { NamedBars } from './NamedBars';
import { AddGoalOrPractice, AddProject, Archived } from './parts';
import type { StretchRow } from '../model';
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
    <section className={`card pccard${now.length ? ' pcnamed' : ''}`} data-card={PLAN} data-tour="plan-cards">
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
                {r.plan.project.title} <span className={wordClass(lookOf(r))}>{r.st.pill}</span>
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
  return card.practices.length || card.future.length ? '' : 'Nothing active';
}

/** A goal's name, which opens it in full, and what holds one with nothing in the stretch. */
function GoalName(props: { plan: PlanModel; card: GoalCard; onOpen(): void }) {
  const { title } = props.card;
  const held = idle(props.plan, props.card);
  return (
    <h2 className="pcgoalname">
      <button type="button" className="pcopen" aria-label={held ? `${title}. ${held}` : title} onClick={props.onOpen}>
        {/* A space between what stands apart, so a name's words are the ones shown. */}
        <span className="pcname strong">{title}</span> {held && <span className="small quiet">{held}</span>}
        <Icon name="chevron-right" size={16} />
      </button>
    </h2>
  );
}

/** A project on its goal's card: its name, with its state where something's wrong or it's paused, or the day it starts. */
function ProjectNamed({ row, onOpen }: { row: StretchRow; onOpen(): void }) {
  const { project } = row.plan;
  const { pill, tone } = row.st;
  const starts = pill === 'Not started' && formatDate(project.start);
  return (
    <li>
      <button type="button" className="pcproject" data-project={project.id} aria-label={[project.title, starts, pill].filter(Boolean).join(', ')} onClick={onOpen}>
        <span className="projmark" aria-hidden="true" /> <span className="grow">{project.title}</span> {lookOf(row) && <Pill tone={tone}>{pill}</Pill>}
        {starts && <span className="small quiet">{starts}</span>}
      </button>
    </li>
  );
}

export function Cards(props: CardsProps) {
  const { plan } = props;
  const large = useLargeText();
  const kept = useKept();
  return (
    <div className={`pccards${large ? ' pcbig' : ''}`}>
      <div className="plantitle">
        <h1>Plan</h1>
        <PlanMenu plan={plan} onCadence={props.onCadence} />
      </div>
      <PlanCard {...props} />
      {plan.data.practices.some((p) => p.state === 'active') && <KeptLine list={kept} />}
      {plan.cards.length > 0 && (
        <div className="pcgoals" data-tour="plan-cards">
          {plan.cards.map((card) => (
            <section key={card.key} className="card pccard" data-card={card.key}>
              <GoalName plan={plan} card={card} onOpen={() => props.onOpen(card.key)} />
              {card.now.length + card.future.length + card.practices.length > 0 && (
                <ul role="list">
                  {[...card.now, ...card.future].map((row) => (
                    <ProjectNamed key={row.plan.project.id} row={row} onOpen={() => props.onProject(row.plan.project.id)} />
                  ))}
                  {/* Paused ones last. */}
                  {[...card.practices].sort((a, b) => Number(a.state === 'paused') - Number(b.state === 'paused')).map((p) => (
                    <PracticeNamed key={p.id} practice={p} list={kept} />
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
      <AddProject data={plan.data} />
      <AddGoalOrPractice data={plan.data} loose={plan.cards.some((c) => c.key === NO_GOAL)} />
      <Archived data={plan.data} onProject={props.onProject} />
    </div>
  );
}
