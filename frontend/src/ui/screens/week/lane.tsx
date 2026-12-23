// Week's To schedule cards: work in the week waiting for a time, each dragged onto a day or opening its task's or
// practice's popup, with its To schedule section first (today/ToScheduleRows.tsx).

import { formatDate, formatMinutes, formatWeekday, spokenMinutes, weekday } from '../../../core/dates';
import { whySaid } from '../../../core/setTimes';
import { practiceTime } from '../../../core/slots';
import type { Slot, SlotContext } from '../../../core/slots';
import { useApp } from '../../app/store';
import { dragCard } from '../../components/weekgrid';
import { KIND_WORD } from '../../components/blocks/describe';
import { DAY_NAMES, sayTime } from '../../components/editors/PracticeSchedule';
import type { LaneItem } from './data';
import type { LocalDate } from '../../../core/types';
// The card styles, for Today too.
import './week.css';
import { Icon } from '../../components/ds/Icon';

export const KIND_CLASS = { project: 'k-project', practice: 'k-practice', one_off: 'k-maint', planning: 'k-planning' } as const;

/** '5 · 4h 30m', after To schedule: a practice counts its sessions, anything else counts once. */
export const laneCount = (items: readonly LaneItem[]) =>
  `${items.reduce((n, x) => n + (x.sessions ?? 1), 0)} · ${formatMinutes(items.reduce((sum, x) => sum + x.left, 0))}`;

const datesText = (d: LaneItem['dates']) => (!d ? '' : d.from === d.to ? formatDate(d.from) : `${formatDate(d.from)} to ${formatDate(d.to)}`);

/** A set day's session: its day and the time it aims for there. */
export const sessionDay = (item: LaneItem) => {
  if (!item.practice || !item.dates) return null;
  const day = weekday(item.dates.from);
  return { day, time: practiceTime(item.practice, day) };
};

/** What a chip on Week's days says to a screen reader after its name: '30 minutes on Friday around 9:30 AM', or its
 *  line and dates. */
export function laneWords(item: LaneItem): string {
  const s = sessionDay(item);
  if (s && item.days) return `${item.line}${item.why ? `, ${DAY_NAMES[weekday(item.whyOn!)]}, ${sayTime(item.why.time)} ${item.why.why}` : ''}`;
  if (s && item.why) return `${spokenMinutes(item.length)} on ${DAY_NAMES[s.day]}, ${sayTime(item.why.time)} ${item.why.why}`;
  if (s) return `${spokenMinutes(item.length)} on ${DAY_NAMES[s.day]}${s.time === null ? '' : ` around ${sayTime(s.time)}`}`;
  if (item.practice || item.carried) return item.line.replace(' · ', ', ');
  const when = datesText(item.dates);
  const why = item.why ? `, ${sayTime(item.why.time)} ${item.why.why}` : '';
  return `${item.line}${when ? `, ${when}` : ''}${why}`;
}

/** A row's meta line in full words, with its kind, which the row shows by its edge: '1 hour, Not done Nov 1, Project'. */
export const laneSaid = (item: LaneItem) =>
  `${laneWords(item)
    .replaceAll(' · ', ', ')
    .replace(/\b(?:(\d+)h(?: (\d+)m)?|(\d+)m)\b/g, (_, h, m, only) => spokenMinutes(Number(h ?? 0) * 60 + Number(m ?? only ?? 0)))}, ${KIND_WORD[item.kind]}`;

/**
 * A card's name: what it shows, in the order shown, then its kind and what its line leaves out, such as 'Piano, 30m,
 * Practice on Friday, to schedule' or 'Morning run, Thu, 7am is taken, Practice, 30m, to schedule' (WCAG 2.5.3 Label
 * in Name).
 */
export function laneName(item: LaneItem): string {
  const s = sessionDay(item);
  const when = datesText(item.dates);
  const warned = item.dates && item.why;
  const shown = warned ? `${formatWeekday(item.dates!.from)}, ${whySaid(warned, false)}` : item.line.replaceAll(' · ', ', ');
  const rest = warned
    ? `, ${s ? formatMinutes(item.length) : [item.line, when].filter(Boolean).join(', ')}`
    : s
      ? ` on ${DAY_NAMES[s.day]}`
      : `${when ? `, ${when}` : ''}${item.why ? `, ${whySaid(item.why, false)}` : ''}`;
  return `${item.title}, ${shown}, ${KIND_WORD[item.kind]}${rest}, to schedule`;
}

export function LaneCard(props: {
  item: LaneItem;
  ctx: SlotContext;
  /** Off for weeks other than this one: the card only opens. */
  draggable: boolean;
  onOpen(): void;
  onPreview(slot: Slot | null): void;
  onDrop(slot: Slot): void;
  /** Let go over a day's band on Week, which gives it that day with no time. */
  onBand?(date: LocalDate): void;
}) {
  const { item } = props;
  const { platform } = useApp();
  return (
    <button
      type="button"
      className={`lanecard ${KIND_CLASS[item.kind]}`}
      aria-haspopup="dialog"
      aria-label={laneName(item)}
      onPointerDown={props.draggable ? (e) => dragCard(e, item, props.ctx, { preview: props.onPreview, drop: props.onDrop, haptic: platform.haptic, ...(props.onBand ? { band: props.onBand } : {}) }) : undefined}
      onClick={props.onOpen}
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
    </button>
  );
}
