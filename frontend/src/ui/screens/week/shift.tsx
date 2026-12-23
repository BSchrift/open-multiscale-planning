// Shift days: choose the days something has taken, and the plan on them moves to the other days in one go, with what
// doesn't fit and the practice sessions there answered in the same place (core/shiftDays.ts). A panel beside the grid
// on desktop, whose moves Week draws dashed, and a bottom sheet on phone. The days then stay free for the rest of the
// week, each with a Kept free chip that releases it.

import { useEffect, useMemo, useState } from 'react';
import { addDays, formatDate, formatDayLong, formatMinutes, formatTimeOfDay, formatWeekday, localDate, localMinutes, weekStart } from '../../../core/dates';
import type { BlockRow } from '../../../core/queries';
import { shiftPreview } from '../../../core/shiftDays';
import type { ShiftPreview, StuckChoice } from '../../../core/shiftDays';
import type { LocalDate } from '../../../core/types';
import { plural } from '../../../core/words';
import { useLargeText } from '../../app/largeText';
import { useApp, useQuery } from '../../app/store';
import { dayName } from '../../components/blocks/describe';
import { Button } from '../../components/ds/Button';
import { Chip } from '../../components/ds/Controls';
import { Icon } from '../../components/ds/Icon';
import { WeekPills } from '../../components/ds/WeekPills';
import { Sheet } from '../../components/Sheet';
import { TaskName } from '../../components/task/TaskName';
import { loadWeek, weekModel } from './data';
import type { WeekData, WeekModel } from './data';
import { useWeekActions } from './useWeekActions';
import './week.css';

/** The days chosen and what shifting them would do, for Week to draw while the panel is open. */
export interface ShiftShown {
  days: LocalDate[];
  preview: ShiftPreview;
}

const at = (s: { date: LocalDate; start: number }) => `${formatWeekday(s.date)}, ${formatTimeOfDay(s.start)}`;

/** "45m · due Wed", or a date for a due date outside the week. */
function stuckLine(minutes: number, due: LocalDate | null, week: LocalDate): string {
  if (!due) return formatMinutes(minutes);
  return `${formatMinutes(minutes)} · due ${weekStart(due) === week ? formatWeekday(due) : formatDate(due)}`;
}

/** A row's name, by its title: a task's opens the task popup. What follows it is read at its own stop. */
function RowName(props: { block: BlockRow }) {
  const title = props.block.title ?? 'Time block';
  return props.block.task_id ? <TaskName className="rowname" id={props.block.task_id} title={title} label={title} /> : <div>{title}</div>;
}

/** onDone closes it once the shift is saved, when focus goes to the toast's Undo rather than back where it opened. */
export function ShiftDays(props: { data: WeekData; model: WeekModel; onClose(): void; onDone?(): void; onShown?(shown: ShiftShown | null): void }) {
  const { data, model, onClose, onShown } = props;
  const { clock, layout } = useApp();
  const act = useWeekActions();
  const phone = layout === 'phone';
  // At the largest text the days are the strip's seven columns, their words capped, so what a shift would do stays in view.
  const columns = useLargeText() && phone;
  const zone = clock.zone();
  const startOf = (s: { start: string }) => ({ date: localDate(s.start, zone), start: localMinutes(s.start, zone) });
  const week = data.week;
  const today = model.ctx.earliest.date;
  const [days, setDays] = useState<LocalDate[]>([]);
  const [stuck, setStuck] = useState<Record<string, StuckChoice>>({});
  const [keep, setKeep] = useState<string[]>([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const preview = useMemo(() => shiftPreview(days, data.blocks, model.ctx, model.workOfBlock), [days, data.blocks, model]);
  useEffect(() => onShown?.(days.length ? { days, preview } : null), [days, preview, onShown]);
  useEffect(() => () => onShown?.(null), [onShown]);

  const toggle = (date: LocalDate) => setDays((was) => (was.includes(date) ? was.filter((d) => d !== date) : [...was, date].sort()));
  const choiceOf = (id: string): StuckChoice => (id in stuck ? stuck[id]! : 'this');
  const moved = preview.moves.length;
  const skipped = preview.sessions.filter((s) => !keep.includes(s.id));
  // Says what it will do once a day is chosen; until then, what it is.
  const label = !days.length ? 'Shift days' : moved ? `Move ${plural(moved, 'block')}` : `Keep ${plural(days.length, 'day')} free`;
  const minutes = (xs: readonly { from: { start: number; end: number } }[]) => xs.reduce((sum, x) => sum + x.from.end - x.from.start, 0);
  const said = days.length
    ? [plural(moved, 'block') + ' to move', preview.stuck.length ? `${preview.stuck.length} that doesn't fit` : '', skipped.length ? plural(skipped.length, 'practice session') + ' skipped' : '']
        .filter(Boolean)
        .join(', ')
    : '';

  const apply = async () => {
    setSaving(true);
    const done = await act.shiftDays(week, days, preview, { stuck, keep });
    setSaving(false);
    if (done) (props.onDone ?? onClose)();
  };

  const body = (
    <>
      <div className={columns ? 'shiftchips fixedcols' : 'shiftchips'} role="group" aria-label="Days to shift">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => {
          const date = addDays(week, i);
          const isToday = date === today;
          const gone = date < today;
          return (
            <Chip
              key={date}
              pressed={!gone && days.includes(date)}
              aria-disabled={gone || undefined}
              aria-current={isToday ? 'date' : undefined}
              aria-label={`${isToday ? 'Today, ' : ''}${formatDayLong(date)}`}
              onClick={() => !gone && toggle(date)}
            >
              {columns ? (
                <>
                  <span>{formatWeekday(date)[0]}</span>
                  <span className={isToday ? 'todayfig' : undefined}>{Number(date.slice(8))}</span>
                </>
              ) : isToday ? (
                'Today'
              ) : (
                formatWeekday(date)
              )}
            </Chip>
          );
        })}
      </div>
      <p className="sr" aria-live="polite">
        {said}
      </p>
      {preview.stuck.length > 0 && (
        <section className="stack8" aria-label="Doesn't fit">
          <h3>
            Doesn't fit{' '}
            <span className="quiet shiftcount">
              {preview.stuck.length} · {formatMinutes(preview.stuck.reduce((sum, s) => sum + s.minutes, 0))}
            </span>
          </h3>
          <ul className="shiftrows">
            {preview.stuck.map((s) => {
              const choice = choiceOf(s.block.id);
              const title = s.block.title ?? 'Time block';
              return (
                <li key={s.block.id} className="shiftrow stack8">
                  <div>
                    <RowName block={s.block} />
                    <div className="small quiet">{stuckLine(s.minutes, s.due, week)}</div>
                  </div>
                  <div className="shiftstuck">
                    <WeekPills value={choice === 'drop' ? null : choice} onChange={(next) => setStuck((was) => ({ ...was, [s.block.id]: next }))} />
                    <Button
                      variant="link"
                      type="button"
                      aria-pressed={choice === 'drop'}
                      aria-label={`Drop: ${title}`}
                      onClick={() => setStuck((was) => ({ ...was, [s.block.id]: choice === 'drop' ? 'this' : 'drop' }))}
                    >
                      {choice === 'drop' && <Icon name="done" size={16} />}
                      Drop
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {days.length > 0 && (
        <section className="stack8" aria-label="Moves">
          <h3>
            Moves <span className="quiet shiftcount">{moved ? `${moved} · ${formatMinutes(minutes(preview.moves))}` : 0}</span>
          </h3>
          {(moved > 0 || preview.sessions.length > 0) && (
            <ul className="shiftrows">
              {preview.moves.map((m) => (
                <li key={m.block.id} className="shiftrow">
                  <RowName block={m.block} />
                  <div className="small quiet">
                    {at(m.to)}, was {at(m.from)}
                  </div>
                </li>
              ))}
              {preview.sessions.length > 0 && (
                <li className="shiftrow">
                  <button className="shiftopen" type="button" aria-expanded={sessionsOpen} onClick={() => setSessionsOpen((o) => !o)}>
                    <span>
                      <span className="shiftsessions">Skips {plural(skipped.length, 'practice session')}</span>
                      <span className="small quiet">{preview.sessions.map((s) => `${s.title ?? 'Practice'} ${formatWeekday(startOf(s).date)}`).join(', ')}</span>
                    </span>
                    <Icon name={sessionsOpen ? 'chevron-up' : 'chevron-down'} size={16} />
                  </button>
                  {sessionsOpen && (
                    <div className="stack8 shiftticks">
                      {preview.sessions.map((s) => (
                        <label key={s.id} className="row">
                          <input type="checkbox" checked={!keep.includes(s.id)} onChange={() => setKeep((was) => (was.includes(s.id) ? was.filter((x) => x !== s.id) : [...was, s.id]))} />
                          <span>
                            Skip {s.title ?? 'Practice'}, {at(startOf(s))}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </li>
              )}
            </ul>
          )}
        </section>
      )}
    </>
  );
  const go = (
    <Button variant="primary" type="button" disabled={!days.length} pending={saving} onClick={() => void apply()}>
      {label}
    </Button>
  );
  return phone ? (
    <Sheet title="Shift days" onClose={onClose} className="shiftdays" footer={go}>
      {body}
    </Sheet>
  ) : (
    <section className="panel stack shiftdays" role="region" aria-label="Shift days">
      <div className="between">
        <h2>Shift days</h2>
        <Button variant="icon" icon="close" label="Close" type="button" onClick={onClose} />
      </div>
      {body}
      <div className="shiftfoot row">{go}</div>
    </section>
  );
}

/** Shift days opened away from Week, as from Today's strip on phone: it reads the week itself. */
export function ShiftDaysSheet(props: { week: LocalDate; onClose(): void }) {
  const { clock } = useApp();
  const data = useQuery((sql, c) => loadWeek(sql, c, props.week), [props.week]).data;
  const model = useMemo(() => data && weekModel(data, clock), [data, clock]);
  if (!data || !model) return null;
  return <ShiftDays data={data} model={model} onClose={props.onClose} />;
}

/** The chip on a day kept free, whose × releases it, with Undo. */
export function KeptFree(props: { date: LocalDate; week: LocalDate; release?: boolean }) {
  const act = useWeekActions();
  return (
    <span className="keptfree">
      <span>Kept free</span>
      {props.release !== false && (
        <button type="button" className="keptx" aria-label={`Stop keeping ${dayName(props.date)} free`} onClick={() => void act.stopKeepingFree(props.week, props.date)}>
          <Icon name="close" size={16} />
        </button>
      )}
    </span>
  );
}
