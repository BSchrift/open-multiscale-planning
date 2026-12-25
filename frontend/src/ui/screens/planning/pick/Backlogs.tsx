// Goal backlogs in Pick tasks: one band after the projects, a group per goal, every group open until its name closes it,
// at both sizes, as all of it can be picked now. Rows work as a project's do: the time to add, Mark done, and Add or
// Remove. Nothing here is suggested, since nothing in a backlog is due.

import { Rows } from './Cards';
import type { ListProps } from './Cards';
import { LaterGroup } from './LaterGroup';
import { Icon } from '../../../components/ds/Icon';
import { Fold } from '../../../components/ds/Fold';

export function BacklogsSection(props: ListProps) {
  const { view, out } = props;
  if (!view.backlogs.length) return null;
  return (
    <section className="pproj bl" aria-label="No project">
      <h3 className="pph">
        <span className="pn">No project</span>
        <span className="ppr small">For a goal, not part of a project</span>
      </h3>
      {view.backlogs.map((b) => {
        const open = !out.closed(b.goalId);
        return (
          <div key={b.goalId} className="pgroup">
            <button className="blfold" type="button" aria-expanded={open} onClick={() => out.toggleClosed(b.goalId)}>
              <span className="caret" aria-hidden="true">
                <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
              </span>
              <span className="strong">{b.goal}</span>
              <span className="small quiet">{b.counts}</span>
            </button>
            <Fold open={open}>
              <Rows {...props} rows={b.rows} />
              {b.later.length > 0 && <LaterGroup {...props} fold={b.goalId} rows={b.later} open={b.later.filter((r) => !r.done).length} counts={b.laterCounts} />}
            </Fold>
          </div>
        );
      })}
    </section>
  );
}
