// Send to: where a captured task goes, as a field in a FormRow showing the place with its kind's mark, which opens the
// one place list, PlacePicker, with its search: Inbox and One offs, then each goal over its projects, their milestones
// and its backlog, so choosing a milestone chooses its project too. On desktop the list opens under the field, in the
// palette; on phone, as a sheet over Capture. Picking a place closes it, and focus goes back to the field.

import { useState } from 'react';
import type { ReactNode } from 'react';
import { Sheet } from '../../components/Sheet';
import { FormRow } from '../../components/ds/Form';
import { Icon } from '../../components/ds/Icon';
import { KindMark } from '../../components/ds/Kinds';
import type { Kind } from '../../components/ds/Kinds';
import { PlacePicker } from '../../components/ds/PlacePicker';
import type { PlaceGroup } from '../../components/ds/PlacePicker';
import { SheetHead } from '../../components/ds/SheetHead';
import { useDialogFocus } from '../../components/useDialogFocus';

export function SendTo(props: { phone: boolean; groups: readonly PlaceGroup[]; chosen: string; name: string; kind: Kind; onPick(id: string): void }) {
  const [open, setOpen] = useState(false);
  const pick = (id: string) => {
    setOpen(false);
    props.onPick(id);
  };
  const picker = <PlacePicker label="Send to" groups={props.groups} chosen={props.chosen} onPick={pick} />;
  return (
    <FormRow label="Send to" className="sendto">
      {(field) => (
        <>
          <button {...field} type="button" className="field sendtofield" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
            <KindMark kind={props.kind} />
            <span>{props.name}</span>
            <Icon name="chevron-down" size={16} />
          </button>
          {open &&
            (props.phone ? (
              <Sheet label="Send to" onClose={() => setOpen(false)}>
                <SheetHead title="Send to" onClose={() => setOpen(false)} />
                {picker}
              </Sheet>
            ) : (
              <Below onClose={() => setOpen(false)}>{picker}</Below>
            ))}
        </>
      )}
    </FormRow>
  );
}

/** On desktop, under the field in the palette's flow: Esc closes it and nothing else, and focus goes back to the field. */
function Below(props: { onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose, { modal: false, focus: true });
  return (
    <div ref={ref} className="sendtobelow" role="dialog" aria-label="Send to" tabIndex={-1}>
      {props.children}
    </div>
  );
}
