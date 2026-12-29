// Analytics: one week, or the current stretch (the last 8 weeks with no cadence). Every figure comes from
// core/analytics; this file only formats and draws it. A card, or a row, with nothing in it isn't drawn, and a week with
// nothing planned says so in one line.

import { useId, useRef, useState } from 'react';
import { loadAnalyticsData, raisedEstimates, stretchAnalytics, toggleAvoidedSlot, weekAnalytics } from '../../../core/analytics';
import type { Pattern, PracticeRow, ReliabilityCount, StretchAnalytics, TrendRow, WeekAnalytics } from '../../../core/analytics';
import { addDays, formatDate, formatDays, formatMinutes as hm, formatWeekRange, nowInstant, spokenMinutes, thisWeek, today, weekStart } from '../../../core/dates';
import { applyPlanChange, currentStretch } from '../../../core/plan';
import type { RecordWrite } from '../../../core/plan';
import { getSettings, listRecords, SETTINGS_ID, updateSettings } from '../../../core/records';
import type { AvoidedSlot, LocalDate, Minutes } from '../../../core/types';
import { ONE_OFFS_BUCKET } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { plural } from '../../../core/words';
import { useDrawn, useDrawnMark } from '../../app/drawn';
import { useLargeText } from '../../app/largeText';
import type { Layout, ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { PageTop, PageWhen } from '../../components/PageTop';
import { Popover } from '../../components/Popover';
import { Said } from '../../components/Said';
import { useToast } from '../../components/Toast';
import { WeekArrows } from '../../components/WeekArrows';
import { AnswerBadge, Button, Card, Empty, Meter, Segmented, Sheet } from '../../components/ds';
import type { Answer, Kind } from '../../components/ds';
import './analytics.css';

type View = 'week' | 'stretch';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}%`;
/** An amount against a total, as shown and in full words: '50m worked of 3h 30m a week'. A bar's amount itself is strong. */
const workedOf = (worked: Minutes, total: Minutes, of: string) => ({ shown: `${hm(worked)} worked of ${hm(total)} ${of}`, said: `${spokenMinutes(worked)} worked of ${spokenMinutes(total)} ${of}` });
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
        <PageTop title="Analytics" end={tabs} />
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
  const total = workedOf(time.delivered_min, time.planned_min, 'planned');

  return (
    <div className={wrapClass}>
      <PageTop title="Analytics" end={tabs}>
        {isWeek ? <WeekArrows week={week} current={now} first={first} last={now} onWeek={setPicked} label={<PageWhen>{range}</PageWhen>} /> : <PageWhen>{range}</PageWhen>}
      </PageTop>
      {nothing && (
        <div className="card anempty">
          <Empty>{`Nothing planned ${range}.`}</Empty>
        </div>
      )}
      {!isWeek && <Patterns layout={layout} patterns={(figures as StretchAnalytics).patterns} projects={data.projects} />}
      {!nothing && (
        <Card title="Time by goal, and One offs" className="stack" beside={<Rule label="How time by goal is counted">A practice's sessions count under its goal, and planning isn't counted.</Rule>}>
          <p className="anmeta">
            <Said {...total} />
          </p>
          {goals.map((r) => (
            <Bar key={r.id} kind={kindOf(r.id)} name={r.name} worked={r.delivered_min} total={r.planned_min} words={workedOf(r.delivered_min, r.planned_min, 'planned')} />
          ))}
        </Card>
      )}
      {!nothing && practices.length > 0 && (
        <Card title="Practices" className="stack" beside={<Rule label="How practices are counted">Time worked against each practice's weekly aim, from the week of its first session.</Rule>}>
          {practices.map((r) => (
            <Bar key={r.id} kind="practice" name={r.name} worked={r.spent_min} total={r.target_min} words={workedOf(r.spent_min, r.target_min, aimed(r))} />
          ))}
        </Card>
      )}
      {reliability.project.total + reliability.one_offs.total > 0 && (
        <Card title="Reliability" className="stack" beside={<Rule label="How Reliability is counted">Done and Partly as a share of the blocks you answered. Moving a block before it starts doesn't count.</Rule>}>
          {figures.unanswered > 0 && <p className="anmeta">{plural(figures.unanswered, 'block')} to answer</p>}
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
  return { shown: `${change > 0 ? '+' : '-'}${hm(by)} vs prior week`, said: `${spokenMinutes(by)} ${change > 0 ? 'more' : 'less'} than the prior week` };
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
    toast.show(p.kind === 'avoid' ? 'Stopped suggesting those times.' : 'Started suggesting those times again.', {
      // A plan change can't hold settings, so the undo puts them back with its own code, unchecked, and has no redo.
      step: { name: p.label, subject: { type: 'settings', id: SETTINGS_ID }, reverse: { writes: [] }, wrote: [], apply: (w) => updateSettings(w, { avoided_slots: was }).then(() => null) },
      focusUndo: true,
    });
  };

  const onRaise = async (p: Extract<Pattern, { kind: 'estimate' }>) => {
    const done = await raise.run(p.project_id, p.over_pct);
    if (!done) return;
    setRaised((r) => [...r, p.project_id]);
    toast.show(`Raised estimates in ${props.projects.find((x) => x.id === p.project_id)?.title ?? 'the project'}.`, {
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

/** How a card counts, behind a quiet button beside its heading: a popover under it on desktop, a sheet on phone. */
function Rule(props: { label: string; children: string }) {
  const { layout } = useApp();
  const [open, setOpen] = useState(false);
  // A press on the button is a press outside the popover too, which has closed it by the time the click comes.
  const wasOpen = useRef(false);
  const close = () => setOpen(false);
  const rule = <p className="anmeta">{props.children}</p>;
  return (
    <span className="anrule">
      <Button
        variant="icon"
        size="compact"
        type="button"
        icon="info"
        label={props.label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerDown={() => void (wasOpen.current = open)}
        onClick={(event) => setOpen(event.detail ? !wasOpen.current : !open)}
      />
      {open &&
        (layout === 'phone' ? (
          <Sheet title={props.label} onClose={close}>
            {rule}
          </Sheet>
        ) : (
          <Popover label={props.label} onClose={close}>
            {rule}
          </Popover>
        ))}
    </span>
  );
}

/** A name and its amount on one line, the amount under it where there's no room, over the one meter. */
function Bar(props: { kind: Kind; name: string; worked: Minutes; total: Minutes; words: { shown: string; said: string } }) {
  const { kind, name, worked, words } = props;
  const max = Math.max(worked, props.total);
  return (
    <div className={`anbar${kind === 'oneoff' ? ' apart' : ''}`} role="meter" aria-label={name} aria-valuemin={0} aria-valuenow={worked} aria-valuemax={max} aria-valuetext={words.said}>
      <div className="anline">
        <span>{name}</span>
        <span>
          <span className="strong">{hm(worked)}</span>
          <span className="quiet">{words.shown.slice(hm(worked).length)}</span>
        </span>
      </div>
      <Meter apart kind={kind} now={worked} max={max} />
    </div>
  );
}

const ANSWERS: readonly { of: 'done' | 'partly' | 'not'; words: string; answer: Answer }[] = [
  { of: 'done', words: 'done', answer: 'done' },
  { of: 'partly', words: 'partly', answer: 'partly' },
  { of: 'not', words: 'not done', answer: 'notdone' },
];

/** The share of a kind's answered blocks that were done or partly, and how each was answered under it. */
function Reliability(props: { kind: Kind; name: string; count: ReliabilityCount }) {
  const { kind, name, count } = props;
  const blocks = plural(count.total, 'block');
  return (
    <div className={`anbar${kind === 'oneoff' ? ' apart' : ''}`}>
      <div className="anbar" role="meter" aria-label={name} aria-valuemin={0} aria-valuenow={count.pct} aria-valuemax={100} aria-valuetext={`${count.pct}% of ${blocks} done or partly`}>
        <div className="anline">
          <span>{name}</span>
          <span>
            <span className="strong">{count.pct}%</span>
            <span className="quiet"> of {blocks}</span>
          </span>
        </div>
        <Meter apart kind={kind} now={count.pct} max={100} />
      </div>
      <div className="ankey">
        {ANSWERS.filter((a) => count[a.of] > 0).map((a) => (
          <span key={a.of}>
            <AnswerBadge answer={a.answer} />
            {count[a.of]} {a.words}
          </span>
        ))}
      </div>
    </div>
  );
}

/** 'Nov' over '2' and '2h' over '50m' in a column too narrow for them side by side. */
function Halves(props: { children: string }) {
  const [top, under] = props.children.split(' ');
  return (
    <>
      <span>{top}</span> {under && <span>{under}</span>}
    </>
  );
}

/**
 * The last weeks' time worked, all of it and each goal's, on one scale. The week on view takes the current place's look
 * down every row. The dates and numbers are fixed columns, whose words stop growing at Caption's 23pt size (.fixedcols),
 * so each bar's name says its week and time in full. At the large text sizes the chart turns on its side instead, a line a
 * week, whose words are full size.
 */
function Trend(props: { layout: Layout; figures: WeekAnalytics; isWeek: boolean; delta(r: TrendRow): { shown: string; said: string } | null }) {
  const [nums, setNums] = useState(false);
  const id = useId();
  const { rows, weeks } = props.figures.trend;
  const phone = props.layout === 'phone';
  const large = useLargeText();
  const most = Math.max(...rows[0]!.bars.map((b) => b.min));
  // A week on view is one place; a stretch's weeks are most of them, so there only its dates are strong.
  const col = (w: LocalDate) => (!props.figures.weeks.includes(w) ? undefined : props.isWeek ? 'on' : 'in');
  return (
    <Card
      title="Time worked, week over week"
      className="stack trend"
      beside={<Rule label="How time worked is counted">Each bar is one week, on the same scale.</Rule>}
      actions={
        phone &&
        !large && (
          <Button variant="quiet" type="button" aria-expanded={nums} onClick={() => setNums(!nums)}>
            {nums ? "Hide each week's numbers" : "Show each week's numbers"}
          </Button>
        )
      }
    >
      {!large && (
        <div className="taxis fixedcols" aria-hidden="true">
          {weeks.map((w) => (
            <span key={w} className={col(w)}>
              <Halves>{formatDate(w)}</Halves>
            </span>
          ))}
        </div>
      )}
      {rows.map((r, i) => {
        const change = props.delta(r);
        const kind = kindOf(r.id);
        return (
          <div key={r.id} className={`trendrow k-${kind}${kind === 'oneoff' ? ' apart' : ''}`} role="group" aria-labelledby={`${id}-${i}`}>
            <div className="anline">
              <span id={`${id}-${i}`}>{r.name}</span>
              <span>
                <span className="strong">
                  <Said shown={hm(r.shown_min)} said={`${spokenMinutes(r.shown_min)} worked`} />
                </span>
                {change && (
                  <span className="quiet">
                    {' '}
                    <Said {...change} />
                  </span>
                )}
              </span>
            </div>
            <div className={large ? 'tlines' : 'tbars'}>
              {r.bars.map((b) => {
                const range = formatWeekRange(b.week);
                const here = props.isWeek && b.on;
                const said = `${range}, ${b.min ? `${spokenMinutes(b.min)} worked` : 'nothing worked'}${props.isWeek || b.on ? '' : ', before this stretch'}`;
                if (large) {
                  return (
                    <span key={b.week} className={`tline ${col(b.week) ?? ''}`} role="img" aria-label={said} aria-current={here || undefined}>
                      <span className="anline">
                        <span>{formatDate(b.week)}</span>
                        <span>{hm(b.min)}</span>
                      </span>
                      <Meter apart kind={kind} now={b.min} max={most} />
                    </span>
                  );
                }
                return (
                  <span
                    key={b.week}
                    className={`tcol${here ? ' on' : ''}`}
                    role="img"
                    aria-label={said}
                    aria-current={here || undefined}
                    data-tip={`${range}: ${hm(b.min)}`}
                  >
                    <span className="tb" style={{ height: b.h }} />
                  </span>
                );
              })}
            </div>
            {nums && !large && (
              <div className="taxis tnums fixedcols" aria-hidden="true">
                {r.bars.map((b) => (
                  <span key={b.week} className={props.isWeek && b.on ? 'on' : undefined}>
                    <Halves>{hm(b.min)}</Halves>
                  </span>
                ))}
              </div>
            )}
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
