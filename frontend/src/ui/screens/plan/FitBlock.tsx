// Does it fit: the time planned for the stretch against what your pace would do over it, as two bars on one scale with
// each total beside its bar. Pinned on every step but Finish, it's the bars and how it stands; Finish has the whole
// block, with each weekly rate under its bar and what might make either read low. The bars are drawn for the eye, so
// they're hidden from screen readers, which read the terms and values.

import { useId } from 'react';
import { formatMinutes } from '../../../core/dates';
import { Icon } from '../../components/ds/Icon';
import { range, total } from './model';
import type { Fit } from './model';

const pct = (share: number) => `${(share * 100).toFixed(1)}%`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Over or fits, by how much, or null with nothing to compare. */
function standing(fit: Fit): string | null {
  if (fit.capacity == null || fit.planned === 0) return null;
  const gap = Math.abs(fit.planned - fit.capacity);
  if (fit.over) return gap < 60 ? 'Over by less than 1h.' : `Over by about ${total(gap)}.`;
  return gap < 60 ? 'Fits, with less than 1h to spare.' : `Fits, with about ${total(gap)} to spare.`;
}

export function FitBlock(props: { fit: Fit; whole?: boolean }) {
  const { fit, whole } = props;
  const headId = useId();
  const { pace, planned, capacity } = fit;
  const perWeek = (minutes: number) => formatMinutes(Math.round(minutes / fit.weeks));
  const said = standing(fit);
  const scale = Math.max(planned, capacity ?? 0, 1);
  const rows = pace && capacity != null && (
    <dl className="fitgrid">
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
      <dt>Your pace</dt>{' '}
      <dd className="fitbars" aria-hidden="true">
        <i className="pace" style={{ width: pct(capacity / scale) }} />
      </dd>{' '}
      <dd className="val">{total(capacity)}</dd>{' '}
      {whole && (
        <dd className="sub small quiet">
          {formatMinutes(pace.perWeek)} a week of project time marked done, {pace.weeks === 1 ? 'last week' : `last ${pace.weeks} weeks`}
        </dd>
      )}
    </dl>
  );
  const status = said && (
    <p className={`fitstatus${fit.over ? ' over' : ''}`}>
      {fit.over && <Icon name="warning" size={16} />}
      <span>{said}</span>
    </p>
  );
  const plannedOnly = planned > 0 ? `about ${total(planned)}${whole ? `, about ${perWeek(planned)} a week` : ''}.` : '0h.';

  if (!whole) {
    return (
      <section className="fitbar small" aria-label="Does it fit?">
        <span className="strong fitname">Does it fit?</span>{' '}
        {rows || (
          <span>
            <span className="strong">Planned:</span> {plannedOnly} No pace yet.
          </span>
        )}{' '}
        {status}
      </section>
    );
  }
  const weeks = Math.max(1, Math.round(fit.weeks));
  return (
    <section className="fit small" aria-labelledby={headId}>
      <div className="fithead">
        <h3 id={headId}>Does it fit?</h3>{' '}
        <span className="small quiet">
          {range(fit.ahead)}, {plural(weeks, 'week', 'weeks')}
        </span>
      </div>{' '}
      {rows || (
        <p>
          <span className="strong">Planned:</span> {plannedOnly}
        </p>
      )}{' '}
      {status}{' '}
      {!rows && <p className="small quiet">No pace yet.</p>}
      {fit.noTasks > 0 && <p className="small quiet">{plural(fit.noTasks, 'milestone has', 'milestones have')} no tasks yet, so planned may be low.</p>}
      {pace && pace.unanswered > 0 && (
        <p className="small quiet">
          {plural(pace.unanswered, 'time block', 'time blocks')} from {pace.weeks === 1 ? 'last week' : `the last ${pace.weeks} weeks`}{' '}
          {pace.unanswered === 1 ? 'has' : 'have'} no answer, so your pace may be low.
        </p>
      )}
    </section>
  );
}
