// To schedule (docs/design.md): the work this week still to place, one row each, grouped, each a drag source with its
// tap path, and one empty line. Rows for desktop Today's card and the phone sheets; cards for Week's one-row band and
// the Schedule step.

import type { DragEvent, PointerEvent, ReactNode } from 'react';
import { Empty, ListRow } from './Layout';
import { KindMark } from './Kinds';
import type { Kind } from './Kinds';
import './parts.css';

export interface ToScheduleItem {
  id: string;
  title: string;
  kind: Kind;
  /** Its estimate left, or a practice's sessions left, as shown: '2h left'; or a warning with its icon. */
  meta: ReactNode;
}

export function ToScheduleList(props: {
  label: string;
  groups: readonly { label?: string; items: readonly ToScheduleItem[] }[];
  variant?: 'row' | 'card';
  /** The tap path for every drag: Schedule…, opening the suggested times. Left out when the name is the tap path. */
  action?(item: ToScheduleItem): ReactNode;
  /** The row's name as its tap path, such as a button that opens the item's popup; its title as text otherwise. */
  name?(item: ToScheduleItem): ReactNode;
  onDragStart?(item: ToScheduleItem, event: DragEvent): void;
  /** A press on the row, for a drag held and moved by pointer, as on Today's day. */
  onPress?(item: ToScheduleItem, event: PointerEvent<HTMLLIElement>): void;
  empty: string;
}) {
  const items = props.groups.flatMap((g) => g.items);
  if (!items.length) return <Empty>{props.empty}</Empty>;
  const card = props.variant === 'card';
  return (
    <div className={`toschedule${card ? ' cards' : ''}`} role="group" aria-label={props.label}>
      {props.groups.map((g, i) =>
        g.items.length ? (
          <ul key={g.label ?? i} aria-label={g.label}>
            {g.items.map((item) => (
              <li
                key={item.id}
                draggable={!!props.onDragStart}
                onDragStart={(e) => props.onDragStart?.(item, e)}
                onPointerDown={props.onPress ? (e) => props.onPress!(item, e) : undefined}
                className={card ? 'tscard' : undefined}
              >
                <ListRow leading={<KindMark kind={item.kind} />} title={props.name ? props.name(item) : item.title} meta={item.meta} trailing={props.action?.(item)} />
              </li>
            ))}
          </ul>
        ) : null,
      )}
    </div>
  );
}
