// A planning flow's steps, as a tablist: the step on view is the selected tab, in the current place's look, and the only
// one Tab stops on. The arrows, Home and End move between them, and Enter, Space or a press opens one.

import type { KeyboardEvent, ReactNode } from 'react';

export interface StepTab<K> {
  key: K;
  /** Its name in full, when it shows a count or a mark: it starts with the words it shows. */
  name?: string;
  /** Another class, such as none for a step with nothing left. */
  className?: string;
  children: ReactNode;
}

/** The id of a step's tab, for its panel to be named by. */
export const stepTabId = (panel: string, key: string | number) => `${panel}-${key}`;

export function StepTabs<K extends string | number>(props: {
  label: string;
  tabs: readonly StepTab<K>[];
  value: K;
  onChange(key: K): void;
  phone: boolean;
  /** The id of the tabpanel they switch, which stepTabId's open tab names. */
  panel?: string;
}) {
  const { tabs, value, phone, panel } = props;
  const move = (event: KeyboardEvent<HTMLButtonElement>, from: number) => {
    const to = { ArrowRight: from + 1, ArrowLeft: from - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    (event.currentTarget.parentElement?.children[(to + tabs.length) % tabs.length] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className={phone ? 'flowsteps' : 'steps'} role="tablist" aria-label={props.label}>
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            id={panel && stepTabId(panel, t.key)}
            type="button"
            role="tab"
            aria-controls={panel}
            aria-selected={on}
            aria-label={t.name}
            tabIndex={on ? 0 : -1}
            className={`${phone ? 'flowstep' : 'steptab'}${on ? ' on' : ''}${t.className ? ` ${t.className}` : ''}`}
            onClick={() => props.onChange(t.key)}
            onKeyDown={(event) => move(event, i)}
          >
            {t.children}
          </button>
        );
      })}
    </div>
  );
}
