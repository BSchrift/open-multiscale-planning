// Select mode's Add to…: the shared place picker, One offs at the top, then each goal's projects still going under its
// name, then the projects with no goal, with a search over every name. A popover over the button on desktop, a sheet on
// phone. Picking a place adds every ticked item there.

import { useState } from 'react';
import { isBacklog } from '../../../core/backlog';
import { listRecords } from '../../../core/records';
import { useQuery } from '../../app/store';
import { Popover } from '../Popover';
import { Button } from '../ds/Button';
import { PlacePicker } from '../ds/PlacePicker';
import type { PlaceGroup } from '../ds/PlacePicker';

/** One offs' id in the picker; it adds with no project. */
const ONE_OFFS = 'one-offs';

export function AddTo(props: { disabled: boolean; phone: boolean; onAdd(place: { id: string | null; name: string }): void }) {
  const [open, setOpen] = useState(false);
  const groups = useQuery(async (sql): Promise<PlaceGroup[]> => {
    const [projects, goals] = await Promise.all([listRecords(sql, 'project'), listRecords(sql, 'objective')]);
    const going = projects.filter((p) => !isBacklog(p) && (p.state === 'active' || p.state === 'paused'));
    goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
    const place = (p: (typeof going)[number]) => ({ id: p.id, name: p.title, kind: 'project' as const });
    return [
      { places: [{ id: ONE_OFFS, name: 'One offs', kind: 'oneoff' as const }] },
      ...goals.map((g) => ({ label: g.title, places: going.filter((p) => p.objective_id === g.id).map(place) })),
      { label: 'No goal', places: going.filter((p) => !goals.some((g) => g.id === p.objective_id)).map(place) },
    ].filter((g) => g.places.length > 0);
  }, []).data;
  const pick = (id: string) => {
    setOpen(false);
    const name = groups?.flatMap((g) => g.places).find((p) => p.id === id)?.name ?? '';
    props.onAdd({ id: id === ONE_OFFS ? null : id, name });
  };
  return (
    <span className="inboxaddto">
      <Button variant="primary" size={props.phone ? 'default' : 'compact'} type="button" aria-haspopup="dialog" aria-expanded={open} disabled={props.disabled} onClick={() => setOpen(true)}>
        Add to…
      </Button>
      {open && (
        <Popover label="Add to" onClose={() => setOpen(false)}>
          <PlacePicker label="Places" groups={groups ?? []} onPick={pick} />
        </Popover>
      )}
    </span>
  );
}
