// The week's unscheduled work: its count, what a chip above the week's days says, and what can be done with a practice's
// session, opened.

import { addDays, formatMinutes, formatTimeOfDay, today, weekday, weekStart } from '../../../core/dates';
import { practiceTime } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import { useApp } from '../../app/store';
import { DAY_NAMES, sayMinutes, sayTime } from '../../components/editors/PracticeSchedule';
import { useOpenPractice } from '../../components/blocks/BlockName';
import { dayName } from '../../components/weekgrid';
import type { LaneItem } from './data';
// The panel's styles, for Today too.
import './week.css';
import { Button } from '../../components/ds/Button';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { matchesFilter, tagsOf } from '../../../core/tags';

/** '5 · 4h 30m', after Unscheduled: a practice counts its sessions, anything else counts once. */
export const laneCount = (items: readonly LaneItem[]) =>
  `${items.reduce((n, x) => n + (x.sessions ?? 1), 0)} · ${formatMinutes(items.reduce((sum, x) => sum + x.left, 0))}`;

/** Whether Schedule has any of these to place: the week's picks and practices, not work that's left over. */
export const canSchedule = (items: readonly LaneItem[]) => items.some((x) => x.picked || x.practice);

/** A set day's session: its day and the time it aims for there. */
const sessionDay = (item: LaneItem) => {
  if (!item.practice || !item.dates) return null;
  const day = weekday(item.dates.from);
  return { day, time: practiceTime(item.practice, day) };
};

/** Unscheduled's rows under the tag filter: only those whose task has its tags. */
export const laneShown = (items: readonly LaneItem[], tags: CalendarTags | undefined) => items.filter((x) => matchesFilter(tagsOf(x.task?.tags), tags?.filter ?? null));

/** What a set day's session, a chip above its day, says to a screen reader after its name: '30 minutes on Friday around 9:30 AM'. */
export function sessionWords(item: LaneItem): string {
  const s = sessionDay(item)!;
  const at = item.why ? `, ${sayTime(item.why.time)} ${item.why.why}` : s.time === null ? '' : ` around ${sayTime(s.time)}`;
  return `${sayMinutes(item.length)} on ${DAY_NAMES[s.day]}${at}`;
}

/** A session's name, which opens its practice's popup, with no block yet. */
export function SessionName(props: { item: LaneItem }) {
  const openPractice = useOpenPractice();
  return (
    <button className="taskname" type="button" onClick={() => openPractice({ practice: props.item.practice!.id })}>
      {props.item.title}
    </button>
  );
}

/** What it is, under its name: 'Practice, 30m on Friday, usually 9:30am'. */
export function sessionLine(item: LaneItem): string {
  const s = sessionDay(item);
  return s
    ? `Practice, ${formatMinutes(item.length)} on ${DAY_NAMES[s.day]}${s.time === null ? ', any time' : `, usually ${formatTimeOfDay(s.time)}`}`
    : `Practice, ${item.line.replace(' · ', ', ')}`;
}

/** An opened session: its name and what it is, which the phone's sheet has for its heading, its suggested times, Choose a time, Skip a set day and Remove from this week. */
export function LaneActions(props: {
  item: LaneItem;
  /** Off for weeks other than this one, which plan through Schedule. */
  canPlace: boolean;
  onPlace(slot: Slot): void;
  onChoose(): void;
  /** A set day's session: skips that one session this week. */
  onSkipDay(): void;
  onTakeOut(): void;
  onClose(): void;
}) {
  const { item, canPlace } = props;
  const { clock, layout } = useApp();
  // Next week's time, offered when nothing fits this one, says its date.
  const lastDay = addDays(weekStart(today(clock)), 6);
  const btn = { size: 'compact' as const };
  const s = sessionDay(item);
  return (
    <>
      {layout !== 'phone' && (
        <div>
          <div className="strong">
            <SessionName item={item} />
          </div>
          <div className="small quiet">{sessionLine(item)}</div>
        </div>
      )}
      {canPlace && (
        <div className={layout === 'phone' ? 'stack8' : 'row'} role="group" aria-label={`Suggested times for ${item.title}`}>
          {item.offers.map((o, i) => (
            <Button key={`${o.date}${o.start}`} {...btn} variant={i === 0 ? 'primary' : 'secondary'} type="button" onClick={() => props.onPlace(o)}>
              {o.date > lastDay ? dayName(o.date) : dayName(o.date).slice(0, 3)} {formatTimeOfDay(o.start)} to {formatTimeOfDay(o.end)}
            </Button>
          ))}
          {item.offers.length === 0 && (
            <p className="small">{s ? `No open time on ${DAY_NAMES[s.day]}. Drag it to any time.` : 'No open time fits it this week. Drag it to any time.'}</p>
          )}
        </div>
      )}
      {canPlace && item.note && <p className="small quiet">{item.note}</p>}
      <div className="row">
        {canPlace && (
          <Button {...btn} variant="quiet" type="button" onClick={props.onChoose}>
            Choose a time
          </Button>
        )}
        {s && (
          <Button {...btn} type="button" onClick={props.onSkipDay}>
            Skip {DAY_NAMES[s.day]}
          </Button>
        )}
        <Button {...btn} type="button" onClick={props.onTakeOut}>
          Remove from this week
        </Button>
        {layout !== 'phone' && (
          <Button {...btn} type="button" data-esc onClick={props.onClose}>
            Close
          </Button>
        )}
      </div>
    </>
  );
}
