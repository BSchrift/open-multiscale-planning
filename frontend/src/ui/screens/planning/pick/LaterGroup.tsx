// A Later group in Pick tasks, under One offs and inside each goal's backlog: closed at first, counted, drawn as the
// backlog groups are. Its rows work as any row does, and adding one brings it back from Later. Nothing in it is asked
// about, whatever an earlier week left of it.

import { useId } from 'react';
import { plural } from '../../../../core/words';
import { Icon } from '../../../components/ds/Icon';
import { Fold } from '../../../components/ds/Fold';
import type { ListProps } from './Cards';
import type { PickTask } from './model';
import { PickRow } from './PickRow';

/** `fold` keys its open state; `open` is how many of its rows are open, `counts` what its line says of them. */
export function LaterGroup(props: ListProps & { fold: string; rows: PickTask[]; open: number; counts: string }) {
  const { out, rows } = props;
  const shown = out.laterOpen(props.fold);
  const id = useId();
  return (
    <div className="pgroup">
      <button
        className="blfold"
        type="button"
        aria-expanded={shown}
        aria-controls={id}
        aria-label={`Later, ${plural(props.open, 'task')}`}
        onClick={() => out.toggleLater(props.fold)}
      >
        <span className="caret" aria-hidden="true">
          <Icon name={shown ? 'chevron-down' : 'chevron-right'} size={16} />
        </span>
        <span className="strong">Later</span>
        <span className="small quiet">{props.counts}</span>
      </button>
      <Fold open={shown} id={id}>
          <ul className="picklist">
            {rows.map((r) => (
              <PickRow key={r.c.task.id} {...props} row={r} />
            ))}
          </ul>
      </Fold>
    </div>
  );
}
