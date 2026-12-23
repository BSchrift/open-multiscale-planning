// Select mode's Add to…: the app's one list of places (PlacePicker), One offs at its top, then each goal over its projects
// still going and its own tasks, then the projects with no goal. Picking a place adds every ticked item there at once.

import { useRef, useState } from 'react';
import { backlogTitle, isBacklog } from '../../../core/backlog';
import { listRecords } from '../../../core/records';
import { useQuery } from '../../app/store';
import { Button } from '../ds/Button';
import { PlacePicker } from '../editors/PlacePicker';
import type { PlaceGroup, PlaceOption } from '../editors/PlacePicker';

const ONE_OFFS = 'oneoffs';
const OWN = 'own:';

/** Where the items go: a project, a goal's own tasks, or One offs, by its name in the toast. */
export type AddPlace = { name: string; project?: string; goal?: string };

export function AddTo(props: { disabled: boolean; pending: boolean; onAdd(place: AddPlace): void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const groups = useQuery(async (sql) => {
    const [projects, goals] = await Promise.all([listRecords(sql, 'project'), listRecords(sql, 'objective')]);
    const going = projects.filter((p) => !isBacklog(p) && (p.state === 'active' || p.state === 'paused'));
    goals.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || (a.id < b.id ? -1 : 1));
    const ownOf = (g: (typeof goals)[number]): PlaceOption => ({ key: OWN + g.id, label: backlogTitle(g.title), shown: 'No project', kind: 'goal' });
    const projectsOf = (held: typeof going): PlaceOption[] => held.map((p) => ({ key: p.id, label: p.title, kind: 'project' }));
    const all: PlaceGroup[] = [
      { key: ONE_OFFS, options: [{ key: ONE_OFFS, label: 'One offs', kind: 'oneoffs' }] },
      ...goals.map((g) => ({
        key: g.id,
        label: g.title,
        options: [...projectsOf(going.filter((p) => p.objective_id === g.id)), ...(g.state === 'archived' ? [] : [ownOf(g)])],
      })),
      { key: 'none', label: 'No goal', options: projectsOf(going.filter((p) => !goals.some((g) => g.id === p.objective_id))) },
    ];
    return all.filter((g) => g.options.length > 0);
  }, []).data;
  return (
    <>
      <Button ref={button} size="compact" type="button" aria-haspopup="dialog" aria-expanded={open} disabled={props.disabled} pending={props.pending} onClick={() => setOpen(true)}>
        Add to…
      </Button>
      {open && groups && (
        <PlacePicker
          label="Add to"
          anchor={button.current}
          start
          groups={groups}
          value={null}
          onChoose={(key) => {
            setOpen(false);
            const name = groups.flatMap((g) => g.options).find((o) => o.key === key)!.label;
            props.onAdd({ name, ...(key === ONE_OFFS ? {} : key.startsWith(OWN) ? { goal: key.slice(OWN.length) } : { project: key }) });
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
