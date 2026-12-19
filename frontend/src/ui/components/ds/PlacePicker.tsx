// Choosing where work goes (docs/design.md): Inbox and One offs first, then each goal over its projects, their
// milestones and its own tasks, with a search over every name. One list for Capture, the popup's Belongs to, Process
// and select mode's Add to….

import { useId, useState } from 'react';
import { KindMark } from './Kinds';
import type { Kind } from './Kinds';

export interface Place {
  id: string;
  name: string;
  kind?: Kind;
  /** Indented under the place above it: a milestone under its project. */
  depth?: 0 | 1 | 2;
}

export interface PlaceGroup {
  /** A goal's name, or none for Inbox and One offs at the top. */
  label?: string;
  places: readonly Place[];
}

export function PlacePicker(props: { label: string; groups: readonly PlaceGroup[]; chosen?: string; onPick(id: string): void }) {
  const id = useId();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const groups = props.groups.map((g) => ({ ...g, places: g.places.filter((p) => !q || p.name.toLowerCase().includes(q) || g.label?.toLowerCase().includes(q)) })).filter((g) => g.places.length);
  return (
    <div className="placepicker">
      <input className="field" type="search" aria-label={`Search ${props.label.toLowerCase()}`} placeholder="Search" aria-controls={id} value={query} onChange={(e) => setQuery(e.target.value)} />
      <div id={id} className="placelist" role="group" aria-label={props.label}>
        {groups.map((g, i) => (
          <ul key={g.label ?? i} aria-label={g.label}>
            {g.label && (
              <li className="placegroup" aria-hidden="true">
                {g.label}
              </li>
            )}
            {g.places.map((p) => (
              <li key={p.id}>
                <button type="button" className={`placeopt depth${p.depth ?? 0}`} aria-current={p.id === props.chosen || undefined} onClick={() => props.onPick(p.id)}>
                  {p.kind && <KindMark kind={p.kind} />}
                  <span>{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}
        {!groups.length && <p className="placenone">No place by that name.</p>}
      </div>
    </div>
  );
}
