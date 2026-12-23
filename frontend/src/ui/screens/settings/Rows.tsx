// Settings' rows, on the row anatomy (docs/design.md): what the row is and one meta line first, then its control in one
// trailing column at the card's end. Where the two don't fit on one line, and at the large text sizes, the control goes
// under the words. An on-off setting is a Switch, whose own label is the words.

import { useId } from 'react';
import type { ReactNode, Ref } from 'react';
import { Button } from '../../components/ds/Button';
import { Switch } from '../../components/ds/Controls';
import { Icon } from '../../components/ds/Icon';

export function SettingRow(props: {
  name: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Lets a link into Settings put focus on the row, named by its words. */
  landing?: { ref: Ref<HTMLDivElement>; label: string };
}) {
  const { landing } = props;
  return (
    <div
      className={`setting${props.className ? ` ${props.className}` : ''}`}
      {...(landing ? { ref: landing.ref, role: 'group', 'aria-label': landing.label, tabIndex: -1 } : {})}
    >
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

/** An on-off setting, its meta line read with it. */
export function SwitchRow(props: { label: string; meta?: string; checked: boolean; onChange(next: boolean): void; switchRef?: Ref<HTMLButtonElement>; children?: ReactNode }) {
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

/** A row that goes to a page of its own. */
export function PageRow(props: { name: string; meta?: ReactNode; onOpen(): void }) {
  return (
    <button className="setting settingpage" type="button" onClick={props.onOpen}>
      <span className="settingwords">
        <span>{props.name}</span>
        {props.meta && <span className="settingmeta">{props.meta}</span>}
      </span>
      <Icon name="chevron-right" className="chev" />
    </button>
  );
}

/** Part of a group with a head of its own, such as Planning's Away dates. */
export function SettingPart(props: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="setting settingpart" role="group" aria-labelledby={id}>
      <h3 id={id}>{props.title}</h3>
      {props.children}
    </div>
  );
}

/** A row's one action: compact, its short word shown and its full name read out. */
export function RowButton(props: { word: string; name: string; pending?: boolean; onClick(): void }) {
  return (
    <Button size="compact" type="button" aria-label={props.name} pending={props.pending} onClick={props.onClick}>
      {props.word}
    </Button>
  );
}
