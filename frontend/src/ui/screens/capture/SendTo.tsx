// Send to: where a captured task goes, as one field showing the place with its kind's mark, which opens the one place
// picker: the Inbox, One offs, each goal's backlog, then every project with its open milestones under it, so choosing a
// milestone chooses its project too. On desktop the list opens under the field, in the sheet; on phone, as a sheet over
// Capture. Picking a place closes it, and focus goes back to the field.

import { useState } from 'react';
import type { ReactNode } from 'react';
import { Sheet } from '../../components/Sheet';
import { FieldButton } from '../../components/ds/Controls';
import { Icon } from '../../components/ds/Icon';
import { KindMark } from '../../components/ds/Parts';
import { useDialogFocus } from '../../components/useDialogFocus';

/** A place in the list: what Send to and Milestone take, its name, and its kind's mark. */
export interface Place {
  where: string;
  milestone: string;
  name: string;
  kind: 'inbox' | 'oneoff' | 'project';
  /** Under a project: one of its milestones, set in under it and read with its project's name. */
  under?: string;
}

export function SendTo(props: { phone: boolean; places: readonly Place[]; where: string; milestone: string; onChange(place: Place): void }) {
  const [open, setOpen] = useState(false);
  const chosen = props.places.find((p) => p.where === props.where && p.milestone === props.milestone) ?? props.places[0]!;
  const choose = (place: Place) => {
    setOpen(false);
    props.onChange(place);
  };
  const list = <PlaceRows places={props.places} chosen={chosen} onChoose={choose} />;
  return (
    <div className="sendto">
      <FieldButton
        label="Send to"
        value={
          <>
            <KindMark kind={chosen.kind} />
            {chosen.under ? `${chosen.under}, ${chosen.name}` : chosen.name}
          </>
        }
        open={open}
        onClick={() => setOpen(!open)}
      />
      {open &&
        (props.phone ? (
          <Sheet title="Send to" onClose={() => setOpen(false)}>
            {list}
          </Sheet>
        ) : (
          <Below onClose={() => setOpen(false)}>{list}</Below>
        ))}
    </div>
  );
}

/** On desktop, under the field in the sheet's flow: Esc closes it and nothing else, and focus goes back to the field. */
function Below(props: { onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose, { modal: false });
  return (
    <div ref={ref} className="panel placelist" role="dialog" aria-label="Send to" tabIndex={-1}>
      {props.children}
    </div>
  );
}

function PlaceRows(props: { places: readonly Place[]; chosen: Place; onChoose(place: Place): void }) {
  const projects = props.places.findIndex((p) => p.kind === 'project' && !p.where.startsWith('b:'));
  return (
    <ul className="placerows">
      {props.places.map((place, i) => {
        const on = place === props.chosen;
        return (
          <li key={`${place.where}:${place.milestone}`}>
            {i === projects && <span className="placehead">Projects</span>}
            <button
              type="button"
              className={`placerow${place.under ? ' under' : ''}`}
              aria-current={on || undefined}
              aria-label={place.under ? `${place.under}, ${place.name}` : undefined}
              // The chosen place takes focus as the list opens, so the arrows and Tab start from it.
              autoFocus={on}
              onClick={() => props.onChoose(place)}
            >
              {!place.under && <KindMark kind={place.kind} />}
              <span>{place.name}</span>
              {on && <Icon name="done" size="text" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
