// Does it fit: the time planned for the stretch against what your pace would do over it, as two bars on one scale with
// each total beside its bar. Pinned on every step but Finish, it's how long the stretch is, how it stands and the bars;
// Finish has the whole block, with each weekly rate under its bar and, under that, what might make it read low. The bars
// are drawn for the eye, so they and their key are hidden from screen readers, which read the terms and values.

import { useId } from 'react';
import type { ReactNode } from 'react';
import type { Pace } from '../../../core/analytics';
import { formatMinutes } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import { plural } from '../../../core/words';
import { Icon } from '../../components/ds/Icon';
import { useLargeText } from '../../app/largeText';
import { total } from './model';
import type { Fit } from './model';

const pct = (share: number) => `${(share * 100).toFixed(1)}%`;

/** '1h 15m a week of project time marked done, last week', as Finish and Look back both say it. */
export const paceLine = (pace: Pace) =>
  `${formatMinutes(pace.perWeek)} a week of project time marked done, ${pace.weeks === 1 ? 'last week' : `last ${pace.weeks} weeks`}`;

/** '2 planned milestones have no tasks yet.', as the Projects step and Finish both say it. */
export const noTasksLine = (n: number) => `${plural(n, 'planned milestone has', 'planned milestones have')} no tasks yet.`;

/** Over or fits, by how much, or null with nothing to compare. */
export function standing(fit: Fit): string | null {
  if (fit.capacity == null || fit.planned === 0) return null;
  const gap = Math.abs(fit.planned - fit.capacity);
  if (fit.over) return gap < 60 ? 'Over by less than 1h.' : `Over by about ${total(gap)}.`;
  return gap < 60 ? 'Fits, with less than 1h to spare.' : `Fits, with about ${total(gap)} to spare.`;
}

/** total() said in full words: '17 hours', '45 minutes'. */
const totalSaid = (minutes: number) => {
  const m = Math.round(minutes);
  return minutesSaid(m < 60 ? m : Math.round(m / 60) * 60);
};

/**
 * Does it fit's one pinned line, state first: 'Fits · 2h planned · 17h to spare at your pace', 'Over by 9h · 28h
 * planned', and in full words for the button that opens the whole fit. Nothing until something is planned.
 */
export function stretchFitLine(fit: Fit): { text: string; said: string; over: boolean } | null {
  const { planned, capacity } = fit;
  if (planned === 0) return null;
  if (capacity == null) return { text: `No pace yet · ${total(planned)} planned`, said: `No pace yet, ${totalSaid(planned)} planned`, over: false };
  // Within an hour either way, it says so rather than round to none.
  const gap = Math.abs(planned - capacity);
  const by = gap < 60 ? 'less than 1h' : total(gap);
  const bySaid = gap < 60 ? 'less than 1 hour' : totalSaid(gap);
  if (fit.over) return { text: `Over by ${by} · ${total(planned)} planned`, said: `Over by ${bySaid}, ${totalSaid(planned)} planned`, over: true };
  return { text: `Fits · ${total(planned)} planned · ${by} to spare at your pace`, said: `Fits, ${totalSaid(planned)} planned, ${bySaid} to spare at your pace`, over: false };
}

export function FitBlock(props: { fit: Fit; whole?: boolean; /** Beside how it stands, when it's over. */ onOver?: ReactNode }) {
  const { fit, whole } = props;
  const headId = useId();
  // At the accessibility text sizes each name takes a line of its own, above its bar and total, so the row fits across.
  const big = useLargeText();
  const { pace, planned, capacity } = fit;
  const perWeek = (minutes: number) => formatMinutes(Math.round(minutes / fit.weeks));
  const said = standing(fit);
  const scale = Math.max(planned, capacity ?? 0, 1);
  const weeks = plural(Math.max(1, Math.round(fit.weeks)), 'week', 'weeks');
  const noTasks = whole && fit.noTasks > 0 && noTasksLine(fit.noTasks);
  const rows = pace && capacity != null && (
    <dl className={big ? 'fitgrid big' : 'fitgrid'}>
      <dt>Planned</dt>{' '}
      <dd className="fitbars" aria-hidden="true">
        {fit.over ? (
          <>
            <i className="plan" style={{ width: pct(capacity / scale) }} />
            <i className="overpart" style={{ left: pct(capacity / scale), width: pct((planned - capacity) / scale) }} />
          </>
        ) : (
          planned > 0 && <i className="plan" style={{ width: pct(planned / scale) }} />
        )}
      </dd>{' '}
      <dd className="val">{total(planned)}</dd>{' '}
      {whole && <dd className="sub small quiet">About {perWeek(planned)} a week of open tasks</dd>}{' '}
      {noTasks && <dd className="sub small quiet">{noTasks}</dd>}{' '}
      <dt>Your pace</dt>{' '}
      <dd className="fitbars" aria-hidden="true">
        <i className="pace" style={{ width: pct(capacity / scale) }} />
      </dd>{' '}
      <dd className="val">{total(capacity)}</dd>{' '}
      {whole && <dd className="sub small quiet">{paceLine(pace)}</dd>}{' '}
      {whole && pace.unanswered > 0 && (
        <dd className="sub small quiet">
          {plural(pace.unanswered, 'time block', 'time blocks')} from {pace.weeks === 1 ? 'last week' : `the last ${pace.weeks} weeks`}{' '}
          {pace.unanswered === 1 ? 'has' : 'have'} no answer.
        </dd>
      )}
    </dl>
  );
  // The key to the marks drawn, and only those: planned that fits is filled, planned past your pace striped and your pace
  // an outline, so none rests on colour alone. Hidden with the bars, as the totals and how it stands say the same.
  const key = rows && (
    <div className="legend fitkey" aria-hidden="true">
      {planned > 0 && (
        <span>
          <i className="plan" />
          Fits your pace
        </span>
      )}{' '}
      {fit.over && (
        <span>
          <i className="overpart" />
          Over your pace
        </span>
      )}{' '}
      <span>
        <i className="pace" />
        Your pace
      </span>
    </div>
  );
  const status = said && (
    <p className={`fitstatus${fit.over ? ' over' : ''}`}>
      {fit.over && <Icon name="warning" size={16} />}
      <span>{said}</span>
      {fit.over && props.onOver}
    </p>
  );

  if (!whole) {
    // How it stands comes before the bars, as it's drawn: beside the name on phone, and on desktop's one line.
    return (
      <section className="fitbar small" aria-label="Does it fit?">
        <span className="strong fitname">Does it fit?</span> <span className="quiet">{weeks}</span> {status}{' '}
        {rows || (
          <span>
            <span className="strong">Planned</span> {total(planned)}. No pace yet.
          </span>
        )}{' '}
        {key}
      </section>
    );
  }
  return (
    <section className="fit small" aria-labelledby={headId}>
      <div className="fithead">
        <h3 id={headId}>Does it fit?</h3> <span className="small quiet">{weeks}</span>
      </div>{' '}
      {rows || (
        <p>
          <span className="strong">Planned</span> {total(planned)}
          {planned > 0 && `, about ${perWeek(planned)} a week of open tasks`}.
        </p>
      )}{' '}
      {key}{' '}
      {!rows && noTasks && <p className="small quiet">{noTasks}</p>}
      {status}{' '}
      {!rows && <p className="small quiet">No pace yet.</p>}
    </section>
  );
}
