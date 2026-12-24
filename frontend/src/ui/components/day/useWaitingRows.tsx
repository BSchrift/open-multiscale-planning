// Tasks waiting for a day or a time, a task a row as on a day's list: No day yet (useNoDay), and Plan today's lists. Each
// row ticks and opens as the day's own rows do, and ends with what gives it a time: an open one that day where the list
// offers them, the day shown, which one press gives, and the week's calendar for another, with Choose a time. Twelve
// show, then Show more.

import { useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { weekDates } from '../../../core/dates';
import type { DayListRow, NoDayRow } from '../../../core/dayList';
import { dayWords } from '../../../core/dayWords';
import type { LocalDate } from '../../../core/types';
import { useWeekActions } from '../../screens/week/useWeekActions';
import type { CalendarTags } from '../blocks/BlockTags';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';
import { useFocusLanding } from '../useFocusLanding';
import type { RowActions } from './DayRow';
import { GiveDay } from './GiveDay';
import { useDayRows } from './useDayRows';

/** How many rows show before Show more, as in Review's Unscheduled, unless the list says. */
const SHOWN_ROWS = 12;
/** How soon after a press takes a row away another there is taken as the same one, pressed twice. */
const TWICE_MS = 400;

/**
 * For a press that takes its row away: once, and held down, Enter doesn't press the next row's too, which focus goes on
 * to and which closes up under the finger.
 */
export function useOncePress() {
  const at = useRef(-Infinity);
  /** Whether a press just took a row away. */
  const twice = () => performance.now() - at.current < TWICE_MS;
  const press = (go: () => void) => ({
    onKeyDown: (e: { key: string; repeat: boolean; preventDefault(): void }) => e.key === 'Enter' && e.repeat && e.preventDefault(),
    onClick: () => {
      if (twice()) return;
      at.current = performance.now();
      go();
    },
  });
  return { twice, press };
}

/** The controls at a row's end, as focus finds them. */
type Control = 'time' | 'give' | 'giveday';

/** What gives a row a time, for a list that offers them. */
export interface RowTimes {
  /** Its open time, which one press places it at: '5pm', or with the day where the list is a week's, 'Tue 5pm'. */
  of(row: DayListRow): string | undefined;
  /** Places it there. undone: once Undo has put it back. */
  place(row: DayListRow, undone: () => void): void;
  /** Places it by hand. */
  choose(row: DayListRow): void;
  /** Takes it out of the week, for one picked for it. */
  takeOut?(row: DayListRow): ((undone: () => void) => void) | undefined;
}

/** The calendar at the end of a row that takes a time but no day, such as a repeat's or a practice's: placed by hand. */
export function ChooseTime(props: { title: string; onClick(): void }) {
  return (
    <div className="giveday">
      <Button variant="icon" size="compact" icon="calendar" label={`Choose a time: ${props.title}`} type="button" onClick={props.onClick} />
    </div>
  );
}

export function useWaitingRows(props: {
  /** The tag filter, for each row's pills. */
  tags?: CalendarTags | undefined;
  rows: readonly NoDayRow[];
  /** The day its rows are given in one press; null for a list with none, whose calendar gives any. */
  day: LocalDate | null;
  /** The week whose other days a row can have, by its Monday. */
  week: LocalDate;
  today: LocalDate;
  /** What the list is called. */
  label: string;
  className?: string;
  /** Where focus goes once nothing is left here. */
  head: RefObject<HTMLElement | null>;
  /** Where it goes with rows left but none with the control just used. */
  rest?: RefObject<HTMLElement | null>;
  actions?: RowActions | undefined;
  /** As a task is given the day shown, before it moves up. */
  onGiven?: ((id: string) => void) | undefined;
  /** They have the day already, so it isn't offered again. */
  given?: boolean;
  times?: RowTimes;
  /** How many rows show before Show more. */
  first?: number;
}) {
  const { rows, day, week, today, head, times, first = SHOWN_ROWS } = props;
  const act = useWeekActions();
  const land = useFocusLanding();
  const list = useRef<HTMLUListElement>(null);
  const { twice, press } = useOncePress();
  const [all, setAll] = useState(false);
  const words = day && dayWords(day, today);
  // On the week's last day there's no other to give.
  const others = weekDates(week).some((d) => d >= today && d !== day);

  const control = (row: DayListRow, which: Control) => list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.task.id)}"] [data-${which}]`);
  /**
   * Once a row has gone, focus goes to the same button on the next that has one, or the one before, never to a circle,
   * where the next press would mark a task done.
   */
  const moveOn = (row: DayListRow, which: Control) => {
    const at = rows.findIndex((r) => r.task.id === row.task.id);
    const around = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
    land(() => around.map((r) => control(r, which)).find(Boolean) ?? (around.length ? (props.rest ?? head) : head).current);
  };
  /** A press that takes the row away and moves focus on. */
  const once = (row: DayListRow, which: Control, go: () => void) => ({
    type: 'button' as const,
    size: 'compact' as const,
    [`data-${which}`]: row.task.id,
    ...press(() => {
      moveOn(row, which);
      go();
    }),
  });
  const end = (row: DayListRow): ReactNode => {
    const { task } = row;
    const time = times?.of(row);
    const canHaveDay = (row as NoDayRow).canHaveDay;
    if (!canHaveDay && !times) return null;
    const takeOut = times?.takeOut?.(row);
    const back = () => land(() => control(row, 'giveday'));
    return (
      <>
        {time !== undefined && (
          <Button className="dltime" aria-label={`${time}: ${task.title}`} {...once(row, 'time', () => times!.place(row, () => land(() => control(row, 'time'))))}>
            {time}
          </Button>
        )}
        {canHaveDay && words && !props.given && (
          <Button
            className="dlgive"
            variant="quiet"
            aria-label={`${words.said.charAt(0).toUpperCase()}${words.said.slice(1)}, add day: ${task.title}`}
            {...once(row, 'give', () => {
              props.onGiven?.(task.id);
              void act.giveDay(task, day!, undefined, () => land(() => control(row, 'give')));
            })}
          >
            <Icon name="plus" size={16} />
            {words.shown}
          </Button>
        )}
        {canHaveDay || takeOut
          ? (others || times) && (
              <GiveDay
                task={task}
                week={week}
                today={today}
                icon
                timeOnly={!canHaveDay}
                {...(times
                  ? {
                      onChoose: () => times.choose(row),
                      ...(takeOut
                        ? {
                            onTakeOut: () => {
                              moveOn(row, 'giveday');
                              takeOut(back);
                            },
                          }
                        : {}),
                    }
                  : {})}
                onUndone={back}
                onGive={(to) => {
                  if (to === (props.given ? day : null)) return;
                  moveOn(row, 'giveday');
                  if (to === day) props.onGiven?.(task.id);
                }}
              />
            )
          : times && <ChooseTime title={task.title} onClick={() => times.choose(row)} />}
      </>
    );
  };
  const { listed, fading, focus, draw } = useDayRows(rows, today, list, head, { ...props.actions, end }, props.tags);
  const shown = all ? listed : listed.slice(0, first + fading);
  const more = listed.length - shown.length;
  return {
    /** Whether anything is here, a row just ticked too, while it fades. */
    any: listed.length > 0,
    /** Whether a press just took a row away. */
    twice,
    /** Back to the first twelve. */
    fold: () => setAll(false),
    list: (
      <>
        <ul ref={list} role="list" aria-label={props.label} className={`dllist dlwaiting${props.className ? ` ${props.className}` : ''}`}>
          {shown.map(draw)}
        </ul>
        {more > 0 && (
          <Button
            className="dlshowmore"
            size="compact"
            type="button"
            onClick={() => {
              setAll(true);
              focus(listed[shown.length]!.task.id);
            }}
          >
            {`Show ${more} more`}
          </Button>
        )}
      </>
    ),
  };
}
