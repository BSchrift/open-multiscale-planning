// What Settings' ListRows hold in their trailing slot (docs/design.md, ListRow): a Switch for an on-off setting, whose
// press area is the whole row, and a compact action whose short word is named in full.

import { useId } from 'react';
import type { Ref } from 'react';
import { Button } from '../../components/ds/Button';
import { Switch } from '../../components/ds/Controls';
import { ListRow } from '../../components/ds/Layout';

/** An on-off setting, its meta line read with its switch. */
export function SwitchRow(props: { label: string; meta?: string; checked: boolean; onChange(next: boolean): void; switchRef?: Ref<HTMLButtonElement> }) {
  const id = useId();
  return (
    <ListRow
      className="settingswitch"
      title={<span aria-hidden="true">{props.label}</span>}
      meta={props.meta && <span id={id}>{props.meta}</span>}
      trailing={
        <Switch ref={props.switchRef} label={<span className="sr">{props.label}</span>} checked={props.checked} onChange={props.onChange} describedBy={props.meta ? id : undefined} />
      }
    />
  );
}

/** A row's one action: compact, its short word shown and its full name read out. */
export function RowButton(props: { word: string; name: string; busy?: boolean; onClick(): void }) {
  return (
    <Button size="compact" type="button" aria-label={props.name} busy={props.busy} onClick={props.onClick}>
      {props.word}
    </Button>
  );
}
