// The Plan page: the stretch, with at most one button by where planning stands, then every project in the stretch's
// plan on one timeline, then its one offs and practices, and the next stretch's plan once it's planned. Nothing here
// changes a plan: a project opens on its own page on phone and in place on desktop, where milestones and aims change.

import { grouped, KindHead, KindIcon, kindOption, KindSlot, minutesOf, rowMarks, WeekRing } from '../../components/ds/KindMock';
import { KIND_WORD } from '../../components/blocks/describe';
import { useId, useMemo, useState } from 'react';
import { addDays, formatMonth, thisWeek } from '../../../core/dates';
import { cadenceLabel, planningOpens } from '../../../core/plan';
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
import { diamondClass, MilestoneDiamond, TimelineDiamond } from '../../components/MilestoneDiamond';
import { Pill } from '../../components/Pill';
import { useOpenTask } from '../../components/task/TaskName';
import { axisMonths, axisPercent } from '../../components/TimelineBar';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { usePlanningActions } from '../../components/planning/usePlanning';
import { useStretchPlanning } from '../../components/planning/useStretchPlanning';
import { ProjectBody } from '../goals/ProjectView';
import { CadenceEditor } from './Cadence';
import { loadPlanWeek } from './data';
import type { PlanData } from './data';
import { adoptProgress, beginFlow, readFlow, usePlanFlow, withProgress } from './flowState';
import { dayDate, firstStretch, oneOffsIn, oneOffWhen, planContext, planGroups, range, stretchCounts, stretchRows, stretchWeek, weekOnPlan, whereNow } from './model';
import type { PlanGroup, StretchRow, WeekAim, WeekOnPlan } from './model';

export function Diamond(props: { cls: string; phone: boolean }) {
  return props.phone ? (
    <span className={`msdia ${props.cls}`.trim()} aria-hidden="true" />
  ) : (
    <span className="pkey" aria-hidden="true">
      <span className={`pdot ${props.cls}`.trim()} />
    </span>
  );
}

function GroupList(props: { groups: PlanGroup[]; phone: boolean }) {
  return (
    <>
      {props.groups.map((g) => (
        <div key={g.key} className="planshow">
          <h3 className={g.oneOffs ? 'mhead' : undefined}>{g.title}</h3>
          {g.items.map((it) => (
            <div key={it.key} className="planshowrow small">
              <Diamond cls={g.oneOffs ? 'oo' : diamondClass(it.state)} phone={props.phone} />
              <span className="grow">{it.name}</span>
              <span className={it.late ? 'latetext' : 'quiet'}>{it.when}</span>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/** The next stretch's plan, read only, once it's planned. */
function NextPlan(props: { data: PlanData; st: Stretch; phone: boolean }) {
  const { clock } = useApp();
  const groups = planGroups(props.data, props.st, planContext(props.data, clock, false));
  const label = `Next stretch, ${range(props.st)}`;
  return (
    <section className="card stack8" aria-label={label}>
      <h2>{label}</h2>
      {groups.length ? <GroupList groups={groups} phone={props.phone} /> : <p className="small quiet">No milestones in this plan.</p>}
    </section>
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
function Track(props: { row: StretchRow; st: Stretch; on: string; week: LocalDate }) {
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
      {from <= to && <span className={cls} style={{ left: `${left}%`, width: `${Math.max(0, pos(addDays(to, 1)) - left)}%` }} />}
      {/* Over the span, which shows through it. */}
      {col && <i className="stweek" style={{ left: `${col.left}%`, width: `${col.width}%` }} />}
      {row.marks.map((m) => (
        <TimelineDiamond key={m.key} percent={pos(m.date)} state={m.state} />
      ))}
      {/* Today's line runs through the middle of today. */}
      <i className="gtoday sttoday" style={{ left: `${(pos(props.on) + pos(addDays(props.on, 1))) / 2}%` }} />
    </div>
  );
}

function Axis(props: { st: Stretch; week: LocalDate }) {
  const col = weekColumn(props.st, props.week);
  return (
    <div className="staxis" aria-hidden="true">
      {col && (
        <b className="staxisweek" style={{ left: `${col.left + col.width / 2}%` }}>
          This week
        </b>
      )}
      {axisMonths(props.st).map((m) => (
        <span key={m} style={{ left: `${axisPercent(props.st, m)}%` }}>
          {formatMonth(m)}
        </span>
      ))}
    </div>
  );
}

const Legend = () => (
  <div className="stlegend small" aria-hidden="true">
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
      <i className="sttodaykey" />
      Today
    </span>
  </div>
);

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

/** Every project in the stretch's plan on one timeline. A row opens its project: its page on phone, in place on desktop. */
function StretchProjects(props: { data: PlanData; st: Stretch; ctx: PlanContext; phone: boolean; wk: WeekOnPlan | null }) {
  const { data, st, ctx, phone, wk } = props;
  const nav = useNav();
  const on = useToday();
  const { clock } = useApp();
  const [open, setOpen] = useState<string | null>(null);
  const rows = stretchRows(data, st, ctx);
  const others = data.plans.filter((p) => p.project.state === 'active' || p.project.state === 'paused').length - rows.length;
  const week = thisWeek(clock);
  // On desktop, aims this week get a column of their own after the timeline.
  const aims = !phone && rows.some((r) => wk?.aims[r.plan.project.id]);
  return (
    <section className={`card stproj${aims ? ' staims' : ''}`} aria-label="Projects in this stretch">
      <div className="sthead">
        {grouped ? <KindHead kind="project" level={2} className="sttitle" /> : <h2 className="sttitle">Projects</h2>}
        <Axis st={st} week={week} />
        {aims && (
          <span className="sttitle stweekhead" aria-hidden="true">
            This week
          </span>
        )}
      </div>
      {rows.length === 0 && <p className="small quiet">No milestones in this plan.</p>}
      {rows.map((row) => {
        const { project } = row.plan;
        const isOpen = open === project.id;
        const aim = wk?.aims[project.id];
        // The words shown, in their order, then what only the timeline shows (WCAG 2.5.3 Label in Name).
        const name = `${project.title}, ${plural(row.tasks, 'task')}. ${row.st.pill}. ${row.next.text}. ${aim ? `${aim.text}. ` : ''}${row.span}`;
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
                  <span className="strong grow">{project.title}</span>{' '}
                  <span className="sttasks">
                    {plural(row.tasks, 'task')}
                    <Icon name={!phone && isOpen ? 'chevron-down' : 'chevron-right'} size={16} />
                  </span>
                </span>{' '}
                <span className="stnext">
                  <Pill tone={row.st.tone}>{row.st.pill}</Pill>{' '}
                  <span className={row.next.late ? 'latetext' : undefined}>{row.next.text}</span>
                </span>{' '}
                {phone && aim && <span className="stweekline">{aim.text}</span>}
              </span>{' '}
              <Track row={row} st={st} on={on} week={week} />{' '}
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
      {others > 0 && (
        <button type="button" className="stmore" onClick={() => nav.go('goals')}>
          <span className="grow">{`${plural(others, 'more project')} in Goals`}</span>
          <Icon name="chevron-right" size={16} />
        </button>
      )}
      {rows.length > 0 && <Legend />}
    </section>
  );
}

/** One offs dated in the stretch, and practices: each opens as it does everywhere. */
function OneOffsAndPractices(props: { data: PlanData; st: Stretch; wk: WeekOnPlan | null }) {
  const openTask = useOpenTask();
  const openPractice = useOpenPractice();
  const oneOffs = oneOffsIn(props.data.oneOffs, props.st);
  const practices = props.data.practices.filter((p) => p.state === 'active');
  // Mock (kind marks, c): each card is named by its heading, so it's announced once.
  const ooHead = useId();
  const prHead = useId();
  const named = (id: string, label: string) => (grouped ? { 'aria-labelledby': id } : { 'aria-label': label });
  // Mock (kind marks): a row's mark by option: a's and c's KindMark, none in cs (its heading carries it), b's icon and
  // d's week ring on practices.
  const mark = (dot: string, meta: string) => {
    if (!kindOption) return <i className={`stdot ${dot}`} aria-hidden="true" />;
    if (rowMarks) return <KindSlot kind={dot === 'pr' ? 'practice' : 'oneoff'} />;
    if (kindOption === 'cs') return null;
    if (dot !== 'pr') return <i className={`stdot ${dot}`} aria-hidden="true" />;
    if (kindOption === 'b') return <KindIcon kind="practice" />;
    if (kindOption === 'd') {
      const week = /(\S+(?: \S+m)?) of (\S+(?: \S+m)?) this week/.exec(meta);
      return week ? <WeekRing spent={minutesOf(week[1]!)} target={minutesOf(week[2]!)} /> : null;
    }
    return null;
  };
  const row = (key: string, dot: string, name: string, meta: string, onClick: () => void) => (
    <button key={key} type="button" className="stitem" aria-label={kindOption ? `${name}, ${dot === 'pr' ? KIND_WORD.practice : KIND_WORD.one_off}, ${meta}` : `${name}, ${meta}`} onClick={onClick}>
      {mark(dot, meta)}
      <span className="stitemtext">
        <span className="grow">{name}</span>{' '}
        <span className="small quiet">{meta}</span>
      </span>
      <Icon name="chevron-right" size={16} />
    </button>
  );
  return (
    <div className="stpair">
      {oneOffs.length > 0 && (
        <section className="card stlist" {...named(ooHead, 'One offs')}>
          {grouped ? <KindHead kind="oneoff" level={2} className="sttitle" id={ooHead} /> : <h2 className="sttitle">One offs</h2>}
          {oneOffs.map((t) => row(t.id, 'oo', t.title, oneOffWhen(t), () => openTask(t.id)))}
        </section>
      )}
      {practices.length > 0 && (
        <section className="card stlist" {...named(prHead, 'Practices')}>
          {grouped ? <KindHead kind="practice" level={2} className="sttitle" id={prHead} /> : <h2 className="sttitle">Practices</h2>}
          {practices.map((p) => {
            const week = props.wk?.practices[p.id];
            return row(p.id, 'pr', p.title, `${practiceRule(p)}${week ? ` · ${week}` : ''}`, () => openPractice({ practice: p.id }));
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
  const missed = wk.missed ? plural(wk.missed, 'missed block') : '';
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
  const head = (
    <span>
      <span className="strong">This week</span> <span className="quiet">{meta}</span>{' '}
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
      <div className="stweektop">
        {head}
        <Button type="button" onClick={() => nav.go('week')}>
          Open Week
        </Button>
      </div>
      {due}
      {missed && (
        <span className="stmissed">
          <Icon name="no-answer" size={16} />
          <button type="button" className="link" onClick={toToday}>
            {missed}
          </button>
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
  const [about, setAbout] = useState(false);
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
  const week = cur && stretchWeek(cur, on);
  const name = cur ? 'This stretch' : cadence || planned ? 'Next stretch' : ever ? 'No stretch now' : 'No stretch yet';
  const card = (
    <section className="card stcard" aria-label={name}>
      {cur || cadence || planned ? (
        <>
          <div className="stlabel small">{`${cur ? 'This stretch' : 'Next stretch'}${cadence ? ` · ${cadenceLabel(settings.plan_cadence)}` : ''}`}</div>
          <h2>{range(shown ?? next)}</h2>
          {cur && week && counts ? (
            <>
              <p className="small">
                {`Week ${week.week} of ${week.weeks}`}
                {counts.total > 0 && ` · ${counts.done} of ${plural(counts.total, 'milestone')} done`}
                {counts.total > 0 && lastWeek && !planned && counts.total > counts.done && `, ${counts.total - counts.done} open`}
                {counts.total > 0 && !(lastWeek && !planned) && counts.late > 0 && (
                  <>
                    {' · '}
                    <span className="latetext">{`${counts.late} late`}</span>
                  </>
                )}
              </p>
              <p className="small">{cadence && (planned || !lastWeek) ? `Next planning ${dayDate(planningOpens(planned ? next : cur))}` : `Ends ${dayDate(cur.end)}`}</p>
            </>
          ) : (
            <p className="small">{`Starts ${dayDate(next.start)}`}</p>
          )}
          {planning.at && <p className="small">{planning.at}</p>}
        </>
      ) : (
        <>
          <div className="row stnone">
            <h2>{name}</h2>
            {!ever && (
              <button type="button" className="stinfo" aria-label="About stretches" aria-expanded={about} onClick={() => setAbout(!about)}>
                <Icon name="info" />
              </button>
            )}
          </div>
          {about && <p className="small quiet">A stretch is the time between planning ahead. Projects keep their own dates, and changing this never moves one.</p>}
        </>
      )}
      {editing ? (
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
      ) : (
        cta && (
          <div>
            <Button variant="primary" type="button" onClick={cta.run}>
              {cta.label}
            </Button>
          </div>
        )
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
      {cur && <StretchProjects data={data} st={cur} ctx={ctx} phone={phone} wk={wk} />}
      {cur && <OneOffsAndPractices data={data} st={cur} wk={wk} />}
      {planned && next.start !== cur?.start && <NextPlan data={data} st={next} phone={phone} />}
    </div>
  );
}

