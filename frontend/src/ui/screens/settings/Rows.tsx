// Settings' rows (docs/design.md): what the row is and one line about it first, then its control in one column at the
// card's end, under the words where both don't fit on one line and at the large text sizes. An on-off setting is a Switch,
// whose own label is the words.

import { useId } from 'react';
import type { ReactNode, Ref } from 'react';
import { Switch } from '../../components/ds/Controls';

export function SettingRow(props: { name: ReactNode; meta?: ReactNode; trailing?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={`setting${props.className ? ` ${props.className}` : ''}`}>
      <div className="settingline">
        <div className="settingwords">
          <span>{props.name}</span>
          {props.meta && <span className="settingmeta">{props.meta}</span>}
        </div>
        {props.trailing && <div className="settingtrail">{props.trailing}</div>}
      </div>
      {props.children}
    </div>
  );
}

/** An on-off setting, the line about it read with it. children: what it has once it's on. */
export function SwitchRow(props: { label: string; meta?: string | undefined; checked: boolean; onChange(next: boolean): void; switchRef?: Ref<HTMLButtonElement>; children?: ReactNode }) {
  const id = useId();
  return (
    <div className="setting">
      <Switch ref={props.switchRef} label={props.label} checked={props.checked} onChange={props.onChange} describedBy={props.meta ? id : undefined} />
      {props.meta && (
        <span id={id} className="settingmeta">
          {props.meta}
        </span>
      )}
      {props.children}
    </div>
  );
}
