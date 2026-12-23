// Select mode's Add to…: the shared list of places, One offs at its top, then each goal over its projects still going and
// its own tasks, then the projects with no goal. A popover over the button on desktop, a sheet on phone. Picking a place
// adds every ticked item there at once.

import { useState } from 'react';
import { backlogTitle, isBacklog } from '../../../core/backlog';
import { listRecords } from '../../../core/records';
import { useQuery } from '../../app/store';
import { Popover } from '../Popover';
import { Button } from '../ds/Button';
import { PlaceList } from '../ds/PlacePicker';
import type { Place, PlaceGroup } from '../ds/PlacePicker';

const ONE_OFFS = 'oneoffs';
const OWN = 'own:';

/** Where the items go: a project, a goal's own tasks, or One offs, by its name in the toast. */
export type AddPlace = { name: string; project?: string; goal?: string };

export function AddTo(props: { disabled: boolean; onAdd(place: AddPlace): void }) {
  const [open, setOpen] = useState(false);
  const groups = useQuery(async (sql) => {
    const [projects, goals] = await Promise.all([listRecords(sql, 'project'), listRecords(sql, 'objective')]);
    const going = projects.filter((p) => !isBacklog(p) && (p.state === 'active' || p.state === 'paused'));
    goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
    const projectsOf = (held: typeof going): Place[] => held.map((p) => ({ id: p.id, name: p.title, kind: 'project' }));
    const all: PlaceGroup[] = [
      { places: [{ id: ONE_OFFS, name: 'One offs', kind: 'oneoff' }] },
      ...goals.map((g) => ({
        label: g.title,
        places: [...projectsOf(going.filter((p) => p.objective_id === g.id)), ...(g.state === 'archived' ? [] : [{ id: OWN + g.id, name: 'No project' }])],
      })),
      { label: 'No goal', places: projectsOf(going.filter((p) => !goals.some((g) => g.id === p.objective_id))) },
    ];
    return all.filter((g) => g.places.length > 0);
  }, []).data;
  const pick = (id: string) => {
    setOpen(false);
    const group = groups!.find((g) => g.places.some((p) => p.id === id))!;
    if (id.startsWith(OWN)) return props.onAdd({ name: backlogTitle(group.label!), goal: id.slice(OWN.length) });
    props.onAdd({ name: group.places.find((p) => p.id === id)!.name, ...(id === ONE_OFFS ? {} : { project: id }) });
  };
  return (
    <span className="inboxaddto">
      <Button variant="primary" type="button" aria-haspopup="dialog" aria-expanded={open} disabled={props.disabled} onClick={() => setOpen(true)}>
        Add to…
      </Button>
      {open && groups && (
        <Popover label="Add to" titled onClose={() => setOpen(false)}>
          <PlaceList label="Places" groups={groups} onPick={pick} />
        </Popover>
      )}
    </span>
  );
}
