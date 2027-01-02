// What a card opens, on a page of its own: the current plan, with every project in it and what's known about planning,
// and a goal, with every project under it, its practices, its own tasks and its notes. A project opens its page on phone,
// and in place on desktop.

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { formatDate } from '../../../../core/dates';
import { cadenceLabel, planningOpens } from '../../../../core/plan';
import type { ProjectPlan } from '../../../../core/plan';
import { colourOf } from '../../../../core/tags';
import type { Practice } from '../../../../core/types';
import { plural } from '../../../../core/words';
import { useNav, useOverlay } from '../../../app/nav';
import { useLargeText } from '../../../app/largeText';
import { useApp } from '../../../app/store';
import { useOpenPractice } from '../../../components/blocks/BlockName';
import { Button } from '../../../components/ds/Button';
import { Chip } from '../../../components/ds/Controls';
import { Fold } from '../../../components/ds/Fold';
import { Icon } from '../../../components/ds/Icon';
import { InfoTip } from '../../../components/ds/InfoTip';
import { useProjectChanges } from '../../../components/editors';
import { practiceRule } from '../../../components/editors/PracticeSchedule';
import { MilestoneDiamond, diamondClass } from '../../../components/MilestoneDiamond';
import { Pill } from '../../../components/Pill';
import { ProjectName } from '../../../components/ProjectName';
import { useOpenTask } from '../../../components/task/TaskName';
import { useFocusLanding } from '../../../components/useFocusLanding';
import { BacklogBody, backlogSummary } from '../../goals/BacklogView';
import { DeleteGoal, RenameGoal } from '../../goals/GoalDialogs';
import { ProjectInPlace } from '../../goals/ProjectView';
import { GoalNotes } from '../../notes/NoteList';
import { beginFlow } from '../flowState';
import { CadenceEditor } from '../Cadence';
import { dayDate, oneOffsIn, oneOffWhen, planContext, planGroups, range } from '../model';
import type { StretchRow } from '../model';
import { AimBar, Months, ProjectTrack } from './Bars';
import { lookOf, needALook } from './model';
import type { GoalCard } from './model';
import { AddButton, AddForm, MenuButton, useGoalChanges } from './parts';
import type { Adding } from './parts';
import type { PlanModel } from './usePlan';

/** A view's title, which takes focus as it opens, with what can be done to it, then its lines. */
function Head(props: { title: string; menu?: ReactNode; instead?: ReactNode; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const { layout } = useApp();
  // A computer's rows are wide enough for their marks at any text size.
  const large = useLargeText() && layout === 'phone';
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

/** What had focus in a view can go, as a row moved to another goal or a question answered does. Focus then goes to its title. */
function useFocusKept(box: RefObject<HTMLElement | null>) {
  const last = useRef<Element | null>(null);
  // Read so it runs again as a popup closes, when what opened it has gone.
  useOverlay();
  useEffect(() => {
    const view = box.current!;
    const seen = (event: FocusEvent) => void (last.current = event.target as Element);
    view.addEventListener('focusin', seen);
    return () => view.removeEventListener('focusin', seen);
  }, []);
  useEffect(() => {
    if (last.current && !last.current.isConnected && document.activeElement === document.body) box.current?.querySelector<HTMLElement>('.pctitle')?.focus({ preventScroll: true });
  });
}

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

/** The project open in place on desktop: where it was in its list as it opened, and whether that was Future. */
interface OpenRow {
  id: string;
  at: number;
  future?: boolean;
}

/**
 * A list with the open project kept where it was opened, though a change has put it in another, as a milestone added to a
 * future project can bring it into the stretch. It goes there once it's shut.
 */
function holding(rows: readonly StretchRow[], open: OpenRow | null, others: readonly StretchRow[]): readonly StretchRow[] {
  const isOpen = (row: StretchRow) => row.plan.project.id === open?.id;
  const row = rows.some(isOpen) ? undefined : others.find(isOpen);
  return row ? rows.toSpliced(open!.at, 0, row) : rows;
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
function InPlace(props: { plan: PlanModel; row: StretchRow; open: boolean; id: string }) {
  const { ctx, data } = props.plan;
  const { project } = props.row.plan;
  return (
    <Fold open={props.open} id={props.id} className="stdetail">
      <ProjectInPlace plan={props.row.plan} ctx={ctx} goal={data.objectives.find((o) => o.id === project.objective_id)?.title} settings={data.settings} />
    </Fold>
  );
}

/** A project in the stretch: its status, its next milestone, any in the plan that are due after it, and its track. */
function ProjectItem(props: { plan: PlanModel; row: StretchRow; goal?: string | undefined; open: boolean; onToggle(): void }) {
  const { row, goal, open } = props;
  const { st, on, wk, phone } = props.plan;
  const nav = useNav();
  const id = useId();
  const { project } = row.plan;
  const aim = wk?.aims[project.id];
  // The words shown, in their order, then what only the timeline shows (WCAG 2.5.3 Label in Name).
  // With none open its state says so already.
  const tasks = lookOf(row) === 'is-idle' ? '' : plural(row.tasks, 'task');
  const early = row.early.map((m) => `${m.title}, due ${m.due}`);
  const name = [`${project.title}, ${row.st.pill}`, [row.next.text, ...early].filter(Boolean).join('. '), tasks, goal, aim?.text, row.span].filter(Boolean).join('. ');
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
            <span className="grow">
              {row.next.text && <span className={row.next.late ? 'latetext' : undefined}>{row.next.text}</span>}
              {row.next.text && early.length > 0 && '. '}
              {/* A day never breaks from its month. */}
              {early.join('. ').replace(/ (?=\d+(\.|$))/g, '\u00a0')}
            </span>{' '}
            {tasks && <span className="pcrowtasks">{tasks}</span>}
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
      {!phone && <InPlace plan={props.plan} row={row} open={open} id={id} />}
    </div>
  );
}

/**
 * Projects over the stretch's months: a goal's, or every goal's in turn, each under its name. With `look`, a press leaves
 * only the ones that need a look, worst first, each with its goal, and another brings the rest back.
 */
function StretchProjects(props: {
  plan: PlanModel;
  name: string;
  look?: boolean;
  groups: readonly { key: string; title?: string; now: readonly StretchRow[]; future: readonly StretchRow[] }[];
  open: OpenRow | null;
  onOpen(open: OpenRow | null): void;
  empty: string;
}) {
  const { plan, open } = props;
  const large = useLargeText();
  const overlay = useOverlay();
  const box = useRef<HTMLDivElement>(null);
  const [only, setOnly] = useState(false);
  const look = props.look ? needALook(plan.now) : [];
  const looking = only && look.length > 0;
  const goalOf = (row: StretchRow) => plan.cards.find((c) => c.now.includes(row) || c.future.includes(row))?.title;
  const every = looking ? [{ key: 'look', now: look, future: plan.cards.flatMap((c) => [...c.now, ...c.future]) }] : props.groups;
  const groups = every.map((g) => ({ ...g, now: holding(g.now, open, g.future) })).filter((g) => g.now.length);
  // Moved to another goal in its popup, a project open in place is drawn again among that goal's, which focus follows it
  // to once the popup has closed.
  const home = open ? groups.find((g) => g.now.some((row) => row.plan.project.id === open.id))?.key : undefined;
  const was = useRef({ id: open?.id, home });
  const moved = useRef(false);
  useEffect(() => {
    if (open && home && was.current.home && was.current.id === open.id && was.current.home !== home) moved.current = true;
    was.current = { id: open?.id, home };
    if (!moved.current || overlay) return;
    moved.current = false;
    if (document.activeElement === document.body) box.current?.querySelector<HTMLElement>(`[data-project="${CSS.escape(open?.id ?? '')}"] > .pcrow`)?.focus();
  });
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
            {g.now.map((row, at) => {
              const { id } = row.plan.project;
              return (
                <ProjectItem
                  key={id}
                  plan={plan}
                  row={row}
                  goal={looking ? goalOf(row) : undefined}
                  open={open?.id === id}
                  onToggle={() => props.onOpen(open?.id === id ? null : { id, at })}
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
        {props.under && <span className="pcunder small quiet">{props.under}</span>} {props.meta && <span className="small quiet">{props.meta}</span>}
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
            said={[p.title, p.state === 'paused' && 'Paused', rule, week?.text].filter(Boolean).join(', ')}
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
          <span className="grow strong">This week</span> <span className="small quiet">{`${wk.range} · ${planned}`}</span>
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
  const box = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(props.cadence);
  const [open, setOpen] = useState<OpenRow | null>(null);
  const oneOffs = oneOffsIn(data.oneOffs, plan.st);
  const left = counts ? counts.total - counts.done : 0;
  const late = !!counts && counts.late > 0 && !(lastWeek && !planned);
  useFocusKept(box);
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
            onClose={() => setEditing(false)}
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
          <StretchProjects plan={plan} name="Projects" look groups={plan.cards} open={open} onOpen={setOpen} empty="No projects yet." />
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
function FutureItem({ plan, row, open, onToggle }: { plan: PlanModel; row: StretchRow; open: boolean; onToggle(): void }) {
  const nav = useNav();
  const id = useId();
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
        onClick={() => (plan.phone ? nav.go('plan', { project: project.id }) : onToggle())}
      />
      {!plan.phone && <InPlace plan={plan} row={row} open={open} id={id} />}
    </div>
  );
}

/** A goal's done projects, each with Unmark done. A name opens its popup. */
function DoneProjects({ plans }: { plans: readonly ProjectPlan[] }) {
  const changes = useProjectChanges();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!plans.length) return null;
  return (
    <div className="pcproj">
      <Item mark={<Icon name="done" size={16} />} name="Done" meta={plural(plans.length, 'project')} open={open} controls={id} onClick={() => setOpen(!open)} />
      <Fold open={open} id={id}>
        {plans.map((plan) => (
          <div key={plan.project.id} className="between archrow">
            <ProjectName project={plan.project} />
            <Button
              size="compact"
              type="button"
              aria-label={`Unmark done: ${plan.project.title}`}
              onClick={() => void changes.reopen(plan.project)}
            >
              Unmark done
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
  const [open, setOpen] = useState<OpenRow | null>(null);
  const others = (rows: readonly StretchRow[]) => rows.filter((row) => row.plan.project.id !== open?.id);
  const [now, future] = open?.future ? [others(card.now), holding(card.future, open, card.now)] : [holding(card.now, open, card.future), others(card.future)];
  const { notNow, asks } = plan.goalState(card);
  const done = card.closed.filter((p) => p.project.state === 'finished');
  useFocusKept(box);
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
            <AddButton goal={goal} variant={plan.phone ? 'icon' : 'secondary'} onChoose={(what) => setAdding({ what, at: 'top' })} />
            {goal && (
              <MenuButton
                label={`More for ${title}`}
                entries={[
                  { id: 'rename', label: 'Rename' },
                  { id: 'delete', label: 'Delete goal…', tone: 'danger' },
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
            <Button size="compact" type="button" onClick={() => void goals.notNow(goal)}>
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
          <StretchProjects plan={plan} name={plan.cur ? 'This stretch' : 'Projects'} groups={[{ key: card.key, now, future: [] }]} open={open} onOpen={setOpen} empty="No projects." />
          {future.length > 0 && (
            <Section name="Future">
              {future.map((row, at) => {
                const { id } = row.plan.project;
                return <FutureItem key={id} plan={plan} row={row} open={open?.id === id} onToggle={() => setOpen(open?.id === id ? null : { id, at, future: true })} />;
              })}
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
              <DoneProjects plans={done} />
            </section>
          )}
          <div className="pcadd">
            <AddButton goal={goal} variant="quiet" onChoose={(what) => setAdding({ what, at: 'foot' })} />
            {formAt('foot')}
          </div>
        </div>
      </div>
      {deleting && goal && <DeleteGoal goal={goal} onClose={() => setDeleting(false)} onDeleted={props.onGone} />}
    </div>
  );
}
