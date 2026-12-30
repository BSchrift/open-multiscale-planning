// A project with milestones shows them on its own dates: the whole project, each milestone's diamond, a bar only
// for one with a start date, and the implicit Done last. Filled means done, so a bar filled short of
// today's line is behind.

import { formatDate, formatMinutes, formatMonth, today } from '../../../core/dates';
import { doneInPlan, effectiveDue, msInPlan, msReached, planStretch, sortedMilestones } from '../../../core/plan';
import type { PlanContext, ProjectPlan } from '../../../core/plan';
import { shareDone } from '../../../core/status';
import type { ProjectStatus } from '../../../core/status';
import { diamondFor, doneDiamond } from '../../components/editors';
import { MilestoneDiamond, TimelineDiamond } from '../../components/MilestoneDiamond';
import type { DiamondState } from '../../components/MilestoneDiamond';
import { axisMonths, axisPercent } from '../../components/TimelineBar';

interface Row {
  key: string;
  label: string;
  state: string;
  diamond?: DiamondState;
  late?: boolean;
  bar?: { left: number; width: number; fill: number; cls: string };
  dot?: number;
}

/** '1h done, 8h left, 2 with no estimate', or '2 of 5 tasks done' when no task has an estimate. */
const workWords = (st: ProjectStatus) => st.tasksDone ?? `${formatMinutes(st.doneMin)} done, ${st.leftWords}`;

/** How a project is going, once it has started: this timeline when it has milestones, else a bar of the work done. */
export function ProjectProgress(props: { plan: ProjectPlan; ctx: PlanContext; st: ProjectStatus }) {
  const { plan, st } = props;
  if (st.pill === 'Not started') return null;
  if (plan.milestones.some((m) => !m.dropped_at)) return <ProjectTimeline {...props} />;
  return (
    <div className="stack8">
      <div className="small">{workWords(st)}</div>
      <div className="prog" role="img" aria-label={`${st.pct}% done${plan.project.state === 'paused' ? '' : `, ${st.expected}% expected by now`}`}>
        <span style={{ width: `${st.pct}%` }} />
        {plan.project.state !== 'paused' && <i style={{ left: `${st.expected}%` }} />}
      </div>
    </div>
  );
}

export function ProjectTimeline(props: { plan: ProjectPlan; ctx: PlanContext; st: ProjectStatus }) {
  const { plan, ctx, st } = props;
  const { project } = plan;
  const on = today(ctx.clock);
  const axis = { start: project.start, end: project.end };
  const pos = (d: string) => axisPercent(axis, d);
  const stretch = planStretch(ctx.settings, on, ctx.planning);

  const rows: Row[] = [
    {
      key: 'whole',
      label: 'Whole project',
      state: workWords(st),
      bar: { left: 0, width: 100, fill: st.pct, cls: 'whole' },
    },
  ];
  for (const m of sortedMilestones(plan, ctx).filter((x) => !x.dropped_at)) {
    const due = effectiveDue(plan, m, ctx);
    const met = msReached(plan, m);
    const late = st.late?.id === m.id;
    const fill = met ? 100 : shareDone(plan.tasks.filter((t) => t.milestone_id === m.id));
    const state = met ? 'done' : late ? `overdue since ${formatDate(due)}` : `${m.due ? 'due' : 'by'} ${formatDate(due)}${msInPlan(plan, m, stretch) ? ', in the plan' : ''}`;
    const end = late ? Math.max(pos(due), pos(on)) : pos(due);
    rows.push({
      key: m.id,
      label: m.title,
      state: fill && !met ? `${state}, ${fill}% done` : state,
      diamond: diamondFor(plan, m, ctx),
      late,
      dot: pos(due),
      ...(m.start ? { bar: { left: pos(m.start), width: Math.max(1, end - pos(m.start)), fill, cls: late ? 'late' : '' } } : {}),
    });
  }
  // The implicit Project end closes the list at the project's end, with the tasks that have no milestone.
  const fill = shareDone(plan.tasks.filter((t) => !t.milestone_id));
  const done = `due ${formatDate(project.end)}${doneInPlan(plan, stretch) ? ', in the plan' : ''}`;
  const doneMark = doneDiamond(plan, ctx);
  rows.push({ key: 'done', label: 'Project end', state: fill ? `${done}, ${fill}% done` : done, diamond: doneMark, late: !!doneMark.late, dot: 100 });

  // The key's Overdue is filled as the timeline's is: in the plan or not.
  const overdue = rows.find((r) => r.diamond?.late)?.diamond;

  const todayAt = on >= axis.start && on <= axis.end ? pos(on) : null;
  const alt = `${formatDate(project.start)} to ${formatDate(project.end)}, today is ${formatDate(on)}. ${rows
    .map((r) => `${r.diamond && r.key !== 'done' ? 'Milestone ' : ''}${r.label}, ${r.state}`)
    .join('. ')}.`;

  return (
    <div className="card stack">
      <div className="gantt" role="img" aria-label={alt}>
        <div className="gline" aria-hidden="true">
          <span />
          <div className="gtrack ghead">
            {axisMonths(axis).map((month) => (
              <span key={month} style={{ left: `${pos(month)}%` }}>
                {formatMonth(month)}
              </span>
            ))}
          </div>
        </div>
        {rows.map((r) => (
          <div key={r.key} className="gline" aria-hidden="true">
            <div className="glabel">
              <span className={r.late ? 'latetext' : r.key === 'whole' ? 'strong' : undefined}>
                {r.diamond && <MilestoneDiamond state={r.diamond} />}
                {r.label}
              </span>
              <span className="quiet gstate">{r.state}</span>
            </div>
            <div className="gtrack">
              {axisMonths(axis).map((month) => (
                <i key={month} className="gtick" style={{ left: `${pos(month)}%` }} />
              ))}
              {r.bar && (
                <div className={`gbar ${r.bar.cls}`.trim()} style={{ left: `${r.bar.left}%`, width: `${r.bar.width}%` }}>
                  <span style={{ width: `${r.bar.fill}%` }} />
                </div>
              )}
              {r.dot != null && <TimelineDiamond percent={r.dot} {...(r.diamond ? { state: r.diamond } : {})} />}
              {todayAt != null && <i className="gtoday" style={{ left: `${todayAt}%` }} />}
            </div>
          </div>
        ))}
      </div>
      <div className="ctkey small quiet" aria-hidden="true">
        <span>
          <MilestoneDiamond state={{ on: true }} />
          In this plan
        </span>
        <span>
          <MilestoneDiamond />
          Not in this plan
        </span>
        <span>
          <MilestoneDiamond state={{ met: true }} />
          Done
        </span>
        <span>
          <MilestoneDiamond state={{ late: true, on: overdue?.on ?? true }} />
          Overdue
        </span>
      </div>
    </div>
  );
}
