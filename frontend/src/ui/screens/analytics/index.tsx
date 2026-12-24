// Analytics: one week, or the current stretch (the last 8 weeks with no cadence). Every figure comes from
// core/analytics; this file only formats and draws it. A card, or a row, with nothing in it isn't drawn, and a week with
// nothing planned says so in one line.

import { useId, useState } from 'react';
import { loadAnalyticsData, raisedEstimates, stretchAnalytics, toggleAvoidedSlot, weekAnalytics } from '../../../core/analytics';
import type { Pattern, PracticeRow, ReliabilityCount, StretchAnalytics, TrendRow, WeekAnalytics } from '../../../core/analytics';
import { addDays, formatDate, formatDays, formatMinutes as hm, formatWeekRange, nowInstant, thisWeek, today, weekStart } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import { applyPlanChange, currentStretch } from '../../../core/plan';
import type { RecordWrite } from '../../../core/plan';
import { getSettings, listRecords, SETTINGS_ID, updateSettings } from '../../../core/records';
import type { AvoidedSlot, LocalDate } from '../../../core/types';
import { ONE_OFFS_BUCKET } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { plural } from '../../../core/words';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import type { Layout, ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { Said } from '../../components/Said';
import { useToast } from '../../components/Toast';
import { AnswerBadge, BarColumns, Button, Card, Empty, Meter, meterWords, PageHead, Segmented, TimeNav } from '../../components/ds';
import type { Answer } from '../../components/ds';
import './analytics.css';

type View = 'week' | 'stretch';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}%`;
type Kind = 'project' | 'practice' | 'oneoff';
const kindOf = (row: string): Kind => (row === ONE_OFFS_BUCKET ? 'oneoff' : 'project');

export default function Screen({ params, layout }: ScreenProps) {
  const day = useToday();
  const phone = layout === 'phone';
  const [view, setView] = useState<View>('week');
  const [picked, setPicked] = useState<LocalDate | null>(params.week && DATE_RE.test(params.week) ? weekStart(params.week) : null);

  const { data } = useQuery(
    async (sql, clock) => {
      const [records, settings] = await Promise.all([loadAnalyticsData(sql), getSettings(sql)]);
      const now = thisWeek(clock);
      const week = picked && picked < now ? picked : now;
      const stretch = currentStretch(settings, today(clock));
      const figures: WeekAnalytics | StretchAnalytics =
        view === 'week' ? weekAnalytics(records, clock, week) : stretchAnalytics(records, clock, stretch);
      return { view, figures, stretch, week, now, projects: records.projects };
    },
    [view, picked, day],
  );

  const tabs = (
    <Segmented<View>
      label="Analytics time range"
      options={[
        ['week', 'Week'],
        ['stretch', data && !data.stretch ? 'Last 8 weeks' : 'This stretch'],
      ]}
      value={view}
      onChange={setView}
    />
  );
  const wrapClass = phone ? 'stack analytics' : 'wrap stack24 analytics';

  // Same root and header while loading, so focus and the heading survive the first read.
  useDrawn('nav.analytics', !!data);
  useDrawnMark('analytics', !!data);
  if (!data) {
    return (
      <div className={wrapClass}>
        <PageHead title="Analytics" controls={tabs} />
      </div>
    );
  }
  // While a new view loads, data still holds the last one, so draw what it holds.
  const { figures, stretch, week, now } = data;
  const isWeek = data.view === 'week';
  const weeks = figures.trend.weeks;
  const range = isWeek ? formatWeekRange(week) : stretch ? formatDays(stretch.start, stretch.end) : formatDays(weeks[0]!, addDays(weeks.at(-1)!, 6));
  // As far back as there's a block to see.
  const first = figures.first_week && figures.first_week < now ? figures.first_week : now;
  const { time, reliability } = figures;
  const nothing = !time.planned_min && !time.delivered_min;
  const goals = time.rows.filter((r) => r.planned_min || r.delivered_min);
  const practices = figures.practices.filter((r) => r.spent_min || r.target_min);
  const total = meterWords({ value: time.delivered_min, total: time.planned_min, valueWord: 'worked', totalWord: 'planned' });

  return (
    <div className={wrapClass}>
      <PageHead
        title="Analytics"
        controls={tabs}
        meta={isWeek ? <TimeNav unit="week" at={week} current={now} first={first} last={now} onGo={setPicked} label={<span role="status">{range}</span>} /> : <span role="status">{range}</span>}
      />
      {nothing && (
        <Empty card>{`Nothing planned ${range}.`}</Empty>
      )}
      {!isWeek && <Patterns layout={layout} patterns={(figures as StretchAnalytics).patterns} projects={data.projects} />}
      {!nothing && (
        <Card title="Time by goal, and One offs" meta={<Said {...total} />} className="stack">
          {goals.map((r) => (
            <Meter key={r.id} named kind={kindOf(r.id)} label={r.name} value={r.delivered_min} total={r.planned_min} valueWord="worked" totalWord="planned" className={kindOf(r.id) === 'oneoff' ? 'apart' : ''} />
          ))}
        </Card>
      )}
      {!nothing && practices.length > 0 && (
        <Card title="Practices" className="stack">
          {practices.map((r) => (
            <Meter key={r.id} named kind="practice" label={r.name} value={r.spent_min} total={r.target_min} valueWord="worked" totalWord={aimed(r)} />
          ))}
        </Card>
      )}
      {reliability.project.total + reliability.one_offs.total > 0 && (
        <Card title="Reliability" meta={figures.unanswered > 0 && `${plural(figures.unanswered, 'block')} to answer`} className="stack">
          {reliability.project.total > 0 && <Reliability kind="project" name="Project tasks" count={reliability.project} />}
          {reliability.one_offs.total > 0 && <Reliability kind="oneoff" name="One offs" count={reliability.one_offs} />}
        </Card>
      )}
      {figures.trend.rows[0]!.bars.some((b) => b.min > 0) && <Trend layout={layout} figures={figures} isWeek={isWeek} delta={(r) => delta(r, isWeek, !!stretch)} />}
      <Stats layout={layout} figures={figures} />
    </div>
  );
}

/** What a practice's total is: a week's aim, or the weeks it's added up over. */
const aimed = (r: PracticeRow) => (r.weeks === 1 ? 'a week' : `over ${r.weeks} weeks`);

function delta(r: TrendRow, isWeek: boolean, hasStretch: boolean): { shown: string; said: string } | null {
  const same = (words: string) => ({ shown: words, said: words });
  const change = r.change_min;
  if (change === null) return isWeek ? null : same(hasStretch ? 'this stretch' : 'last 8 weeks');
  if (change === 0) return same('same as prior week');
  const by = Math.abs(change);
  return { shown: `${change > 0 ? '+' : '-'}${hm(by)} vs prior week`, said: `${minutesSaid(by)} ${change > 0 ? 'more' : 'less'} than the prior week` };
}

function Patterns(props: { layout: Layout; patterns: Pattern[]; projects: { id: string; title: string }[] }) {
  const toast = useToast();
  const { clock } = useApp();
  const [raised, setRaised] = useState<string[]>([]);
  const setAvoided = useMutation(async (w, change: (slots: AvoidedSlot[]) => AvoidedSlot[]) => {
    const was = (await getSettings(w.sql)).avoided_slots;
    await updateSettings(w, { avoided_slots: change(was) });
    return was;
  });
  // The project remembers the raise, so the work that led to it isn't offered again. It comes back with its reverse.
  const raise = useMutation(async (w, projectId: string, overPct: number) => {
    const tasks = raisedEstimates(await listRecords(w.sql, 'task'), projectId, overPct).map(({ id, ...fields }): RecordWrite => ({ type: 'task', id, fields }));
    return recorded(w.sql, await applyPlanChange(w, { writes: [...tasks, { type: 'project', id: projectId, fields: { estimates_raised_at: nowInstant(clock) } }] }));
  });

  const onToggle = async (p: Extract<Pattern, { kind: 'avoid' | 'avoided' }>) => {
    const was = await setAvoided.run((slots) => toggleAvoidedSlot(slots, p.slot));
    if (!was) return;
    toast.show(p.kind === 'avoid' ? 'Stopped suggesting those times.' : 'Suggesting those times again.', {
      // A plan change can't hold settings, so the undo puts them back with its own code, unchecked, and has no redo.
      step: { name: p.label, subject: { type: 'settings', id: SETTINGS_ID }, reverse: { writes: [] }, wrote: [], apply: (w) => updateSettings(w, { avoided_slots: was }).then(() => null) },
      focusUndo: true,
    });
  };

  const onRaise = async (p: Extract<Pattern, { kind: 'estimate' }>) => {
    const done = await raise.run(p.project_id, p.over_pct);
    if (!done) return;
    setRaised((r) => [...r, p.project_id]);
    toast.show('Estimates raised', {
      step: { name: p.label, subject: { type: 'project', id: p.project_id }, ...done, after: () => setRaised((r) => r.filter((id) => id !== p.project_id)) },
    });
  };

  const rows = [
    ...props.patterns
      .filter((p) => !(p.kind === 'estimate' && raised.includes(p.project_id)))
      .map((p) =>
        p.kind === 'best'
          ? { text: p.text, label: null, act: null }
          : { text: p.text, label: p.label, act: p.kind === 'estimate' ? () => void onRaise(p) : () => void onToggle(p) },
      ),
    ...raised.map((id) => ({ text: `${props.projects.find((x) => x.id === id)?.title ?? 'These'} tasks now start with longer estimates.`, label: null, act: null })),
  ];

  const phone = props.layout === 'phone';
  if (rows.length === 0) return null;
  return (
    <section className="card stack8">
      <h2>Patterns</h2>
      {rows.map((r) => (
        <div key={r.text} className={phone ? 'rowline' : 'qrow'}>
          <div>{r.text}</div>
          {r.act &&
            (phone ? (
              <div>
                <Button type="button" onClick={r.act}>
                  {r.label}
                </Button>
              </div>
            ) : (
              <Button type="button" size="compact" onClick={r.act}>
                {r.label}
              </Button>
            ))}
        </div>
      ))}
    </section>
  );
}

const ANSWERS: readonly { of: 'done' | 'partly' | 'not'; words: string; answer: Answer }[] = [
  { of: 'done', words: 'done', answer: 'done' },
  { of: 'partly', words: 'partly', answer: 'partly' },
  { of: 'not', words: 'not done', answer: 'notdone' },
];

/** How a kind's blocks were answered, drawn as the blocks are: Done solid, Partly in its tint and edge, Not done empty. */
function Reliability(props: { kind: Kind; name: string; count: ReliabilityCount }) {
  const { kind, name, count } = props;
  const parts = ANSWERS.filter((a) => count[a.of] > 0);
  return (
    <div className={`anbar k-${kind}${kind === 'oneoff' ? ' apart' : ''}`}>
      <div className="anline">
        <span>{name}</span>
        <span>
          <span className="strong">{count.pct}%</span>
          <span className="quiet"> of {plural(count.total, 'block')}</span>
        </span>
      </div>
      <div className="ansplit" role="img" aria-label={`${name}: ${parts.map((a) => `${count[a.of]} ${a.words}`).join(', ')}`}>
        {parts.map((a) => (
          <span key={a.of} className={`s-${a.answer}`} style={{ flex: count[a.of] }} />
        ))}
      </div>
      <div className="ankey" aria-hidden="true">
        {parts.map((a) => (
          <span key={a.of}>
            <AnswerBadge answer={a.answer} />
            {count[a.of]} {a.words}
          </span>
        ))}
      </div>
    </div>
  );
}

/** 'Nov' over '2' in a column too narrow for them side by side. */
function Halves(props: { children: string }) {
  const [top, under] = props.children.split(' ');
  return (
    <>
      <span>{top}</span> <span>{under}</span>
    </>
  );
}

/** The last weeks' time worked, all of it and each goal's, on one scale, the week on view marked in every row. */
function Trend(props: { layout: Layout; figures: WeekAnalytics; isWeek: boolean; delta(r: TrendRow): { shown: string; said: string } | null }) {
  const [nums, setNums] = useState(false);
  const id = useId();
  const { rows } = props.figures.trend;
  const phone = props.layout === 'phone';
  const max = Math.max(...rows[0]!.bars.map((b) => b.min));
  const times = nums || !phone;
  return (
    <Card
      title="Time worked, week over week"
      className="stack trend"
      action={
        phone && (
          <Button variant="quiet" type="button" aria-expanded={nums} onClick={() => setNums(!nums)}>
            {nums ? "Hide each week's numbers" : "Show each week's numbers"}
          </Button>
        )
      }
    >
      {rows.map((r, i) => {
        const change = props.delta(r);
        const kind = kindOf(r.id);
        return (
          <div key={r.id} className={`trendrow${kind === 'oneoff' ? ' apart' : ''}`} role="group" aria-labelledby={`${id}-${i}`}>
            <div className="anline">
              <span id={`${id}-${i}`}>{r.name}</span>
              <span>
                <span className="strong">
                  <Said shown={hm(r.shown_min)} said={`${minutesSaid(r.shown_min)} worked`} />
                </span>
                {change && (
                  <span className="quiet">
                    {' '}
                    <Said {...change} />
                  </span>
                )}
              </span>
            </div>
            <BarColumns
              label={r.name}
              kind={kind}
              max={max}
              columns={r.bars.map((b) => ({
                name: `${formatWeekRange(b.week)}, ${b.min ? `${minutesSaid(b.min)} worked` : 'nothing worked'}${props.isWeek || b.on ? '' : ', before this stretch'}`,
                // Desktop's columns have room for each week's time. With the times shown, the first row's dates name the
                // columns for the rows under it.
                ...(!times ? { label: <Halves>{formatDate(b.week)}</Halves> } : i ? { label: hm(b.min) } : { label: <Halves>{formatDate(b.week)}</Halves>, second: hm(b.min) }),
                value: b.min,
                current: props.isWeek && b.on,
                outside: !props.isWeek && !b.on,
              }))}
            />
          </div>
        );
      })}
    </Card>
  );
}

function Stats(props: { layout: Layout; figures: WeekAnalytics | StretchAnalytics }) {
  const f = props.figures;
  const stats: [string, string][] = [];
  if (f.started_on_time !== null) stats.push([`${f.started_on_time}%`, 'Blocks started within 10 minutes']);
  if ('milestones_met' in f && f.milestones_met.total) {
    stats.push([`${f.milestones_met.met} of ${f.milestones_met.total}`, 'Milestones done on their original date']);
  }
  if ('estimate_drift' in f && f.estimate_drift !== null) stats.push([signed(f.estimate_drift), 'Actual time compared with estimates']);
  if (!stats.length) return null;
  const phone = props.layout === 'phone';
  return (
    <section className={phone ? 'card stack' : 'card stats'}>
      {stats.map(([value, label]) => (
        <div key={label}>
          <div className={phone ? 'anum' : 'num'}>{value}</div>
          <div className="small quiet">{label}</div>
        </div>
      ))}
    </section>
  );
}
