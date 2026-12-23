// To schedule, on both layouts: work in the week waiting for a time, as cards that drag onto a day or open their
// suggested times.

import { addDays, formatDate, formatMinutes, formatTimeOfDay, formatWeekday, today, weekday, weekStart } from '../../../core/dates';
import { whySaid } from '../../../core/setTimes';
import { practiceTime } from '../../../core/slots';
import type { Slot, SlotContext } from '../../../core/slots';
import { useApp } from '../../app/store';
import { dragCard } from '../../components/weekgrid';
import { KIND_WORD } from '../../components/blocks/describe';
import { DAY_NAMES, sayMinutes, sayTime } from '../../components/editors/PracticeSchedule';
import { TaskName } from '../../components/task/TaskName';
import { useOpenPractice } from '../../components/blocks/BlockName';
import { dayName } from '../../components/weekgrid';
import type { LaneItem } from './data';
import type { LocalDate } from '../../../core/types';
// The card styles, for Today too.
import './week.css';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { TagPills } from '../../components/ds/TagPill';
import type { CalendarTags } from '../../components/blocks/BlockTags';
import { matchesFilter, tagsOf, tagsShown } from '../../../core/tags';

const KIND_CLASS = { project: 'k-project', practice: 'k-practice', one_off: 'k-maint', planning: 'k-planning' } as const;

/** '5 · 4h 30m', after To schedule: a practice counts its sessions, anything else counts once. */
export const laneCount = (items: readonly LaneItem[]) =>
  `${items.reduce((n, x) => n + (x.sessions ?? 1), 0)} · ${formatMinutes(items.reduce((sum, x) => sum + x.left, 0))}`;

const datesText = (d: LaneItem['dates']) => (!d ? '' : d.from === d.to ? formatDate(d.from) : `${formatDate(d.from)} to ${formatDate(d.to)}`);

/** A set day's session: its day and the time it aims for there. */
const sessionDay = (item: LaneItem) => {
  if (!item.practice || !item.dates) return null;
  const day = weekday(item.dates.from);
  return { day, time: practiceTime(item.practice, day) };
};

/** To schedule's cards under the tag filter: only those whose task has its tags. */
export const laneShown = (items: readonly LaneItem[], tags: CalendarTags | undefined) => items.filter((x) => matchesFilter(tagsOf(x.task?.tags), tags?.filter ?? null));

/** What a chip on Week's days says to a screen reader after its name: '30 minutes on Friday around 9:30 AM', or its
 *  line and dates. */
export function laneWords(item: LaneItem): string {
  const s = sessionDay(item);
  if (s && item.why) return `${sayMinutes(item.length)} on ${DAY_NAMES[s.day]}, ${sayTime(item.why.time)} ${item.why.why}`;
  if (s) return `${sayMinutes(item.length)} on ${DAY_NAMES[s.day]}${s.time === null ? '' : ` around ${sayTime(s.time)}`}`;
  if (item.practice || item.carried) return item.line.replace(' · ', ', ');
  const when = datesText(item.dates);
  const why = item.why ? `, ${sayTime(item.why.time)} ${item.why.why}` : '';
  return `${item.line}${when ? `, ${when}` : ''}${why}`;
}

/**
 * A card's name: what it shows, in the order shown, then its kind and what its line leaves out, such as 'Piano, 30m,
 * Practice on Friday, to schedule' or 'Morning run, Thu, 7am is taken, Practice, 30m, to schedule' (WCAG 2.5.3 Label
 * in Name), then its tags.
 */
function laneName(item: LaneItem, tags: readonly string[]): string {
  const s = sessionDay(item);
  const when = datesText(item.dates);
  const warned = item.dates && item.why;
  const shown = warned ? `${formatWeekday(item.dates!.from)}, ${whySaid(warned, false)}` : item.line.replaceAll(' · ', ', ');
  const rest = warned
    ? `, ${s ? formatMinutes(item.length) : [item.line, when].filter(Boolean).join(', ')}`
    : s
      ? ` on ${DAY_NAMES[s.day]}`
      : `${when ? `, ${when}` : ''}${item.why ? `, ${whySaid(item.why, false)}` : ''}`;
  return `${item.title}, ${shown}, ${KIND_WORD[item.kind]}${rest}, to schedule${tags.length ? `, tags: ${tags.join(', ')}` : ''}`;
}

export function LaneCard(props: {
  item: LaneItem;
  ctx: SlotContext;
  open: boolean;
  /** Off for weeks other than this one: the card only opens. */
  draggable: boolean;
  onToggle(): void;
  onPreview(slot: Slot | null): void;
  onDrop(slot: Slot): void;
  /** As it lifts to drag, and as it's put down: To schedule's sheet on Today steps aside meanwhile. */
  onLift?(): void;
  onPut?(): void;
  /** Its task's tags as pills after its line, less those the tag filter chose; named in full. */
  tags?: CalendarTags;
  /** Let go over a day's band on Week, which gives it that day with no time. */
  onBand?(date: LocalDate): void;
}) {
  const { item } = props;
  const { platform } = useApp();
  const all = tagsOf(item.task?.tags);
  const shown = props.tags ? tagsShown(all, props.tags.filter) : [];
  return (
    <button
      type="button"
      className={`lanecard ${KIND_CLASS[item.kind]}${props.open ? ' on' : ''}`}
      aria-expanded={props.open}
      aria-label={laneName(item, all)}
      onPointerDown={props.draggable ? (e) => dragCard(e, item, props.ctx, { preview: props.onPreview, drop: props.onDrop, haptic: platform.haptic, lift: props.onLift, put: props.onPut, ...(props.onBand ? { band: props.onBand } : {}) }) : undefined}
      onClick={props.onToggle}
    >
      <span className="strong lanet">{item.title}</span>{' '}
      {item.why && item.dates ? (
        <span className="small quiet lanewarn">
          <Icon name="warning" size={16} />
          {`${formatWeekday(item.dates.from)} · ${whySaid(item.why, false)}`}
        </span>
      ) : (
        <span className="small quiet">{item.line}</span>
      )}
      {shown.length > 0 && <TagPills tags={shown} colourOf={props.tags!.colourOf} size="meta" />}
    </button>
  );
}

/**
 * An opened card: its suggested times, Choose a time, Skip a set day, Remove from this week, Drop and Mark done. Work
 * passed over at the last planning asks Keep or Drop before it offers times.
 */
export function LaneActions(props: {
  item: LaneItem;
  /** Off for weeks other than this one, which plan through Schedule. */
  canPlace: boolean;
  onPlace(slot: Slot): void;
  onChoose?(): void;
  /** A set day's session: skips that one session this week. */
  onSkipDay?(): void;
  onTakeOut(): void;
  /** Work that didn't get done: Keep answers Still want this?, and Drop gives it up, its history kept. */
  onKeep?(): void;
  onDrop?(): void;
  onDone(): void;
  onClose(): void;
}) {
  const { item } = props;
  const { clock, layout } = useApp();
  const asking = !!item.carried?.stale;
  const canPlace = props.canPlace && !asking;
  // Next week's time, offered when nothing fits this one, says its date.
  const lastDay = addDays(weekStart(today(clock)), 6);
  const openPractice = useOpenPractice();
  const btn = { size: 'compact' as const };
  const when = datesText(item.dates);
  const s = sessionDay(item);
  const sub = s
    ? `Practice, ${formatMinutes(item.length)} on ${DAY_NAMES[s.day]}${s.time === null ? ', any time' : `, usually ${formatTimeOfDay(s.time)}`}`
    : item.practice
      ? `Practice, ${item.line.replace(' · ', ', ')}`
      : item.carried
        ? // Passed over, it says why, as Still want this? asks below.
          `${KIND_WORD[item.kind]}, ${item.carried.stale ? `${formatMinutes(item.left)}, ${item.carried.reason}` : laneWords(item)}`
        : `${KIND_WORD[item.kind]}, ${item.line} to schedule${when ? `, ${when}` : ''}`;
  return (
    <>
      <div>
        {/* A task's name opens its popup, and a practice's opens its own, with no block yet. */}
        <div className="strong mhead">
          {item.task ? (
            <TaskName className="rowname" id={item.task.id} title={item.title} details={!!item.task.notes} />
          ) : item.practice ? (
            <button className="taskname" type="button" onClick={() => openPractice({ practice: item.practice!.id })}>
              {item.title}
            </button>
          ) : (
            item.title
          )}
        </div>
        <div className="small quiet">{sub}</div>
      </div>
      {asking && props.onKeep && props.onDrop && (
        <div className="row">
          <span className="small">Still want this?</span>
          <Button {...btn} variant="primary" type="button" onClick={props.onKeep}>
            Keep
          </Button>
          <Button {...btn} type="button" onClick={props.onDrop}>
            Drop
          </Button>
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
        {canPlace && props.onChoose && (
          <Button {...btn} type="button" onClick={props.onChoose}>
            Choose a time
          </Button>
        )}
        {s && props.onSkipDay && (
          <Button {...btn} type="button" onClick={props.onSkipDay}>
            Skip {DAY_NAMES[s.day]}
          </Button>
        )}
        {(item.practice || (item.picked && !item.dates)) && (
          <Button {...btn} type="button" onClick={props.onTakeOut}>
            Remove from this week
          </Button>
        )}
        {item.carried && !asking && props.onDrop && (
          <Button {...btn} type="button" onClick={props.onDrop}>
            Drop
          </Button>
        )}
        {item.task && (
          <Button {...btn} type="button" onClick={props.onDone}>
            Mark done
          </Button>
        )}
        <Button {...btn} type="button" onClick={props.onClose}>
          Close
        </Button>
      </div>
    </>
  );
}
