// Phone's strip of the week's seven days over one day: each day's shape on a shared time axis, with its free time,
// and a warning when the day looked at is packed. Week and planning's Schedule step use it. Free time counts from
// now on, so a day gone by shows what happened and never free time.

import { addDays, formatDate, formatMinutes, formatTimeOfDay, formatWeekdayLong } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import { dayBaseAhead, dayFree, DRAWN_DAY, isOpen, isPast, TIGHT_SHARE } from '../../../core/slots';
import type { Slot, SlotContext, Span } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { plural } from '../../../core/words';
import { dayName } from '../weekgrid';
import { Icon } from '../ds/Icon';
import { BarColumns } from '../ds/Meter';
import type { BarColumn } from '../ds/Meter';
import './week.css';

const { from: DAY_FROM, to: DAY_TO } = DRAWN_DAY;
const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const overlaps = (list: readonly Slot[], date: LocalDate, start: number, end: number) => list.some((x) => x.date === date && x.start < end && start < x.end);

const free = (date: LocalDate, ctx: SlotContext) => dayFree(date, 'project', ctx);
const packed = (date: LocalDate, ctx: SlotContext) => free(date, ctx) < dayBaseAhead(date, 'project', ctx) * TIGHT_SHARE;

/** A day in the strip, half an hour a slice: the block being placed, a suggested time, then planned, busy, free or closed. Open time gone by is drawn as closed. */
function DayShape(props: { ctx: SlotContext; placed: readonly Span[]; date: LocalDate; draft?: Slot | null; suggested?: Slot | null }) {
  const { ctx, date } = props;
  const hit = (x: Slot | null | undefined, m: number) => !!x && x.date === date && x.start < m + 30 && m < x.end;
  return (
    <span className="wshape" aria-hidden="true">
      {Array.from({ length: (DAY_TO - DAY_FROM) / 30 }, (_, k) => {
        const m = DAY_FROM + k * 30;
        const busy = overlaps(ctx.busy, date, m, m + 30);
        const placed = props.placed.find((x) => hit(x, m));
        const cls = hit(props.draft, m)
          ? 'draft'
          : hit(props.suggested, m)
            ? 'sug'
            : !isOpen(ctx.availability, date, m, 'project') && !busy
              ? 'closed'
              : placed
                ? `planned${placed.kind === 'practice' ? ' practice' : placed.kind === 'one_off' ? ' maint' : ''}`
                : busy
                  ? 'busy'
                  : isPast(date, m, ctx)
                    ? 'closed'
                    : 'free';
        return <span key={m} className={`sl ${cls}`} />;
      })}
    </span>
  );
}

/** What a day says about the work being placed: its suggested time there, or that it fits nowhere that day. */
export interface DayHint {
  suggested?: Slot | null;
  noFit?: boolean;
  /** Work waiting in To schedule for that day, such as a set day's practice session. */
  waiting?: number;
}

export function DayStrip(props: {
  week: LocalDate;
  /** What the group is called: 'Choose a day', or 'Compare days' while scheduling. */
  label: string;
  selected: LocalDate;
  /** Free time, events and open hours. */
  ctx: SlotContext;
  /** What the shapes draw as planned: ctx's own, less any block being changed. */
  placed: readonly Span[];
  /** The block being placed or moved. */
  draft?: Slot | null;
  hint?(date: LocalDate): DayHint;
  /** Names each day's suggested time on a line of its own, as Schedule does. */
  suggestions?: boolean;
  /** How many tasks are on each day's list with no time, shown under its date. */
  tasks?(date: LocalDate): number;
  onPick(date: LocalDate): void;
}) {
  const { week, ctx, draft } = props;
  const today = ctx.earliest.date;
  const columns = DAYS.map((i): BarColumn => {
    const date = addDays(week, i);
    const tight = packed(date, ctx);
    const freeText = date < today ? '' : formatMinutes(free(date, ctx));
    const { suggested, noFit, waiting } = props.hint?.(date) ?? {};
    const time = suggested && formatTimeOfDay(suggested.start);
    const tasks = props.tasks?.(date) ?? 0;
    const noSlot = noFit && !time ? ['no slot for this task'] : [];
    return {
      // What it shows, spelled out in the order shown: 'Tuesday Nov 3, 2 tasks, 14 hours 30 minutes free, 1 to schedule'.
      name: [
        `${formatWeekdayLong(date)} ${formatDate(date)}`,
        ...(tasks ? [plural(tasks, 'task')] : []),
        ...(props.suggestions ? [] : noSlot),
        ...(freeText ? [`${minutesSaid(free(date, ctx))} free`] : []),
        ...(tight ? ['packed'] : []),
        ...(props.suggestions ? (time ? [`${time} suggested`] : noSlot) : []),
        ...(waiting ? [`${waiting} to schedule`] : []),
      ].join(', '),
      day: { letter: LETTERS[i]!, date: Number(date.slice(8)), today: date === today },
      mark: tasks > 0 && (
        <span className="wtasks">
          <Icon name="list" size={16} />
          {tasks}
        </span>
      ),
      waiting: !!waiting,
      // A suggestion at the block's own time is the block.
      shape: <DayShape ctx={ctx} placed={props.placed} date={date} draft={draft} suggested={suggested && !(draft?.date === date && draft.start === suggested.start) ? suggested : null} />,
      label: noFit && !props.suggestions ? 'No slot' : freeText,
      ...(props.suggestions
        ? {
            // At the largest text a time breaks before am or pm, rather than run into the next day's.
            second: time ? (
              <>
                {time.slice(0, -2)}
                <wbr />
                {time.slice(-2)}
              </>
            ) : noFit ? (
              'No slot'
            ) : (
              ''
            ),
          }
        : {}),
      current: date === props.selected,
      className: `wday${props.suggestions ? ' sched' : ''}${date === today ? ' today' : ''}${tight ? ' tight' : ''}${noFit ? ' nofit' : ''}`,
    };
  });
  return <BarColumns className="wstrip" label={props.label} columns={columns} onPick={(i) => props.onPick(addDays(week, i))} />;
}

/** Says when a day is packed, as its button in the strip does. */
export function PackedDay(props: { date: LocalDate; ctx: SlotContext }) {
  const { date, ctx } = props;
  if (!packed(date, ctx)) return null;
  return (
    <div className="warn">
      <div>
        <div className="strong">{dayName(date)} is packed</div>
        <div>
          {formatMinutes(free(date, ctx))} free of {formatMinutes(dayBaseAhead(date, 'project', ctx))} available that day.
        </div>
      </div>
    </div>
  );
}
