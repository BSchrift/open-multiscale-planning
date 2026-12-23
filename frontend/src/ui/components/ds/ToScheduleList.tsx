// To schedule (docs/design.md): the work still to place, one part wherever it's listed. As rows, grouped, each led by its
// kind's mark, its title opening its popup: desktop Today's card, the phone's sheets, Plan today and the Schedule step's
// lists. Desktop Today's card holds its four states: its rows, its head line alone when only later work waits, folded
// beside Plan today, and left out with nothing waiting. As Week's band, one row of cards beside the title, scrolling
// sideways when they don't fit.

import { Fragment } from 'react';
import type { PointerEvent, ReactNode, Ref } from 'react';
import { Button } from './Button';
import { Icon } from './Icon';
import { KindMark } from './Kinds';
import type { Kind } from './Kinds';
import { Card, ListRow } from './Layout';
import './parts.css';

export interface ToScheduleItem {
  id: string;
  title: string;
  kind: Kind;
  /** Its estimate left, or a practice's sessions left, as shown: '2h left'; or a warning with its icon. */
  meta?: ReactNode;
  /** The meta line in full words, where it's shown short. */
  metaSaid?: string;
  /** It has details: the mark after its title, said with it. */
  details?: boolean;
  /** Its own mark beside the kind's, such as the Schedule step's number or check. */
  mark?: ReactNode;
  /** The one being placed, in the Schedule step. */
  current?: boolean;
  /** Its title opens no popup, such as a practice's in the Schedule step, which is only picked. */
  popup?: false;
  /** In Week's band, a card's whole name: what it shows, then its kind. */
  said?: string;
}

export interface ToScheduleGroup {
  /** Its heading, or its name alone with `unheaded`. */
  label?: string;
  unheaded?: boolean;
  /** Its name, when it says more than the heading. */
  said?: string;
  /** After the heading, quiet: a date or a count. */
  note?: ReactNode;
  /** In the order it's placed in, so numbered for a screen reader. */
  ordered?: boolean;
  items: readonly ToScheduleItem[];
}

interface Rows {
  groups: readonly ToScheduleGroup[];
  onOpen?(item: ToScheduleItem): void;
  /** One action at a row's end. */
  action?(item: ToScheduleItem): ReactNode;
  /** Controls on a line under a row's words, such as Plan today's times. */
  controls?(item: ToScheduleItem): ReactNode;
  /** A press on a row, for a drag held and moved by pointer. */
  onPress?(item: ToScheduleItem, event: PointerEvent<HTMLElement>): void;
}

export interface ToScheduleWaiting {
  /** How many can go today, and how many wait this week. */
  today: number;
  week: number;
  /** Something changed since the week was planned. */
  since: boolean;
  /** Plan today is open beside it. */
  folded?: boolean;
  /** Drawn with nothing in it: opened from elsewhere to land on. */
  kept?: boolean;
}

/** What desktop Today's card shows: its rows, its head line alone, folded beside Plan today, or nothing at all. */
export function toScheduleState(w: ToScheduleWaiting): 'full' | 'head' | 'folded' | 'out' {
  if (!w.week && !w.since && !w.kept) return 'out';
  if (w.folded) return 'folded';
  return w.today ? 'full' : 'head';
}

export function ToScheduleList(
  props: Rows &
    (
      | { as?: 'list' }
      | {
          as: 'card';
          waiting: ToScheduleWaiting;
          /** Opens Week with its band in view. */
          onWeek(): void;
          /** Since you planned, over the rows. */
          since?: ReactNode;
          /** Change this week's plan: under the rows, or at the head line's end. */
          end?: ReactNode;
          dragging?: boolean;
          ref?: Ref<HTMLElement>;
          tabIndex?: number;
          children?: ReactNode;
        }
      | { as: 'band'; count: string; empty: string; ref?: Ref<HTMLElement> }
    ),
) {
  if (props.as === 'band') {
    const items = props.groups.flatMap((g) => g.items);
    return (
      <section ref={props.ref} className="tosched wkband" aria-label="To schedule" data-unscheduled tabIndex={-1}>
        <h2>
          To schedule {props.count && <span className="quiet">{props.count}</span>}
        </h2>
        {!props.count && <span className="small quiet">{props.empty}</span>}
        {items.length > 0 && (
          <div className="lanerow">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`lanecard ${item.kind === 'oneoff' ? 'k-maint' : `k-${item.kind}`}`}
                aria-haspopup="dialog"
                aria-label={item.said}
                onPointerDown={props.onPress && ((e) => props.onPress!(item, e))}
                onClick={() => props.onOpen?.(item)}
              >
                <span className="strong lanet">{item.title}</span> <span className="small quiet">{item.meta}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    );
  }
  if (props.as !== 'card') return <RowGroups {...props} />;
  const { waiting } = props;
  const state = toScheduleState(waiting);
  if (state === 'out') return null;
  return (
    <Card
      ref={props.ref}
      className={`tosched tscard stack8${props.dragging ? ' drop' : ''}`}
      title="To schedule"
      {...(waiting.week
        ? {
            meta: (
              <span className="tsmeta">
                {waiting.today > 0 && (
                  <>
                    <span>{waiting.today} today</span>
                    <span aria-hidden="true"> · </span>
                  </>
                )}
                <Button variant="quiet" size="compact" type="button" onClick={props.onWeek}>
                  {waiting.week} this week
                </Button>
              </span>
            ),
          }
        : {})}
      action={state === 'full' ? undefined : props.end}
      {...(props.tabIndex === undefined ? {} : { tabIndex: props.tabIndex })}
    >
      {state !== 'folded' && props.since}
      {state === 'full' && (
        <>
          <RowGroups {...props} />
          {props.end}
        </>
      )}
      {props.children}
    </Card>
  );
}

function RowGroups(props: Rows) {
  return (
    <>
      {props.groups.map((g, i) => {
        if (!g.items.length) return null;
        const List = g.ordered ? 'ol' : 'ul';
        const rows = (
          <List className="tslist" aria-label={g.said ?? g.label}>
            {g.items.map((item) => (
              <li key={item.id} className={props.onPress ? 'tsrow drags' : 'tsrow'} data-row={item.id} onPointerDown={props.onPress && ((e) => props.onPress!(item, e))}>
                <ListRow
                  leading={
                    <>
                      <KindMark kind={item.kind} />
                      {item.mark && (
                        <span className="tsmark" aria-hidden="true">
                          {item.mark}
                        </span>
                      )}
                    </>
                  }
                  title={item.details ? <>{item.title} <Icon name="notes" size={16} className="tsnotes" /></> : item.title}
                  {...(item.details ? { states: ['has details'] } : {})}
                  {...(item.meta ? { meta: item.meta } : {})}
                  {...(item.metaSaid ? { metaSaid: item.metaSaid } : {})}
                  {...(props.onOpen ? { onOpen: () => props.onOpen!(item) } : {})}
                  {...(item.current ? { current: true } : {})}
                  popup={item.popup !== false}
                  trailing={props.action?.(item)}
                />
                {props.controls?.(item)}
              </li>
            ))}
          </List>
        );
        if (!g.label) return <Fragment key={i}>{rows}</Fragment>;
        return (
          <section key={g.said ?? g.label} className="stack8" aria-label={g.said ?? g.label}>
            {!g.unheaded && (
              <h3 className="tdsh">
                {g.label}
                {g.note && <> <span className="quiet">{g.note}</span></>}
              </h3>
            )}
            {rows}
          </section>
        );
      })}
    </>
  );
}
