// The Plan page: the stretch, with at most one button by where planning stands, then every project in the stretch's
// plan on one timeline, then its one offs and practices, and the next stretch's plan once it's planned. Nothing here
// changes a plan: a project opens on its own page on phone and in place on desktop, where milestones and aims change.

import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { addDays, formatDate, formatMonth, thisWeek } from '../../../core/dates';
import { cadenceLabel, doneInPlan, msInPlan, planningOpens, sortedMilestones } from '../../../core/plan';
import type { PlanContext, Stretch } from '../../../core/plan';
import { updateSettings } from '../../../core/records';
import { colourOf } from '../../../core/tags';
import type { Fields, LocalDate } from '../../../core/types';
import { useDrawnMark } from '../../app/drawn';
import { useNav } from '../../app/nav';
import type { Layout, RouteParams } from '../../app/registry';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { useOpenPractice } from '../../components/blocks/BlockName';
import { practiceRule } from '../../components/editors/PracticeSchedule';
import { Menu } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { MilestoneDiamond, TimelineDiamond, TimelineKey } from '../../components/MilestoneDiamond';
import { Pill } from '../../components/Pill';
import { useOpenTask } from '../../components/task/TaskName';
import { axisMonths, axisPercent } from '../../components/TimelineBar';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { KindMark } from '../../components/ds/Parts';
import { usePlanningActions } from '../../components/planning/usePlanning';
import { useStretchPlanning } from '../../components/planning/useStretchPlanning';
import { ProjectBody } from '../goals/ProjectView';
import { CadenceEditor } from './Cadence';
import { loadPlanWeek } from './data';
import type { PlanData } from './data';
import { adoptProgress, beginFlow, readFlow, usePlanFlow, withProgress } from './flowState';
import { dayDate, firstStretch, oneOffsIn, oneOffWhen, planContext, range, stretchCounts, stretchRows, stretchWeek, weekOnPlan, whereNow } from './model';
import type { StretchRow, WeekAim, WeekOnPlan } from './model';

export function Diamond(props: { cls: string; phone: boolean }) {
  return props.phone ? (
    <span className={`msdia ${props.cls}`.trim()} aria-hidden="true" />
  ) : (
    <span className="pkey" aria-hidden="true">
      <span className={`pdot ${props.cls}`.trim()} />
    </span>
  );
}

/** A card's head: the range directly under its title, clear of any button beside them, so cards side by side line up. */
function Head(props: { title: string; meta?: string; children?: ReactNode }) {
  return (
    <div className="cardhead">
      <div className="stheadtext">
        <h2>{props.title}</h2>
        {props.meta && <p className="small quiet">{props.meta}</p>}
      </div>
      {props.children}
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** This week's column on the stretch's timeline, as percents, or null when the week is outside it. */
function weekColumn(st: Stretch, week: LocalDate) {
  const end = addDays(week, 7);
  if (end <= st.start || week > st.end) return null;
  const left = axisPercent(st, week < st.start ? st.start : week);
  return { left, width: axisPercent(st, end > st.end ? addDays(st.end, 1) : end) - left };
}

/** A row's track: the project's span inside the stretch, its milestones, this week's column and today's line. The
 * words are the row's. */
function Track(props: { row: StretchRow; st: Stretch; on: string; week: LocalDate; next: Stretch | null }) {
  const { row, st } = props;
  const { project } = row.plan;
  const pos = (d: string) => axisPercent(st, d);
  const from = project.start > st.start ? project.start : st.start;
  const to = project.end < st.end ? project.end : st.end;
  const left = pos(from);
  const cls = `stbar${project.start < st.start ? ' before' : ''}${project.end > st.end ? ' after' : ''}`;
  const col = weekColumn(st, props.week);
  return (
    <div className="gtrack sttrack" aria-hidden="true">
      {axisMonths(st).map((m) => (
        <i key={m} className="gtick" style={{ left: `${pos(m)}%` }} />
      ))}
      {/* The next stretch's band, under the span, which runs on across it. */}
      {props.next && <i className="stnextband" style={{ left: `${pos(props.next.start)}%`, right: 0 }} />}
      {from <= to && <span className={cls} style={{ left: `${left}%`, width: `${Math.max(0, pos(addDays(to, 1)) - left)}%` }} />}
      {/* Over the span, which shows through it. */}
      {col && <i className="stweek" style={{ left: `${col.left}%`, width: `${col.width}%` }} />}
      {/* Only what falls on the axis: a first plan's axis starts after the stretch does. */}
      {row.marks
        .filter((m) => m.date >= st.start && m.date <= st.end)
        .map((m) => (
          <TimelineDiamond key={m.key} percent={pos(m.date)} state={m.state} />
        ))}
      {/* Today's line runs through the middle of today. */}
      <i className="gtoday sttoday" style={{ left: `${(pos(props.on) + pos(addDays(props.on, 1))) / 2}%` }} />
    </div>
  );
}

/** Where the largest text drops the shared axis: the row's span and its next date, in words under its track. */
function spanLine(row: StretchRow) {
  const { project } = row.plan;
  return `${formatDate(project.start)} to ${formatDate(project.end)}${row.nextDate ? ` · Next ${dayDate(row.nextDate)}` : ''}`;
}

function Axis(props: { st: Stretch; week: LocalDate; next: Stretch | null }) {
  const col = weekColumn(props.st, props.week);
  const at = props.next && axisPercent(props.st, props.next.start);
  const months = axisMonths(props.st);
  // An axis starting mid-month, as a first plan's does, names that month at its start, where the next leaves it room.
  const named = months[0] && axisPercent(props.st, months[0]) < 10 ? months : [props.st.start, ...months];
  return (
    <div className="staxis" aria-hidden="true">
      {at != null && (
        <b className="staxisweek" style={{ left: `${(at + 100) / 2}%` }}>
          Next stretch
        </b>
      )}
      {col && (
        // Kept inside the card where the week sits at the axis's start.
        <b className={`staxisweek${col.left + col.width / 2 < 10 ? ' atstart' : ''}`} style={{ left: col.left + col.width / 2 < 10 ? 0 : `${col.left + col.width / 2}%` }}>
          This week
        </b>
      )}
      {named.map((m) => (
        <span key={m} style={{ left: `${axisPercent(props.st, m)}%` }}>
          {formatMonth(m)}
        </span>
      ))}
    </div>
  );
}

/** An aim's week on desktop: done solid, planned striped, the aim as a tick. Its words are beside it and in the row's name. */
function AimBar(props: { aim: WeekAim }) {
  const { aim, done, ahead } = props.aim;
  const pct = (n: number) => `${(n / Math.max(aim, done + ahead, 1)) * 100}%`;
  return (
    <span className="staim" aria-hidden="true">
      <span className="stdone" style={{ width: pct(done) }} />
      <span className="stplanned" style={{ left: pct(done), width: pct(ahead) }} />
      <span className="stmtick" style={{ left: pct(aim) }} />
    </span>
  );
}

/** With the next stretch planned, its rows join this stretch's on one timeline, their marks solid: they're in its plan. */
function withNext(data: PlanData, st: Stretch, next: Stretch, ctx: PlanContext): (StretchRow & { inNext: string[] })[] {
  const rows = stretchRows(data, st, ctx).map((r) => ({ ...r, inNext: [] as string[] }));
  for (const n of stretchRows(data, next, ctx)) {
    const marks = n.marks.map((m) => ({ ...m, key: `next:${m.key}`, state: m.state.met ? m.state : { ...m.state, on: true } }));
    const names = [...sortedMilestones(n.plan, ctx).filter((m) => msInPlan(n.plan, m, next)).map((m) => m.title), ...(doneInPlan(n.plan, next) ? ['Project end'] : [])];
    const row = rows.find((r) => r.plan.project.id === n.plan.project.id);
    if (row) Object.assign(row, { marks: [...row.marks, ...marks], inNext: names });
    else rows.push({ ...n, marks, inNext: names });
  }
  return rows;
}

/**
 * Every project in the stretch's plan on one timeline. A row opens its project: its page on phone, in place on desktop.
 * The axis is the range shown, which for a first plan starts from when it was begun.
 */
function StretchProjects(props: { data: PlanData; st: Stretch; axis: Stretch; next: Stretch | null; label: string; ctx: PlanContext; phone: boolean; wk: WeekOnPlan | null }) {
  const { data, ctx, phone, wk, next } = props;
  // A planned next stretch runs the axis on to its end, as a second band.
  const st = next ? { ...props.axis, end: next.end } : props.axis;
  const nav = useNav();
  const on = useToday();
  const { clock } = useApp();
  const [open, setOpen] = useState<string | null>(null);
  const rows: (StretchRow & { inNext?: string[] })[] = next ? withNext(data, props.st, next, ctx) : stretchRows(data, props.st, ctx);
  const others = data.plans.filter((p) => p.project.state === 'active' || p.project.state === 'paused').length - rows.length;
  const week = thisWeek(clock);
  // On desktop, aims this week get a column of their own after the timeline.
  const aims = !phone && rows.some((r) => wk?.aims[r.plan.project.id]);
  return (
    <section className={`card stproj${aims ? ' staims' : ''}`} aria-label={props.label}>
      <div className="sthead">
        <h2>Projects</h2>
        <Axis st={st} week={week} next={next} />
        {aims && (
          <span className="stweekhead" aria-hidden="true">
            Aim this week
          </span>
        )}
      </div>
      {rows.length === 0 && <p className="small quiet">No milestones in this plan.</p>}
      {rows.map((row) => {
        const { project } = row.plan;
        const isOpen = open === project.id;
        const aim = wk?.aims[project.id];
        // The words shown, in their order, then what only the timeline shows (WCAG 2.5.3 Label in Name).
        const inNext = row.inNext?.length ? `Next stretch: ${row.inNext.join(', ')}` : '';
        const name = [`${project.title}, ${plural(row.tasks, 'task')}`, row.st.pill, row.next.text, aim?.text, row.span, inNext].filter(Boolean).join('. ');
        return (
          <div key={project.id} className="strowwrap">
            <button
              type="button"
              className={`strow${isOpen ? ' open' : ''}`}
              aria-label={name}
              {...(phone ? {} : { 'aria-expanded': isOpen })}
              onClick={() => (phone ? nav.go('plan', { project: project.id }) : setOpen(isOpen ? null : project.id))}
            >
              <span className="stname">
                <span className="stline">
                  <span className="strong grow">
                    <KindMark kind="project" />
                    {project.title}
                  </span>{' '}
                  <span className="sttasks">
                    {plural(row.tasks, 'task')}
                    {/* Phone opens the project's page; desktop opens it in place, under the row. */}
                    <Icon name={phone ? 'chevron-right' : isOpen ? 'chevron-up' : 'chevron-down'} size="text" />
                  </span>
                </span>{' '}
                <span className="stnext">
                  <Pill tone={row.st.tone}>{row.st.pill}</Pill>{' '}
                  <span>{row.next.text}</span>
                </span>{' '}
                {phone && aim && <span className="stweekline">{aim.text}</span>}
              </span>{' '}
              <span className="sttime">
                <Track row={row} st={st} on={on} week={week} next={next} />
                <span className="stspanline small" aria-hidden="true">
                  {spanLine(row)}
                  {inNext && ` · ${inNext}`}
                </span>
              </span>
              {aims && (
                <span className="stweekcol">
                  {aim && (
                    <>
                      <AimBar aim={aim} />
                      <span className="small">{aim.text}</span>
                    </>
                  )}
                </span>
              )}
            </button>
            {isOpen && (
              <div className="stdetail">
                <ProjectBody plan={row.plan} ctx={ctx} goals={data.objectives} colourOf={(tag) => colourOf(tag, data.settings)} />
              </div>
            )}
          </div>
        );
      })}
      {rows.length > 0 && <TimelineKey marks={rows.flatMap((r) => r.marks.map((m) => m.state))} today={on >= st.start && on <= st.end} />}
      {others > 0 && (
        <button type="button" className="stmore" onClick={() => nav.go('goals')}>
          <span className="grow">{`${plural(others, 'more project')} in Goals`}</span>
          <Icon name="chevron-right" size={16} />
        </button>
      )}
    </section>
  );
}

/** One offs dated in the stretch, and practices: each opens as it does everywhere. */
function OneOffsAndPractices(props: { data: PlanData; st: Stretch; wk: WeekOnPlan | null }) {
  const openTask = useOpenTask();
  const openPractice = useOpenPractice();
  const oneOffs = oneOffsIn(props.data.oneOffs, props.st);
  const practices = props.data.practices.filter((p) => p.state === 'active');
  // A one off is work, so its row takes the dotted kind edge; a practice's own row leads with its KindMark.
  const row = (key: string, kind: 'oneoff' | 'practice', name: string, meta: string, onClick: () => void) => (
    <button key={key} type="button" className={`stitem k-${kind}`} aria-label={`${name}, ${meta}`} onClick={onClick}>
      {kind === 'practice' && <KindMark kind="practice" />}
      <span className="stitemtext">
        <span className="grow">{name}</span>{' '}
        <span className="small quiet">{meta}</span>
      </span>
    </button>
  );
  return (
    <div className="stpair">
      {oneOffs.length > 0 && (
        <section className="card stlist" aria-label="One offs">
          <h2>One offs</h2>
          {oneOffs.map((t) => row(t.id, 'oneoff', t.title, oneOffWhen(t), () => openTask(t.id)))}
        </section>
      )}
      {practices.length > 0 && (
        <section className="card stlist" aria-label="Practices">
          <h2>Practices</h2>
          {practices.map((p) => {
            const week = props.wk?.practices[p.id];
            return row(p.id, 'practice', p.title, `${practiceRule(p)}${week ? ` · ${week}` : ''}`, () => openPractice({ practice: p.id }));
          })}
        </section>
      )}
    </div>
  );
}

/** This week under the stretch: a row that opens Today on phone, a card with Open Week beside the stretch on desktop. */
function ThisWeek(props: { wk: WeekOnPlan; phone: boolean }) {
  const { wk, phone } = props;
  const nav = useNav();
  const meta = `${wk.range} · ${wk.planned ? 'Planned' : 'Not planned'}`;
  const missed = wk.missed ? `${plural(wk.missed, 'block')} to answer` : '';
  const toToday = () => nav.go('today', wk.missed ? { open: 'to-schedule' } : {});
  // Each ends in a space, not drawn at the end of its line, so the row's words read apart (WCAG 2.5.3 Label in Name).
  const due = wk.due ? (
    <span className="stdue">
      {'Due: '}
      <MilestoneDiamond state={{ on: true }} />
      {`${wk.due} `}
    </span>
  ) : (
    <span className="stdue">Nothing due </span>
  );
  // On phone the card is one button, so its title is drawn at Heading, not a heading inside it.
  const head = (
    <span className="stweekname">
      <span className="stweektitle">This week</span> <span className="small quiet">{meta}</span>{' '}
    </span>
  );
  if (phone) {
    return (
      <button
        type="button"
        className="card stweekrow"
        // The words shown, in their order (WCAG 2.5.3 Label in Name).
        aria-label={`This week, ${wk.range}, ${wk.planned ? 'Planned' : 'Not planned'}. ${wk.due ? `Due: ${wk.due}` : 'Nothing due'}.${missed ? ` ${missed}.` : ''} Today${wk.missed ? ', with To schedule' : ''}`}
        onClick={toToday}
      >
        <span className="stweektext">
          {head}
          {due}
          {missed && (
            <span className="stmissed">
              <Icon name="no-answer" size={16} />
              {missed}
            </span>
          )}
        </span>{' '}
        <span className="stgo">
          Today
          <Icon name="chevron-right" size={16} />
        </span>
      </button>
    );
  }
  return (
    <section className="card stweekcard" aria-label="This week">
      <Head title="This week" meta={meta}>
        <Button type="button" onClick={() => nav.go('week')}>
          Open Week
        </Button>
      </Head>
      {due}
      {missed && (
        <span className="stmissed">
          <Icon name="no-answer" size={16} />
          <Button type="button" variant="link" onClick={toToday}>
            {missed}
          </Button>
        </span>
      )}
    </section>
  );
}

export function PlanPage(props: { data: PlanData; layout: Layout; params: RouteParams }) {
  const { data } = props;
  const { settings } = data;
  const phone = props.layout === 'phone';
  const { clock } = useApp();
  const nav = useNav();
  const on = useToday();
  // Planning begun on another device counts as under way here too.
  const flow = withProgress(usePlanFlow(), settings, on);
  const where = whereNow(settings, on, flow);
  const [editing, setEditing] = useState(props.params.cadence === 'edit');
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  const save = useMutation((w, fields: Fields<'settings'>) => updateSettings(w, fields));
  const planning = useStretchPlanning();
  const act = usePlanningActions();
  const ctx = planContext(data, clock, false);
  const pw = useQuery((sql, c) => loadPlanWeek(sql, c), [thisWeek(clock)]).data;
  const wk = useMemo(() => (pw ? weekOnPlan(pw, data, planContext(data, clock, false)) : null), [pw, data, clock]);
  // Drawn once This week's card and the stretch's planning, each read on its own, are in.
  useDrawnMark('plan', !!pw && planning.loaded);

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
  const shown = cur && firstPlan ? firstStretch(settings, cur, on, flow) : cur;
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

  const counts = cur && stretchCounts(data, cur, ctx);
  const week = shown && stretchWeek(shown, on);
  const name = cur ? 'This stretch' : cadence || planned ? 'Next stretch' : ever ? 'No stretch now' : 'No stretch yet';
  const card = (
    <section className="card stcard" aria-label={name}>
      {cur || cadence || planned ? (
        <>
          <Head title={cur ? 'This stretch' : 'Next stretch'} meta={`${range(shown ?? next)}${cadence ? ` · ${cadenceLabel(settings.plan_cadence)}` : ''}`} />
          {cur && week && counts ? (
            <>
              <p className="small stcounts">
                <span>
                  {`Week ${week.week} of ${week.weeks}`}
                  {counts.total > 0 && ` · ${counts.done} of ${plural(counts.total, 'milestone')} done`}
                  {counts.total > 0 && lastWeek && !planned && counts.total > counts.done && `, ${counts.total - counts.done} open`}
                </span>
                {counts.total > 0 && !(lastWeek && !planned) && counts.late > 0 && (
                  <>
                    {' '}
                    <Pill tone="red">
                      <Icon name="warning" size="text" />
                      {`${counts.late} overdue`}
                    </Pill>
                  </>
                )}
              </p>
              <p className="small">
                {firstPlan ? 'Not planned yet' : cadence && (planned || !lastWeek) ? `Next planning ${dayDate(planningOpens(planned ? next : cur))}` : `Ends ${dayDate(cur.end)}`}
              </p>
            </>
          ) : (
            <p className="small">{`Starts ${dayDate(next.start)}`}</p>
          )}
          {planning.at && <p className="small">{planning.at}</p>}
        </>
      ) : (
        <Head title={name} />
      )}
      {cta && (
        <div>
          <Button variant="primary" type="button" onClick={cta.run}>
            {cta.label}
          </Button>
        </div>
      )}
    </section>
  );

  return (
    <div className={`${phone ? 'stack' : 'wide stack'} planpage`}>
      <div className="plantitle">
        <h1>Plan</h1>
        {entries.length > 0 && (
          <Button
            variant="icon"
            icon="more"
            label="More for Plan"
            aria-haspopup="menu"
            aria-expanded={!!menuAt}
            type="button"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenuAt({ x: r.right - 280, y: r.bottom + 8, from: e.currentTarget });
            }}
          />
        )}
      </div>
      {editing && (
        <CadenceEditor
          settings={settings}
          cur={cur}
          on={on}
          onClose={() => setEditing(false)}
          onRestart={() => {
            beginFlow({ restart: true, changes: [] });
            nav.openFlow('plan');
          }}
        />
      )}
      {menuAt && (
        <Menu
          label="More for Plan"
          entries={entries}
          at={menuAt}
          onClose={() => {
            menuAt.from.focus({ preventScroll: true });
            setMenuAt(null);
          }}
          onChoose={(id) => {
            menuAt.from.focus({ preventScroll: true });
            setMenuAt(null);
            if (id === 'cadence') setEditing(true);
            if (id === 'early' || id === 'plain') open();
          }}
        />
      )}
      {phone ? (
        <>
          {card}
          {wk && <ThisWeek wk={wk} phone />}
        </>
      ) : (
        <div className="sttop">
          {card}
          {wk && <ThisWeek wk={wk} phone={false} />}
        </div>
      )}
      {/* With no stretch now, a planned one's projects take the timeline on their own. */}
      {(cur || planned) && (
        <StretchProjects
          data={data}
          st={cur ?? next}
          axis={shown ?? cur ?? next}
          next={cur && planned && next.start !== cur.start ? next : null}
          label={cur ? 'Projects in this stretch' : 'Projects in the next stretch'}
          ctx={ctx}
          phone={phone}
          wk={wk}
        />
      )}
      {cur && <OneOffsAndPractices data={data} st={cur} wk={wk} />}
    </div>
  );
}

