// The phone's More tab: full-width rows, each with a live line. Each area supplies its line in its moreLine.ts.

import type { Clock } from '../../core/clock';
import type { Sql } from '../../core/db';
import { moreLine as analyticsLine } from '../screens/analytics/moreLine';
import { moreLine as doneLine } from '../screens/done/moreLine';
import { moreLine as oneoffsLine } from '../screens/oneoffs/moreLine';
import { moreLine as planLine } from '../screens/plan/moreLine';
import { moreLine as settingsLine } from '../screens/settings/moreLine';
import { inputTime, perf } from '../../core/perf';
import { useDrawn, useDrawnMark } from './drawn';
import { useNav } from './nav';
import { AREAS, MORE_ROWS } from './registry';
import type { AreaId } from './registry';
import { useQuery } from './store';
import { Icon } from '../components/ds/Icon';

const LINES: Partial<Record<AreaId, (sql: Sql, clock: Clock) => Promise<string | null>>> = {
  plan: planLine,
  oneoffs: oneoffsLine,
  analytics: analyticsLine,
  done: doneLine,
  settings: settingsLine,
};

function MoreRow(props: { area: AreaId; line: string | null }) {
  const nav = useNav();
  const { line } = props;
  return (
    <button className="projbtn morerow" type="button" onClick={(e) => {
        perf.start(`nav.${props.area}`, inputTime(e));
        nav.go(props.area);
      }}
    >
      <span className={props.area === 'oneoffs' ? 'mhead' : undefined}>
        <span style={{ display: 'block' }}>{AREAS[props.area].label}</span>
        {line && (
          <span className="small quiet" style={{ display: 'block' }}>
            {line}
          </span>
        )}
      </span>
      <Icon name="chevron-right" className="chev" />
    </button>
  );
}

export function MorePage() {
  // Every row's line in one read, so More is drawn once they're all in.
  const { data: lines } = useQuery((sql, clock) => Promise.all(MORE_ROWS.map((area) => LINES[area]?.(sql, clock) ?? null)), []);
  useDrawn('nav.more', !!lines);
  useDrawnMark('more', !!lines);
  return (
    <>
      <h1>More</h1>
      <div className="card morelist">
        {MORE_ROWS.map((area, i) => (
          <MoreRow key={area} area={area} line={lines?.[i] ?? null} />
        ))}
      </div>
    </>
  );
}
