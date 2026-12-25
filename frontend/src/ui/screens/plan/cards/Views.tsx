// What a card opens, on a page of its own: the current plan, with every project in it and what's known about planning,
// and a goal, with every project under it, its practices, its own tasks and its notes. A project opens its page on phone,
// and in place on desktop.

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate } from '../../../../core/dates';
import { cadenceLabel, planningOpens, restoreProject } from '../../../../core/plan';
import type { ProjectPlan } from '../../../../core/plan';
import { colourOf } from '../../../../core/tags';
import type { Practice } from '../../../../core/types';
import { plural } from '../../../../core/words';
import { useNav } from '../../../app/nav';
import { useLargeText } from '../../../app/largeText';
import { useApp } from '../../../app/store';
import { useOpenPractice } from '../../../components/blocks/BlockName';
import { Button } from '../../../components/ds/Button';
import { Chip } from '../../../components/ds/Controls';
import { Fold } from '../../../components/ds/Fold';
import { Icon } from '../../../components/ds/Icon';
import { InfoTip } from '../../../components/ds/InfoTip';
import { usePlanChange } from '../../../components/editors';
import { practiceRule } from '../../../components/editors/PracticeSchedule';
import { MilestoneDiamond, diamondClass } from '../../../components/MilestoneDiamond';
import { Pill } from '../../../components/Pill';
import { useOpenTask } from '../../../components/task/TaskName';
import { useFocusLanding } from '../../../components/useFocusLanding';
import { BacklogBody, backlogSummary } from '../../goals/BacklogView';
import { DeleteGoal, RenameGoal } from '../../goals/GoalDialogs';
import { ProjectBody } from '../../goals/ProjectView';
import { GoalNotes } from '../../notes/NoteList';
import { beginFlow } from '../flowState';
import { CadenceEditor } from '../Cadence';
import { dayDate, oneOffsIn, oneOffWhen, planContext, planGroups, range } from '../model';
import type { StretchRow } from '../model';
import { AimBar, Months, ProjectTrack } from './Bars';
import { needALook } from './model';
import type { GoalCard } from './model';
import { AddButton, AddForm, MenuButton, useGoalChanges } from './parts';
import type { Adding } from './parts';
import type { PlanModel } from './usePlan';

/** A view's title, which takes focus as it opens, with what can be done to it, then its lines. */
function Head(props: { title: string; menu?: ReactNode; instead?: ReactNode; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const large = useLargeText();
  useEffect(() => {
    // A popup opened over it, as a linked practice's is, has focus already.
    if (!document.activeElement?.closest('[role="dialog"]')) ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className={`pchead${large ? ' big' : ''}`}>
      {props.instead ?? (
        <div className="pcheadline">
          <h1 ref={ref} tabIndex={-1} className="pctitle">
            {props.title}
          </h1>
          {props.menu}
        </div>
      )}
      {props.children}
    </div>
  );
}

const titleIn = (view: HTMLElement | null) => view?.querySelector<HTMLElement>('.pctitle');

/** A section of a view: a card with its name. */
function Section(props: { name: string; beside?: ReactNode; head?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`card pcsection${props.className ? ` ${props.className}` : ''}`} aria-label={props.name}>
      <div className="pcsechead">
        <div className="pcsecname">
          <h2>{props.name}</h2>
          {props.beside}
        </div>
        {props.head}
      </div>
      {props.children}
    </section>
  );
}

/** What the marks on a project's timeline are. */
const Key = () => (
  <div className="pckeys small" aria-hidden="true">
    <span>
      <MilestoneDiamond state={{ on: true }} />
      Milestone
    </span>
    <span>
      <MilestoneDiamond state={{ met: true }} />
      Done
    </span>
    <span>
      <MilestoneDiamond state={{ on: true, late: true }} />
      Late
    </span>
    <span>
      <MilestoneDiamond state={{ on: true, done: true }} />
      Project end
    </span>
    <span>
      <span className="pcbar">
        <i />
      </span>
      Work done
    </span>
  </div>
);

/** A project open in place under its row, on desktop. */
function InPlace(props: { plan: PlanModel; row: StretchRow; open: boolean; id: string; onMoved?(): void; onClosed?(): void }) {
  const { ctx, data } = props.plan;
  return (
    <Fold open={props.open} id={props.id} className="stdetail">
      <ProjectBody
        plan={props.row.plan}
        ctx={ctx}
        goals={data.objectives}
        colourOf={(tag) => colourOf(tag, data.settings)}
        {...(props.onMoved ? { onMoved: props.onMoved } : {})}
        {...(props.onClosed ? { onClosed: props.onClosed } : {})}
      />
    </Fold>
  );
}

/** A project in the stretch: its status, its next milestone and its track. */
function ProjectItem(props: { plan: PlanModel; row: StretchRow; goal?: string | undefined; open: boolean; onToggle(): void; onMoved(): void; onClosed(): void }) {
  const { row, goal, open } = props;
  const { st, on, wk, phone } = props.plan;
  const nav = useNav();
  const id = useId();
  const { project } = row.plan;
  const aim = wk?.aims[project.id];
  // The words shown, in their order, then what only the timeline shows (WCAG 2.5.3 Label in Name).
  const name = `${project.title}, ${row.st.pill}. ${row.next.text}. ${plural(row.tasks, 'task')}. ${goal ? `${goal}. ` : ''}${aim ? `${aim.text}. ` : ''}${row.span}`;
  return (
    <div className="pcproj" data-project={project.id}>
      <button
        type="button"
        className={`pcrow${open ? ' open' : ''}`}
        aria-label={name}
        {...(phone ? {} : { 'aria-expanded': open, 'aria-controls': id })}
        onClick={() => (phone ? nav.go('plan', { project: project.id }) : props.onToggle())}
      >
        <span className="pcrowwords">
          <span className="pcrowline">
            <span className="strong grow">{project.title}</span> <Pill tone={row.st.tone}>{row.st.pill}</Pill>
          </span>{' '}
          <span className="pcrowline small quiet">
            <span className={`grow${row.next.late ? ' latetext' : ''}`}>{row.next.text}</span> <span className="pcrowtasks">{plural(row.tasks, 'task')}</span>
          </span>{' '}
          {goal && <span className="small quiet">{goal}</span>}{' '}
          {aim && (
            <span className="pcaim small quiet">
              {!phone && <AimBar aim={aim} />}
              <span>{aim.text}</span>
            </span>
          )}
        </span>{' '}
        <ProjectTrack row={row} st={st} on={on} />
        <Icon name={!phone && open ? 'chevron-down' : 'chevron-right'} size={16} />
      </button>
      {!phone && <InPlace plan={props.plan} row={row} open={open} id={id} onMoved={props.onMoved} onClosed={props.onClosed} />}
    </div>
  );
}

/**
 * Projects over the stretch's months: a goal's, or every goal's in turn, each under its name. With `look`, a press leaves
 * only the ones that need a look, worst first, each with its goal, and another brings the rest back.
 */
function StretchProjects(props: { plan: PlanModel; name: string; look?: boolean; groups: readonly { key: string; title?: string; now: readonly StretchRow[] }[]; empty: string; onLeft(): void }) {
  const { plan } = props;
  const large = useLargeText();
  const land = useFocusLanding();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [only, setOnly] = useState(false);
  const look = props.look ? needALook(plan.now) : [];
  const looking = only && look.length > 0;
  const goalOf = (row: StretchRow) => plan.cards.find((c) => c.now.includes(row))?.title;
  const groups = looking ? [{ key: 'look', now: look }] : props.groups.filter((g) => g.now.length);
  // Moved to another goal, a project's row is drawn again among that goal's here, or it's left for that goal's view.
  const follow = (id: string) => {
    const row = () => box.current?.querySelector<HTMLElement>(`[data-project="${CSS.escape(id)}"] > .pcrow`);
    const was = row();
    if (props.look) land(() => (row() === was ? null : row()));
    else props.onLeft();
  };
  return (
    <Section
      name={props.name}
      className="pcprojects"
      beside={
        look.length > 0 && (
          <Chip pressed={looking} onClick={() => setOnly(!looking)}>
            {look.length === 1 ? '1 needs a look' : `${look.length} need a look`}
            {looking && <Icon name="close" size={16} />}
          </Chip>
        )
      }
      head={groups.length > 0 && <Months st={plan.st} on={plan.on} large={large} />}
    >
      {groups.length === 0 && <p className="quiet pcempty">{props.empty}</p>}
      <div ref={box}>
        {groups.map((g) => (
          <div key={g.key}>
            {'title' in g && g.title && <h3 className="pcgoal small">{g.title}</h3>}
            {g.now.map((row) => {
              const { id } = row.plan.project;
              return (
                <ProjectItem
                  key={id}
                  plan={plan}
                  row={row}
                  goal={looking ? goalOf(row) : undefined}
                  open={open === id}
                  onToggle={() => setOpen(open === id ? null : id)}
                  onMoved={() => follow(id)}
                  onClosed={props.onLeft}
                />
              );
            })}
          </div>
        ))}
      </div>
      {groups.length > 0 && <Key />}
    </Section>
  );
}

/** A plain row that opens something: its kind's mark, its name and what's known, on one line where both fit. */
function Item(props: { mark?: ReactNode; name: string; meta?: string | undefined; under?: string; pill?: ReactNode; said?: string | undefined; dialog?: boolean; open?: boolean; controls?: string; onClick(): void }) {
  return (
    <button
      type="button"
      className="pcitem"
      aria-label={props.said ?? [props.name, props.meta].filter(Boolean).join(', ')}
      aria-haspopup={props.dialog ? 'dialog' : undefined}
      aria-expanded={props.open}
      aria-controls={props.controls}
      onClick={props.onClick}
    >
      {props.mark}
      <span className="pcitemwords">
        <span className="grow">
          {props.name} {props.pill}
        </span>{' '}
        {props.meta && <span className="small quiet">{props.meta}</span>} {props.under && <span className="pcunder small quiet">{props.under}</span>}
      </span>
      <Icon name={props.open ? 'chevron-down' : 'chevron-right'} size={16} />
    </button>
  );
}

function Practices(props: { plan: PlanModel; practices: readonly Practice[] }) {
  const openPractice = useOpenPractice();
  if (!props.practices.length) return null;
  return (
    <Section name="Practices" head={<span className="small quiet">This week</span>}>
      {props.practices.map((p) => {
        const week = p.state === 'active' ? props.plan.wk?.practices[p.id] : undefined;
        const rule = practiceRule(p);
        return (
          <Item
            key={p.id}
            mark={<i className="stdot pr" aria-hidden="true" />}
            name={p.title}
            meta={week?.text.replace(' this week', '')}
            under={rule}
            pill={p.state === 'paused' && <Pill tone="grey">Paused</Pill>}
            said={[p.title, p.state === 'paused' && 'Paused', week?.text, rule].filter(Boolean).join(', ')}
            dialog
            onClick={() => openPractice({ practice: p.id })}
          />
        );
      })}
    </Section>
  );
}

/** This week: when it is, whether it's planned, what's due and what was missed. It opens Today on phone, Week on desktop. */
function ThisWeek({ plan }: { plan: PlanModel }) {
  const nav = useNav();
  const { wk, phone } = plan;
  if (!wk) return null;
  const missed = wk.missed ? plural(wk.missed, 'missed block') : '';
  const toToday = () => nav.go('today', wk.missed ? { open: 'to-schedule' } : {});
  const planned = wk.planned ? 'Planned' : 'Not planned';
  return (
    <section className="card pcsection" aria-label="This week">
      <button type="button" className="pcitem" aria-label={`This week, ${wk.range}, ${planned}. ${phone ? 'Today' : 'Open Week'}`} onClick={() => (phone ? nav.go('today', {}) : nav.go('week'))}>
        <span className="pcitemwords">
          <span className="grow strong">This week</span>
          <span className="small quiet">{`${wk.range} · ${planned}`}</span>
        </span>
        <Icon name="chevron-right" size={16} />
      </button>
      <p className="pcdue small">
        {wk.due ? (
          <>
            Due: <MilestoneDiamond state={{ on: true }} />
            {wk.due}
          </>
        ) : (
          'Nothing due'
        )}
      </p>
      {missed && <Item mark={<Icon name="no-answer" size={16} />} name={missed} onClick={toToday} />}
    </section>
  );
}

/** The next stretch's plan, read only, once it's planned. */
function NextPlan({ plan }: { plan: PlanModel }) {
  const { clock } = useApp();
  const groups = planGroups(plan.data, plan.next, planContext(plan.data, clock, false));
  return (
    <Section name={`Next stretch, ${range(plan.next)}`}>
      {groups.length === 0 && <p className="quiet pcempty">No milestones in this plan.</p>}
      {groups.map((g) => (
        <div key={g.key} className="pcnext">
          <h3 className="strong">{g.title}</h3>
          {g.items.map((it) => (
            <div key={it.key} className="pcnextrow small">
              <span className={`msdia ${g.oneOffs ? 'oo' : diamondClass(it.state)}`} aria-hidden="true" />
              <span className="grow">{it.name}</span>
              <span className={it.late ? 'latetext' : 'quiet'}>{it.when}</span>
            </div>
          ))}
        </div>
      ))}
    </Section>
  );
}

/** More for Plan: what can be done about planning itself, on the page and in the current plan's view. */
export function PlanMenu(props: { plan: PlanModel; onCadence(): void }) {
  const { plan } = props;
  if (!plan.entries.length) return null;
  return (
    <MenuButton label="More for Plan" entries={plan.entries} onChoose={(id) => (id === 'cadence' ? props.onCadence() : plan.open())}>
      {(open, on) => <Button variant="icon" icon="more" label="More for Plan" aria-haspopup="menu" aria-expanded={on} type="button" onClick={open} />}
    </MenuButton>
  );
}

/** The current plan in full. With `cadence`, it opens on how often to plan. */
export function PlanView(props: { plan: PlanModel; cadence: boolean }) {
  const { plan } = props;
  const { data, cur, next, planned, cadence, ever, shown, week, counts, lastWeek, cta, phone } = plan;
  const nav = useNav();
  const openTask = useOpenTask();
  const land = useFocusLanding();
  const box = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(props.cadence);
  const oneOffs = oneOffsIn(data.oneOffs, plan.st);
  const left = counts ? counts.total - counts.done : 0;
  const late = !!counts && counts.late > 0 && !(lastWeek && !planned);
  const toTitle = () => land(() => titleIn(box.current));
  return (
    <div className="pcview" ref={box}>
      <Head title="Current plan" menu={<PlanMenu plan={plan} onCadence={() => setEditing(true)} />}>
        {cur || cadence || planned ? (
          <>
            <p className="strong">{`${cur ? '' : 'Next stretch, '}${range(shown ?? next)}`}</p>
            {week && counts ? (
              <p className="small quiet">
                {`Week ${week.week} of ${week.weeks}`}
                {counts.total > 0 && ` · ${counts.done} of ${plural(counts.total, 'milestone')} done`}
                {counts.total > 0 && lastWeek && !planned && left > 0 && `, ${left} open`}
                {late && ' · '}
                {late && <span className="latetext">{`${counts.late} late`}</span>}
              </p>
            ) : (
              <p className="small quiet">{`Starts ${dayDate(next.start)}`}</p>
            )}
            <p className="small quiet">
              {[cur && (cadence && (planned || !lastWeek) ? `Next planning ${dayDate(planningOpens(planned ? next : cur))}` : `Ends ${dayDate(cur.end)}`), cadence && cadenceLabel(data.settings.plan_cadence), plan.at]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </>
        ) : (
          <div className="row pcnone">
            <p>{ever ? 'No stretch now' : 'No stretch yet'}</p>
            {!ever && (
              <InfoTip label="About stretches">A stretch is the time between planning ahead. Projects keep their own dates, and changing this never moves one.</InfoTip>
            )}
          </div>
        )}
        {editing ? (
          <CadenceEditor
            settings={data.settings}
            cur={cur}
            on={plan.on}
            onClose={() => {
              toTitle();
              setEditing(false);
            }}
            onRestart={() => {
              beginFlow({ restart: true, changes: [] });
              nav.openFlow('plan');
            }}
          />
        ) : (
          cta && (
            <div className="pccta">
              <Button variant="primary" type="button" onClick={cta.run}>
                {cta.label}
              </Button>
            </div>
          )
        )}
      </Head>
      <div className="pccolumns">
        <div className="pccol">
          {phone && <ThisWeek plan={plan} />}
          <StretchProjects plan={plan} name="Projects" look groups={plan.cards} empty="No projects yet." onLeft={toTitle} />
        </div>
        <div className="pccol pcside">
          {!phone && <ThisWeek plan={plan} />}
          {oneOffs.length > 0 && (
            <Section name="One offs">
              {oneOffs.map((t) => (
                <Item key={t.id} mark={<i className="stdot oo" aria-hidden="true" />} name={t.title} meta={oneOffWhen(t)} dialog onClick={() => openTask(t.id)} />
              ))}
            </Section>
          )}
          <Practices plan={plan} practices={data.practices.filter((p) => p.state === 'active')} />
          {planned && next.start !== cur?.start && <NextPlan plan={plan} />}
        </div>
      </div>
    </div>
  );
}

const whenFuture = ({ plan: { project }, st }: StretchRow) => (st.pill === 'Not started' ? `Starts ${formatDate(project.start)}` : `Ends ${formatDate(project.end)}`);

/** A project that isn't in the stretch. */
function FutureItem(props: { plan: PlanModel; row: StretchRow; onLeft(): void }) {
  const { plan, row } = props;
  const nav = useNav();
  const id = useId();
  const [open, setOpen] = useState(false);
  const { project } = row.plan;
  const paused = row.st.pill === 'Paused';
  const meta = [whenFuture(row), row.tasks > 0 && plural(row.tasks, 'task')].filter(Boolean).join(' · ');
  return (
    <div className="pcproj" data-project={project.id}>
      <Item
        mark={<span className="projmark" aria-hidden="true" />}
        name={project.title}
        meta={meta}
        pill={paused && <Pill tone="grey">Paused</Pill>}
        said={paused ? `${project.title}, Paused, ${meta}` : undefined}
        {...(plan.phone ? {} : { open, controls: id })}
        onClick={() => (plan.phone ? nav.go('plan', { project: project.id }) : setOpen(!open))}
      />
      {!plan.phone && <InPlace plan={plan} row={row} open={open} id={id} onMoved={props.onLeft} onClosed={props.onLeft} />}
    </div>
  );
}

/** A goal's done projects, each with Restore. */
function DoneProjects(props: { plans: readonly ProjectPlan[]; onRestore(): void }) {
  const apply = usePlanChange();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!props.plans.length) return null;
  return (
    <div className="pcproj">
      <Item mark={<Icon name="done" size={16} />} name="Done" meta={plural(props.plans.length, 'project')} open={open} controls={id} onClick={() => setOpen(!open)} />
      <Fold open={open} id={id}>
        {props.plans.map((plan) => (
          <div key={plan.project.id} className="between archrow">
            <span>{plan.project.title}</span>
            <Button
              size="compact"
              type="button"
              aria-label={`Restore ${plan.project.title}`}
              onClick={() => {
                props.onRestore();
                void apply(() => restoreProject(plan), { message: `Restored ${plan.project.title}.`, name: 'Restore', subject: { type: 'project', id: plan.project.id } });
              }}
            >
              Restore
            </Button>
          </div>
        ))}
      </Fold>
    </div>
  );
}

/** A goal's own tasks, called No project: their page on phone, and in place on desktop. */
function OwnTasks({ plan, card }: { plan: PlanModel; card: GoalCard }) {
  const nav = useNav();
  const id = useId();
  const [open, setOpen] = useState(false);
  const goal = card.goal!;
  return (
    <div className="pcproj">
      <Item
        mark={<i className="stdot own" aria-hidden="true" />}
        name="No project"
        // Open, its list's own head says how many.
        meta={open ? undefined : backlogSummary(card.backlog)}
        {...(plan.phone ? {} : { open, controls: id })}
        onClick={() => (plan.phone ? nav.go('plan', { backlog: goal.id }) : setOpen(!open))}
      />
      {!plan.phone && (
        <Fold open={open} id={id} className="stdetail">
          <BacklogBody goal={goal} plan={card.backlog} touches={plan.data.touches} colourOf={(tag) => colourOf(tag, plan.data.settings)} />
        </Fold>
      )}
    </div>
  );
}

/** A goal in full, or what has no goal. */
export function GoalView(props: { plan: PlanModel; card: GoalCard; onGone(): void }) {
  const { plan, card } = props;
  const { goal, title } = card;
  const goals = useGoalChanges(plan.data);
  const land = useFocusLanding();
  const box = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // What's being added, and where Add was pressed: its form opens there.
  const [adding, setAdding] = useState<{ what: Adding; at: 'top' | 'foot' } | null>(null);
  const formAt = (at: 'top' | 'foot') => <AddForm goal={goal} data={plan.data} adding={adding?.at === at ? adding.what : null} onClose={() => setAdding(null)} />;
  const { notNow, asks } = plan.goalState(card);
  const done = card.closed.filter((p) => p.project.state === 'finished');
  const toTitle = () => land(() => titleIn(box.current));
  return (
    <div className="pcview" ref={box}>
      <Head
        title={title}
        instead={
          renaming && goal ? (
            <RenameGoal
              goal={goal}
              save={(to) => goals.rename(goal, to)}
              onDone={() => {
                land(() => box.current?.querySelector<HTMLElement>('.pcmore'));
                setRenaming(false);
              }}
              onDelete={() => setDeleting(true)}
            />
          ) : undefined
        }
        menu={
          <>
            <AddButton goal={goal} iconOnly={plan.phone} onChoose={(what) => setAdding({ what, at: 'top' })} />
            {goal && (
              <MenuButton
                label={`More for ${title}`}
                entries={[
                  { id: 'rename', label: 'Rename' },
                  { id: 'delete', label: 'Delete goal', tone: 'danger' },
                ]}
                onChoose={(id) => (id === 'rename' ? setRenaming(true) : setDeleting(true))}
              >
                {(open, on) => <Button variant="icon" icon="more" className="pcmore" label={`More for ${title}`} type="button" aria-haspopup="menu" aria-expanded={on} onClick={open} />}
              </MenuButton>
            )}
          </>
        }
      >
        {formAt('top')}
        {notNow && <p className="small quiet">{`Not now. Asking again ${formatDate(goal!.not_now_until!)}.`}</p>}
        {asks && goal && (
          <div className="row pcasks">
            <span className="grow">Still a goal?</span>
            <Button
              size="compact"
              type="button"
              onClick={() => {
                toTitle();
                void goals.notNow(goal);
              }}
            >
              Yes, not now
            </Button>
            <Button size="compact" type="button" onClick={() => void goals.drop(goal).then((dropped) => dropped && props.onGone())}>
              No, drop it
            </Button>
          </div>
        )}
      </Head>
      <div className="pccolumns">
        <div className="pccol">
          <StretchProjects plan={plan} name={plan.cur ? 'This stretch' : 'Projects'} groups={[{ key: card.key, now: card.now }]} empty="No projects." onLeft={toTitle} />
          {card.future.length > 0 && (
            <Section name="Future">
              {card.future.map((row) => (
                <FutureItem key={row.plan.project.id} plan={plan} row={row} onLeft={toTitle} />
              ))}
            </Section>
          )}
        </div>
        <div className="pccol pcside">
          <Practices plan={plan} practices={card.practices} />
          {(goal || done.length > 0) && (
            <section className="card pcsection pcrest" aria-label={`More in ${title}`}>
              {goal && <OwnTasks plan={plan} card={card} />}
              {goal && (
                <GoalNotes
                  goal={goal}
                  homes={[
                    ...[...card.now, ...card.future].map(({ plan: p }) => ({ home: { type: 'project' as const, id: p.project.id }, title: p.project.title })),
                    ...card.closed.map((p) => ({ home: { type: 'project' as const, id: p.project.id }, title: p.project.title })),
                    ...card.practices.map((p) => ({ home: { type: 'practice' as const, id: p.id }, title: p.title })),
                  ]}
                />
              )}
              <DoneProjects plans={done} onRestore={toTitle} />
            </section>
          )}
          <div className="pcadd">
            <AddButton goal={goal} onChoose={(what) => setAdding({ what, at: 'foot' })} />
            {formAt('foot')}
          </div>
        </div>
      </div>
      {deleting && goal && <DeleteGoal goal={goal} onClose={() => setDeleting(false)} onDeleted={props.onGone} />}
    </div>
  );
}
