// Phone's strip of the week's seven days over one day: each day's shape on a shared time axis, with its free time,
// and a warning when the day looked at is packed. Week and planning's Schedule step use it. Free time counts from
// now on, so a day gone by shows what happened and never free time.

import { addDays, formatMinutes, formatTimeOfDay } from '../../../core/dates';
import { dayBaseAhead, dayFree, DRAWN_DAY, isOpen, isPast, TIGHT_SHARE } from '../../../core/slots';
import type { Slot, SlotContext, Span } from '../../../core/slots';
import type { LocalDate } from '../../../core/types';
import { dayName } from '../weekgrid';
import { Icon } from '../ds/Icon';
import './week.css';

const { from: DAY_FROM, to: DAY_TO } = DRAWN_DAY;
const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const overlaps = (list: readonly Slot[], date: LocalDate, start: number, end: number) => list.some((x) => x.date === date && x.start < end && start < x.end);

const free = (date: LocalDate, ctx: SlotContext) => dayFree(date, 'project', ctx);
const packed = (date: LocalDate, ctx: SlotContext) => free(date, ctx) < dayBaseAhead(date, 'project', ctx) * TIGHT_SHARE;

/** A day in the strip, half an hour a slice: the block being placed, a suggested time, then planned, busy, free or closed. Open time gone by is drawn as closed. */
function DayShape(props: { ctx: SlotContext; placed: readonly Span[]; date: LocalDate; draft?: Slot | null; suggested?: Slot | null; veiled?: ReadonlySet<string> | undefined }) {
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
              : placed && props.veiled?.has(placed.id ?? '')
                ? 'busy'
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
  /** Unscheduled work for that day alone, such as a set day's practice session: a clock marks it. */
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
  /** What each day says under its shape, in place of its free time: the phone's Today says the hours planned. Its say
   *  starts with its text: '2h planned' for '2h'. */
  under?(date: LocalDate): { text: string; say: string };
  /** The blocks outside the tag filter, by id: their time draws as busy, taken but of no kind. */
  veiled?: ReadonlySet<string>;
  /** How many tasks are on each day's list with no time, shown under its date. */
  tasks?(date: LocalDate): number;
  onPick(date: LocalDate): void;
}) {
  const { week, ctx, draft } = props;
  const today = ctx.earliest.date;
  return (
    <div className="wstrip" role="group" aria-label={props.label}>
      {DAYS.map((i) => {
        const date = addDays(week, i);
        const on = date === props.selected;
        const tight = packed(date, ctx);
        const freeText = date < today ? '' : formatMinutes(free(date, ctx));
        const { suggested, noFit, waiting } = props.hint?.(date) ?? {};
        const time = suggested && formatTimeOfDay(suggested.start);
        const under = props.under?.(date);
        const tasks = props.tasks?.(date) ?? 0;
        // The figures it shows under its date, in order, each with the words for what it counts.
        const freeFig = freeText ? { text: freeText, say: `${freeText} free` } : null;
        const noSlot = noFit ? { text: 'No slot', say: 'no slot for this task' } : null;
        const shown = props.suggestions ? [freeFig, time ? { text: time, say: `${time} suggested` } : noSlot] : [noSlot ?? under ?? freeFig];
        const figures = [tasks ? { text: String(tasks), say: `${tasks} task${tasks === 1 ? '' : 's'}` } : null, ...shown].filter((f): f is { text: string; say: string } => !!f?.text);
        const last = figures.at(-1);
        // The day in full, then what it shows, in the order shown (WCAG 2.5.3 Label in Name), so a figure before the last
        // is said bare there and in words after: 'Tue Nov 3, T 3, 1h 30m planned, 6h free'.
        const said = [
          dayName(date),
          `${LETTERS[i]} ${Number(date.slice(8))}`,
          ...figures.slice(0, -1).map((f) => f.text),
          ...(last ? [last.say] : []),
          ...figures.slice(0, -1).map((f) => f.say),
          ...(freeFig && !figures.includes(freeFig) ? [freeFig.say] : []),
          ...(tight ? ['packed'] : []),
          ...(waiting ? [`${waiting} unscheduled`] : []),
        ].join(', ');
        return (
          <button
            key={date}
            type="button"
            className={`wday${props.suggestions ? ' sched' : ''}${on ? ' on' : ''}${tight ? ' tight' : ''}${noFit ? ' nofit' : ''}`}
            aria-pressed={on}
            aria-current={date === today ? 'date' : undefined}
            aria-label={said}
            onClick={() => props.onPick(date)}
          >
            {/* Spaces between the figures, so a check that reads the button's text run together finds them apart; between
                flex items, they're not drawn. */}
            <span>
              <span>{LETTERS[i]} </span>
              <span className={date === today ? 'todayfig' : undefined}>{Number(date.slice(8))}</span>
            </span>{' '}
            {(tasks > 0 || !!waiting) && (
              <span className="wmarks" aria-hidden="true">
                {tasks > 0 && (
                  <span className="wtasks">
                    <Icon name="list" size={16} />
                    {tasks}
                  </span>
                )}
                {!!waiting && <Icon name="clock" size={16} />}
              </span>
            )}{' '}
            {/* A suggestion at the block's own time is the block. */}
            <DayShape ctx={ctx} placed={props.placed} date={date} veiled={props.veiled} draft={draft} suggested={suggested && !(draft?.date === date && draft.start === suggested.start) ? suggested : null} />{' '}
            {props.suggestions ? (
              <>
                <span className="wfree">{freeText}</span>{' '}
                {/* A time wider than its day goes on to a second line before am or pm. */}
                <span className="wsug">
                  {time ? (
                    <>
                      {time.slice(0, -2)}
                      <wbr />
                      {time.slice(-2)}
                    </>
                  ) : (
                    noFit && 'No slot'
                  )}
                </span>
              </>
            ) : (
              <span className="wfree">{noFit ? 'No slot' : under ? under.text : freeText}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Says when a day is packed, as its button in the strip does. */
export function PackedDay(props: { date: LocalDate; ctx: SlotContext }) {
  const { date, ctx } = props;
  if (!packed(date, ctx)) return null;
  return (
    <div className="warn">
      <div>
        <div className="strong">{`${dayName(date)} is packed`}</div>
        <div>{`${formatMinutes(free(date, ctx))} free of ${formatMinutes(dayBaseAhead(date, 'project', ctx))} available that day.`}</div>
      </div>
    </div>
  );
}
