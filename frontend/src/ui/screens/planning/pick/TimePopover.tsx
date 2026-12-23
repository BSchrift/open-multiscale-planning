// A task's time, from its row's time button: how much of it is in this week, and its estimate, or its time left when
// it has some recorded. Both wait for Save, which writes them as one change with Undo; Cancel drops them, and Esc or a
// click outside does when nothing has changed. Mark done, Remove from this week and the week pills act at once. Once all of it is on
// this week's calendar, that's said in place of the This week slider, until a bigger estimate leaves some to add. It
// starts with no day unless it has one: Add day shows the week as a one-row calendar to give it a day from, for that
// day's list, and once it has a day Add time gives it a time range on it. Each has its Clear, and both wait for Save
// too. A repeat has neither here.

import { useId, useRef, useState } from 'react';
import { addDays, formatMinutes, formatWeekday, today } from '../../../../core/dates';
import { betweenOf, validateBetween } from '../../../../core/dayList';
import type { Between } from '../../../../core/dayList';
import { minutesLeft } from '../../../../core/plan';
import { isRepeating } from '../../../../core/schedule';
import type { LocalDate, Minutes } from '../../../../core/types';
import { useApp } from '../../../app/store';
import { useLeave } from '../../../components/editors';
import { EstimateSlider } from '../../../components/EstimateSlider';
import { Popover } from '../../../components/Popover';
import { stopIndex, weekStops } from './model';
import type { PickTask } from './model';
import { Button } from '../../../components/ds/Button';
import { WeekPills } from '../../../components/ds/WeekPills';

/** The day a task has, or '' for none: a run's first day, which a choice here makes its only one. */
const dayOf = (row: PickTask): LocalDate | '' => (row.c.task.schedule?.type === 'once' ? (row.c.task.schedule.from ?? '') : '');

/** A time range's ends as <input type="time"> values, '' for an open end, and back. */
const hhmm = (t: number | null) => (t === null ? '' : `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
const minutesOf = (text: string) => (text ? Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5)) : null);

/** 'Monday, November 16': each day of the calendar named in full, since it shows only the day's letter and date. */
const dayName = (d: LocalDate) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/** The week as a one-row calendar, Monday to Sunday, each day's letter over its date, today ringed and the chosen day
 * filled. A radio group: the arrows move round the days, choosing each, and the chosen day tapped again is no day. */
function WeekCalendar(props: { days: readonly LocalDate[]; today: LocalDate; value: LocalDate | ''; labelledBy: string; autoFocus: boolean; onChange(day: LocalDate | ''): void }) {
  const { days, value } = props;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // One stop in the Tab order: the chosen day, else today, else the first.
  const stop = Math.max(0, days.indexOf(value || props.today));
  return (
    // At the larger text sizes, where seven would run into each other, they wrap four and three.
    <div className="pickcalbox">
      <div className="pickcal" role="radiogroup" aria-labelledby={props.labelledBy}>
        {days.map((d, i) => (
          <button
            key={d}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={d === value}
            aria-current={d === props.today ? 'date' : undefined}
            aria-label={dayName(d)}
            tabIndex={i === stop ? 0 : -1}
            autoFocus={props.autoFocus && i === stop}
            onClick={() => props.onChange(d === value ? '' : d)}
            onKeyDown={(e) => {
              const step = ARROWS[e.key];
              if (!step) return;
              e.preventDefault();
              const next = (i + step + days.length) % days.length;
              props.onChange(days[next]!);
              refs.current[next]?.focus();
            }}
          >
            <span className="pickcalwd">{formatWeekday(d)[0]}</span>
            <span className={d === props.today ? 'pickcalnum todayfig' : 'pickcalnum'}>{Number(d.slice(8))}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** What Save changes about its day: a key is there only when it changed. A time range goes only on a day. */
export interface DayChange {
  /** The day chosen, or '' for none. */
  day?: LocalDate | '';
  /** The time range chosen, or null for none. */
  between?: Between | null;
}

export function TimePopover(props: {
  row: PickTask;
  week: LocalDate;
  phone: boolean;
  /** The week planned and the week after, by their dates, for the pills that move the task between them. */
  names: readonly [string, string];
  /** when is undefined when its day and time are as they were. */
  onSave(week: Minutes, estimate: Minutes, when?: DayChange): void;
  onDone(): void;
  onRemove(): void;
  onMove(): void;
  onClose(): void;
}) {
  const { row } = props;
  const had = dayOf(row);
  const [day, setDay] = useState<LocalDate | ''>(had);
  // Add day shows the calendar before one is chosen, and it stays when the chosen day is tapped again.
  const [dayOpen, setDayOpen] = useState(false);
  const hadBetween = betweenOf(row.c.task);
  // null until Add time, then each end as typed.
  const [range, setRange] = useState<{ from: string; to: string } | null>(hadBetween && { from: hhmm(hadBetween.from), to: hhmm(hadBetween.to) });
  // Which Clear was pressed last, so focus lands on the Add it brings back.
  const [cleared, setCleared] = useState<'day' | 'time' | null>(null);
  const [error, setError] = useState('');
  const days = Array.from({ length: 7 }, (_, i) => addDays(props.week, i));
  // A day outside the week stays a choice, before Monday, so opening this never changes it.
  if (had && !days.includes(had)) days.unshift(had);
  const now = minutesLeft(row.c.task);
  const [estimate, setEstimate] = useState(now);
  // What's already on this week's calendar comes off whatever the estimate becomes.
  const left = Math.max(0, estimate - row.c.ahead);
  const full = !left && row.c.ahead > 0;
  // Added here, or all of it already, it follows the estimate until its own slider moves.
  const [week, setWeek] = useState<Minutes | null>(row.c.picked && row.c.week < row.c.left ? row.c.week : null);
  // All on the calendar, the week isn't asked, so Save leaves its share as it was.
  const shown = full ? (row.c.picked ? row.c.week : 0) : week === null ? left : Math.min(week, left);
  const stops = weekStops(left);
  const from = range && minutesOf(range.from);
  const to = range && minutesOf(range.to);
  const between: Between | null = day && (from != null || to != null) ? { from: from ?? null, to: to ?? null } : null;
  const betweenChanged = !!day && ((between?.from ?? null) !== (hadBetween?.from ?? null) || (between?.to ?? null) !== (hadBetween?.to ?? null));
  const changed = estimate !== now || (row.c.picked ? shown !== row.c.week : week !== null) || day !== had || betweenChanged;
  const [said, setSaid] = useState('');
  const { saveRef, leave } = useLeave(changed, props.onClose, setSaid);
  const id = useId();
  const todayDate = today(useApp().clock);
  const btn = { size: 'compact' as const, className: props.phone ? 'grow' : undefined };
  const save = () => {
    const wrong = between && validateBetween(between);
    if (wrong) return setError(wrong);
    const when: DayChange = { ...(day !== had ? { day } : {}), ...(day && betweenChanged ? { between } : {}) };
    // Not yet in the week, Save is what adds it.
    if (changed || !row.c.picked) props.onSave(shown, estimate, Object.keys(when).length ? when : undefined);
    props.onClose();
  };
  const edit = () => {
    setSaid('');
    setError('');
  };
  const text = `${formatMinutes(shown)} of ${formatMinutes(left)}`;
  const ahead = formatMinutes(row.c.ahead);
  return (
    <Popover label={row.title} onClose={leave}>
      <div className="timepop stack8">
        <h2>{row.title}</h2>
        {full ? (
          <p className="small">{estimate ? `All ${formatMinutes(estimate)} is` : `${ahead} is`} on your calendar this week.</p>
        ) : (
          <>
            <div className="estslider">
              <label className="small" htmlFor={id}>
                This week
              </label>
              <input
                id={id}
                type="range"
                autoFocus
                min={0}
                max={stops.length - 1}
                step={1}
                value={stopIndex(stops, shown)}
                aria-valuetext={text}
                aria-describedby={row.c.ahead ? `${id}-ahead` : undefined}
                onChange={(event) => {
                  setWeek(stops[Number(event.target.value)]!);
                  setSaid('');
                }}
              />
              <span className="small estval">
                <span className="estcap">{text}</span>
              </span>
            </div>
            {row.c.ahead > 0 && (
              <p id={`${id}-ahead`} className="small quiet">
                {ahead} already on your calendar
              </p>
            )}
          </>
        )}
        <EstimateSlider
          label={row.c.task.remaining_min != null ? 'Time left' : 'Time estimate'}
          value={estimate}
          onChange={(m) => {
            setEstimate(m);
            setSaid('');
          }}
        />
        {!isRepeating(row.c.task) &&
          (day || dayOpen ? (
            <div className="pickwhen">
              <div className="pickwhenhead">
                <span className="small" id={`${id}-day`}>
                  Day
                </span>
                {day && (
                  <Button
                    variant="icon"
                    size="compact"
                    icon="close"
                    label="Clear day"
                    type="button"
                    onClick={() => {
                      setDay('');
                      setDayOpen(false);
                      setRange(null);
                      setCleared('day');
                      edit();
                    }}
                  />
                )}
              </div>
              <WeekCalendar
                days={days}
                today={todayDate}
                value={day}
                labelledBy={`${id}-day`}
                autoFocus={dayOpen && !day}
                onChange={(d) => {
                  setDay(d);
                  setDayOpen(true);
                  edit();
                }}
              />
            </div>
          ) : (
            <Button variant="quiet" size="compact" icon="plus" className="pickadd" type="button" autoFocus={cleared === 'day'} onClick={() => setDayOpen(true)}>
              Add day
            </Button>
          ))}
        {day &&
          (range ? (
            <div className="pickwhen">
              <div className="pickwhenhead">
                <span className="small" id={`${id}-time`}>
                  Time
                </span>
                <Button
                  variant="icon"
                  size="compact"
                  icon="close"
                  label="Clear time"
                  type="button"
                  onClick={() => {
                    setRange(null);
                    setCleared('time');
                    edit();
                  }}
                />
              </div>
              <div className="picktimes" role="group" aria-labelledby={`${id}-time`}>
                <label className="sr" htmlFor={`${id}-from`}>
                  Start time
                </label>
                <input
                  id={`${id}-from`}
                  className="field"
                  type="time"
                  step={900}
                  autoFocus={!range.from && !range.to}
                  value={range.from}
                  onChange={(e) => {
                    setRange({ ...range, from: e.target.value });
                    edit();
                  }}
                />
                <span className="small quiet" aria-hidden="true">
                  to
                </span>
                <label className="sr" htmlFor={`${id}-to`}>
                  End time
                </label>
                <input
                  id={`${id}-to`}
                  className="field"
                  type="time"
                  step={900}
                  value={range.to}
                  onChange={(e) => {
                    setRange({ ...range, to: e.target.value });
                    edit();
                  }}
                />
              </div>
            </div>
          ) : (
            <Button variant="quiet" size="compact" icon="plus" className="pickadd" type="button" autoFocus={cleared === 'time'} onClick={() => setRange({ from: '', to: '' })}>
              Add time
            </Button>
          ))}
        <div className="row timeacts">
          <Button size="compact" type="button" onClick={props.onDone}>
            Mark done
          </Button>
          {row.c.picked && (
            <Button size="compact" type="button" onClick={props.onRemove}>
              Remove from this week
            </Button>
          )}
        </div>
        {/* Where the task is, on the pill line every week choice uses: the week after moves it there at once, and the week
            planned turned off takes it out, as Remove does, each with Undo. */}
        {row.c.picked && <WeekPills className="stacked" names={props.names} value="this" letterKeys onChange={(week) => (week === 'next' ? props.onMove() : props.onRemove())} />}
        {(error || said) && (
          <div className="fielderr" id={`${id}-said`} role="alert">
            {error || said}
          </div>
        )}
        <div className="row">
          {/* Leaving unsaved focuses Save, which then reads why. */}
          <Button ref={saveRef} {...btn} variant="primary" type="button" aria-describedby={error || said ? `${id}-said` : undefined} onClick={save}>
            Save
          </Button>
          <Button {...btn} type="button" onClick={props.onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Popover>
  );
}
