// The Plan page: the stretch, with at most one button by where planning stands, this week, then every goal with its
// projects, practices and own tasks (OnePage.tsx), and the next stretch's plan once it's planned. A project opens on its
// own page on phone and in place on desktop, where milestones and aims change.

import { useMemo, useState } from 'react';
import { addDays, addMonths, thisWeek } from '../../../core/dates';
import { cadenceLabel, planningOpens } from '../../../core/plan';
import type { Stretch } from '../../../core/plan';
import { updateSettings } from '../../../core/records';
import type { Fields } from '../../../core/types';
import { useDrawnMark } from '../../app/drawn';
import { useNav } from '../../app/nav';
import type { Layout, RouteParams } from '../../app/registry';
import { useLargeText } from '../../app/largeText';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { Menu } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { diamondClass, MilestoneDiamond } from '../../components/MilestoneDiamond';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { InfoTip } from '../../components/ds/InfoTip';
import { usePlanningActions } from '../../components/planning/usePlanning';
import { useStretchPlanning } from '../../components/planning/useStretchPlanning';
import { CadenceEditor } from './Cadence';
import { loadPlanWeek } from './data';
import type { PlanData } from './data';
import { adoptProgress, beginFlow, readFlow, usePlanFlow, withProgress } from './flowState';
import { dayDate, firstStretch, planContext, planGroups, range, stretchCounts, stretchRows, stretchWeek, weekOnPlan, whereNow } from './model';
import type { PlanGroup, WeekOnPlan } from './model';
import { ByGoal, ByWhen, needsALook, NeedsCard, planOption } from './OnePage';
import { plural } from './Timeline';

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

/**
 * This week under the stretch: a row that opens Today on phone, a card with Open Week beside the stretch on desktop.
 * With inCard, the phone's row is the foot of the stretch's own card.
 */
function ThisWeek(props: { wk: WeekOnPlan; phone: boolean; inCard?: boolean }) {
  const { wk, phone } = props;
  const nav = useNav();
  // In the stretch's card, Not planned goes on the line under, since Today is on this one.
  const below = props.inCard && !wk.planned;
  const meta = below ? wk.range : `${wk.range} · ${wk.planned ? 'Planned' : 'Not planned'}`;
  const state = below ? 'Not planned · ' : '';
  const missed = wk.missed ? plural(wk.missed, 'missed block') : '';
  const toToday = () => nav.go('today', wk.missed ? { open: 'to-schedule' } : {});
  // Each ends in a space, not drawn at the end of its line, so the row's words read apart (WCAG 2.5.3 Label in Name).
  const due = wk.due ? (
    <span className="stdue">
      {`${state}Due: `}
      <MilestoneDiamond state={{ on: true }} />
      {`${wk.due} `}
    </span>
  ) : (
    <span className="stdue">{`${state}Nothing due `}</span>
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
        className={props.inCard ? 'stweekrow pgweek' : 'card stweekrow'}
        // The words shown, in their order (WCAG 2.5.3 Label in Name).
        aria-label={`This week, ${wk.range}, ${wk.planned ? 'Planned' : 'Not planned'}. ${wk.due ? `Due: ${wk.due}` : 'Nothing due'}.${missed ? ` ${missed}.` : ''} Today${wk.missed ? ', with Unscheduled' : ''}`}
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
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  // A project pressed at the top opens in its goal.
  const [jump, setJump] = useState<{ id: string } | null>(null);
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
  const late = !!counts && counts.total > 0 && !(lastWeek && !planned) && counts.late > 0;
  const byWhen = planOption() === 'b';
  // On phone the stretch and this week share one card, each a line of its name and dates over its small print.
  const compact = phone && !byWhen;
  const large = useLargeText();
  const name = cur ? 'This stretch' : cadence || planned ? 'Next stretch' : ever ? 'No stretch now' : 'No stretch yet';
  const cadenceAfter = compact && cadence ? ` · ${cadenceLabel(settings.plan_cadence)}` : '';
  const card = (
    <section className={compact ? 'stcard' : 'card stcard'} aria-label={name}>
      {cur || cadence || planned ? (
        <>
          {compact ? (
            <h2>
              {cur ? 'This stretch' : 'Next stretch'} <span className="quiet">{range(shown ?? next)}</span>
            </h2>
          ) : (
            <>
              <div className="stlabel small">{`${cur ? 'This stretch' : 'Next stretch'}${cadence ? ` · ${cadenceLabel(settings.plan_cadence)}` : ''}`}</div>
              <h2>{range(shown ?? next)}</h2>
            </>
          )}
          {cur && week && counts ? (
            <>
              <p className="small">
                {[
                  `Week ${week.week} of ${week.weeks}`,
                  counts.total > 0 && ` · ${counts.done} of ${plural(counts.total, 'milestone')} done`,
                  counts.total > 0 && lastWeek && !planned && counts.total > counts.done && `, ${counts.total - counts.done} open`,
                  late && ' · ',
                ]
                  .filter(Boolean)
                  .join('')}
                {late && <span className="latetext">{`${counts.late} late`}</span>}
              </p>
              <p className="small">{cadence && (planned || !lastWeek) ? `Next planning ${dayDate(planningOpens(planned ? next : cur))}` : `Ends ${dayDate(cur.end)}`}{cadenceAfter}</p>
            </>
          ) : (
            <p className="small">{`Starts ${dayDate(next.start)}`}{cadenceAfter}</p>
          )}
          {planning.at && <p className="small">{planning.at}</p>}
        </>
      ) : (
        <div className="row stnone">
          <h2>{name}</h2>
          {!ever && (
            <InfoTip label="About stretches">A stretch is the time between planning ahead. Projects keep their own dates, and changing this never moves one.</InfoTip>
          )}
        </div>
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

  // With no stretch, projects show over the months a new one would take.
  const shownSt = cur ?? { start: on, end: addMonths(on, 3) };
  const rows = stretchRows(data, shownSt, ctx);
  const Option = byWhen ? ByWhen : ByGoal;
  const nextPlan = planned && next.start !== cur?.start && <NextPlan data={data} st={next} phone={phone} />;
  const needs = byWhen ? [] : needsALook(rows);
  const needsCard = needs.length > 0 && <NeedsCard rows={needs} phone={phone} onOpen={(id) => (phone ? nav.go('plan', { project: id }) : setJump({ id }))} />;

  return (
    <div className={`${phone ? 'stack' : 'wide stack'} planpage${large && !byWhen ? ' pgbig' : ''}`}>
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
          {compact ? (
            <div className="card pgtop">
              {card}
              {wk && <ThisWeek wk={wk} phone inCard />}
            </div>
          ) : (
            <>
              {card}
              {wk && <ThisWeek wk={wk} phone />}
            </>
          )}
          {needsCard}
        </>
      ) : (
        <div className={`sttop${needsCard ? ' three' : ''}`}>
          {card}
          {wk && <ThisWeek wk={wk} phone={false} />}
          {needsCard}
        </div>
      )}
      <Option data={data} rows={rows} st={shownSt} ctx={ctx} phone={phone} wk={wk} show={props.params.show} jump={jump} next={nextPlan} />
      {byWhen && nextPlan}
    </div>
  );
}

