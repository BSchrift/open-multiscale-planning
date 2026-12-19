// Select mode's Add to…: the place picker, One offs at the top, then each goal's projects still going under its name,
// then the projects with no goal, with a search over every name. A popover under the button on desktop, a sheet on phone.
// Picking a place adds every ticked item there.

import { useState } from 'react';
import { isBacklog } from '../../../core/backlog';
import { listRecords } from '../../../core/records';
import { matcher } from '../../../core/search';
import { useQuery } from '../../app/store';
import { Popover } from '../Popover';
import { Button } from '../ds/Button';
import { KindMark } from '../ds/Parts';

/** A place to add to: a project by its id, or One offs as null. */
interface Place {
  id: string | null;
  name: string;
}

interface Group {
  label: string;
  places: Place[];
}

const ONE_OFFS: Place = { id: null, name: 'One offs' };

export function AddTo(props: { disabled: boolean; phone: boolean; onAdd(place: Place): void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const groups = useQuery(async (sql) => {
    const [projects, goals] = await Promise.all([listRecords(sql, 'project'), listRecords(sql, 'objective')]);
    const going = projects.filter((p) => !isBacklog(p) && (p.state === 'active' || p.state === 'paused'));
    goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
    const place = (p: (typeof going)[number]): Place => ({ id: p.id, name: p.title });
    return [
      ...goals.map((g): Group => ({ label: g.title, places: going.filter((p) => p.objective_id === g.id).map(place) })),
      { label: 'No goal', places: going.filter((p) => !goals.some((g) => g.id === p.objective_id)).map(place) },
    ].filter((g) => g.places.length > 0);
  }, []).data;
  const m = matcher(typed.trim());
  const shown = (groups ?? []).map((g) => ({ ...g, places: g.places.filter((p) => m.empty || m.test([p.name, g.label])) })).filter((g) => g.places.length);
  const oneShown = m.empty || m.test(['One offs one off oneoff']);
  const close = () => {
    setOpen(false);
    setTyped('');
  };
  const pick = (place: Place) => {
    close();
    props.onAdd(place);
  };
  const option = (place: Place, group?: string) => (
    <li key={place.id ?? 'one'}>
      <button type="button" className={`placeopt${place.id ? '' : ' one'}`} aria-label={group ? `${place.name}, ${group}` : place.name} onClick={() => pick(place)}>
        <KindMark kind={place.id ? 'project' : 'oneoff'} />
        <span>{place.name}</span>
      </button>
    </li>
  );
  return (
    <span className="inboxaddto">
      <Button size={props.phone ? 'default' : 'compact'} type="button" aria-haspopup="dialog" aria-expanded={open} disabled={props.disabled} onClick={() => setOpen(true)}>
        Add to…
      </Button>
      {open && (
        <Popover label="Add to" onClose={close}>
          <input
            className="field"
            type="search"
            aria-label="Search projects or One offs"
            placeholder="Search projects or One offs"
            autoFocus
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <div className="placelist">
            {oneShown && <ul aria-label="One offs">{option(ONE_OFFS)}</ul>}
            {shown.map((g) => (
              <ul key={g.label} aria-label={g.label}>
                <li className="placegroup" aria-hidden="true">
                  {g.label}
                </li>
                {g.places.map((p) => option(p, g.label === 'No goal' ? undefined : g.label))}
              </ul>
            ))}
            {!oneShown && !shown.length && <p className="quiet">{`No project matches “${typed.trim()}”.`}</p>}
          </div>
        </Popover>
      )}
    </span>
  );
}
