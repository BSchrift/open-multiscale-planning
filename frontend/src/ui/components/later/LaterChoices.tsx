// Later, from a task's popup or a row's right-click: the choices of when it comes back (core/later.ts laterChoices,
// then Until a day…) as a menu on desktop or a sheet of rows on phone, the date Until a day… asks for in place, and
// the writes, each with its toast and Undo.

import { useState } from 'react';
import { addDays, formatDate, today } from '../../../core/dates';
import { bringBack, laterChoices, setLater } from '../../../core/later';
import { getSettings } from '../../../core/records';
import type { LocalDate, Task } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { ActionBar } from '../ds/Bars';
import { Button } from '../ds/Button';
import { useFieldError } from '../ds/Controls';
import type { MenuEntry } from '../Menu';
import { Sheet } from '../Sheet';
import { useToast } from '../Toast';
import '../oneoff/oneoff.css';
import './later.css';

/** Until a day…'s id among the choices; the others are later:0 and on, in laterChoices' order. */
export const UNTIL_A_DATE = 'later:date';

export interface LaterChoice {
  id: string;
  label: string;
  until: LocalDate | null;
}

/** Later's choices today, without Until a day…. */
export function useLaterChoices(): LaterChoice[] {
  const day = useToday();
  const settings = useQuery((sql) => getSettings(sql), []).data;
  if (!settings) return [];
  return laterChoices(settings, day).map((c, i) => ({ id: `later:${i}`, ...c }));
}

/** The choices as menu items, Until a day… last. */
export const laterEntries = (choices: readonly LaterChoice[]): MenuEntry[] => [...choices.map(({ id, label }) => ({ id, label })), { id: UNTIL_A_DATE, label: 'Until a day…' }];

/**
 * The phone's sheet of choices, each a full-width row: next week's and the next stretch's say which they are, quietly,
 * after the day, since the menu's longer labels don't fit beside it at the largest text.
 */
export function LaterSheet(props: { choices: readonly LaterChoice[]; onChoose(id: string): void; onClose(): void }) {
  const [none, week, stretch] = props.choices;
  const row = (id: string, label: string, hint?: string) => (
    <button key={id} className="laterrow" type="button" aria-label={hint ? `${label}, ${hint.toLowerCase()}` : undefined} onClick={() => props.onChoose(id)}>
      {label}
      {hint && <span className="quiet">{hint}</span>}
    </button>
  );
  return (
    <Sheet label="Later" onClose={props.onClose}>
      <div className="between">
        <h2>Later</h2>
        <Button type="button" onClick={props.onClose}>
          Close
        </Button>
      </div>
      <div className="laterrows">
        {none && row(none.id, none.label)}
        {week && row(week.id, week.label, 'Next week')}
        {stretch?.until && row(stretch.id, `Until ${formatDate(stretch.until)}`, 'Next stretch')}
        {row(UNTIL_A_DATE, 'Until a day…')}
      </div>
    </Sheet>
  );
}

/** Until a day…'s field, in place of what opened it, as a one off's Add date opens: a day after today. */
export function LaterDateForm(props: { title: string; onSave(until: LocalDate): Promise<boolean>; onClose(): void }) {
  const { clock, layout } = useApp();
  const phone = layout === 'phone';
  const first = addDays(today(clock), 1);
  const [until, setUntil] = useState('');
  const [error, setError] = useState<string | null>(null);
  const tie = useFieldError(error);
  const submit = async () => {
    if (!until || until < first) return setError('Pick a day after today.');
    if (await props.onSave(until)) props.onClose();
  };
  return (
    // Not a form of its own, which can't sit inside a task popup's: Enter sets Later rather than saving the task.
    <div
      className="stack8 oodate"
      role="group"
      aria-label={`Later until a day, ${props.title}`}
      onKeyDown={(event) => {
        // In the field only: on a button, Enter is that button's.
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          event.stopPropagation();
          void submit();
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          props.onClose();
        }
      }}
    >
      <label className={phone ? 'stack8 small quiet' : 'popfield'}>
        Until
        <input
          className="field oodatefield"
          {...tie.field()}
          type="date"
          min={first}
          autoFocus
          value={until}
          onChange={(e) => {
            setUntil(e.target.value);
            setError(null);
          }}
        />
      </label>
      {error && (
        <div className="fielderr" {...tie.message} role="alert">
          {error}
        </div>
      )}
      <ActionBar
        primary={
          <Button variant="primary" size="compact" type="button" onClick={() => void submit()}>
            Later
          </Button>
        }
        secondary={
          <Button size="compact" type="button" onClick={props.onClose}>
            Cancel
          </Button>
        }
      />
    </div>
  );
}

/** Later and Bring back, each saving at once with a toast and Undo. Each resolves to whether it saved. */
export function useLaterActions() {
  const { clock } = useApp();
  const toast = useToast();
  const mark = useMutation(async (w, task: Task, until: LocalDate | null) => recorded(w.sql, await setLater(w, [task.id], until, clock)));
  const unmark = useMutation(async (w, task: Task) => recorded(w.sql, await bringBack(w, [task.id])));
  return {
    async later(task: Task, until: LocalDate | null): Promise<boolean> {
      const rec = await mark.run(task, until);
      if (!rec) return false;
      const words = `Moved ${task.title} to Later.`;
      toast.show(words, { step: { name: 'Later', words, subject: { type: 'task', id: task.id }, ...rec } });
      return true;
    },
    async bringBack(task: Task): Promise<boolean> {
      const rec = await unmark.run(task);
      if (!rec) return false;
      const words = `Brought back ${task.title}.`;
      toast.show(words, { step: { name: 'Bring back', words, subject: { type: 'task', id: task.id }, ...rec } });
      return true;
    },
  };
}
