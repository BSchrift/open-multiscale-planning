// Later from Process (core/later.ts): the item goes to One offs set to Later, back on the day chosen or with no date. On
// desktop, L or Later swaps the picker for the choices, numbered for their keys, as B does for a goal's backlog; the
// first, No date, has focus, so Enter takes it, and Back or Esc puts the picker back. On phone they're a sheet whose rows
// each add the item. Until a date asks for the day it comes back.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { addDays, formatDate } from '../../../core/dates';
import { laterChoices } from '../../../core/later';
import type { CadenceSettings } from '../../../core/plan';
import type { LocalDate } from '../../../core/types';
import { Sheet } from '../../components/Sheet';
import { Button } from '../../components/ds/Button';
import { DateOff } from './BacklogChooser';

/** A choice as Process shows it: its day, and what that is under it. 'date' asks for one. */
interface Choice {
  until: LocalDate | null | 'date';
  title: string;
  sub?: string;
}

function choicesOf(settings: CadenceSettings, today: LocalDate): Choice[] {
  const [none, week, stretch] = laterChoices(settings, today);
  return [
    { until: null, title: none!.label },
    { until: week!.until, title: week!.label, sub: 'Next week' },
    ...(stretch?.until
      ? [
          {
            until: stretch.until,
            title: `Until ${formatDate(stretch.until)}`,
            sub: 'Next stretch',
          },
        ]
      : []),
    { until: 'date', title: 'Until a date…' },
  ];
}

/** Each choice is named by the words it shows. */
const nameOf = (c: Choice) => (c.sub ? `${c.title}, ${c.sub}` : c.title);

interface Props {
  settings: CadenceSettings;
  today: LocalDate;
  /** The item's date, which Later takes off, or null. */
  dateOff: string | null;
  onLater(until: LocalDate | null): void;
}

/** Until a date: the day it comes back, from tomorrow on, then Add to Later. */
function UntilDate(props: { today: LocalDate; onLater(until: LocalDate): void }) {
  const id = useId();
  const [day, setDay] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const first = addDays(props.today, 1);
  const ok = day >= first;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ok) props.onLater(day);
  };
  return (
    <form className="pxlaterdate" onSubmit={submit}>
      <label className="small" htmlFor={id}>
        Until
      </label>
      <input ref={ref} id={id} className="field" type="date" min={first} value={day} onChange={(event) => setDay(event.target.value)} />
      <Button variant="primary" size="compact" type="submit" disabled={!ok}>
        Add to Later
      </Button>
    </form>
  );
}

/** Desktop: the choices in place of the picker, numbered for their keys. */
export function LaterChooser(props: Props & { keysOn: boolean; cap(k: string): ReactNode; onBack(): void }) {
  const { keysOn, cap } = props;
  const choices = choicesOf(props.settings, props.today);
  const head = useId();
  // Said with each choice, since focus goes straight to the first.
  const off = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [dating, setDating] = useState(false);
  const choose = (c: Choice) => (c.until === 'date' ? setDating(true) : props.onLater(c.until));
  const latest = useRef({
    choices,
    keysOn,
    choose,
    onBack: props.onBack,
    dating,
  });
  latest.current = { choices, keysOn, choose, onBack: props.onBack, dating };

  useEffect(() => ref.current?.querySelector<HTMLButtonElement>('button[data-later]')?.focus(), []);
  // Its own listener, as the backlog chooser has, since the card catches Esc before React would. Esc from the day goes
  // back to the choices; a number typed into the day is the day's.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onKey = (event: KeyboardEvent) => {
      const now = latest.current;
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        if (now.dating) {
          setDating(false);
          requestAnimationFrame(() => el.querySelector<HTMLButtonElement>('button[data-later="date"]')?.focus());
        } else now.onBack();
        return;
      }
      if (event.target instanceof HTMLInputElement) return;
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      if (!digit || event.metaKey || event.ctrlKey || !(now.keysOn || event.altKey)) return;
      const choice = now.choices[Number(digit) - 1];
      if (!choice) return;
      event.stopPropagation();
      event.preventDefault();
      now.choose(choice);
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div ref={ref} className="pxbacklogs" role="group" aria-labelledby={head}>
      <div className="between">
        <span id={head} className="strong">
          Later, in One offs
        </span>
        <Button size="compact" type="button" onClick={props.onBack}>
          Back
          {/* Esc needs nothing held. */}
          <kbd className="keycap" aria-hidden="true">
            Esc
          </kbd>
        </Button>
      </div>
      <DateOff id={off} when={props.dateOff} />
      <div className="pxbacklogrows">
        {choices.map((c, i) => (
          <Button
            key={c.title}
            className="pxbacklogrow"
            type="button"
            data-later={c.until === 'date' ? 'date' : String(i)}
            aria-label={nameOf(c)}
            aria-describedby={props.dateOff ? off : undefined}
            aria-keyshortcuts={`${i + 1} Alt+${i + 1}`}
            onClick={() => choose(c)}
          >
            {cap(String(i + 1))}
            <span className="grow">
              <span className="strong lineblock">{c.title}</span>
              {c.sub && <span className="small quiet lineblock">{c.sub}</span>}
            </span>
          </Button>
        ))}
      </div>
      {dating && <UntilDate today={props.today} onLater={props.onLater} />}
    </div>
  );
}

/** Phone: a sheet of the choices, each row adding the item. */
export function LaterSheet(props: Props & { onClose(): void }) {
  const choices = choicesOf(props.settings, props.today);
  const off = useId();
  const [dating, setDating] = useState(false);
  return (
    <Sheet label="Later" describedBy={props.dateOff ? off : undefined} onClose={props.onClose}>
      <div className="between">
        <h2>Later</h2>
        <Button type="button" onClick={props.onClose}>
          Close
        </Button>
      </div>
      <DateOff id={off} when={props.dateOff} />
      <div className="pxlaterrows">
        {choices.map((c) => (
          <button
            key={c.title}
            className="pxlaterrow"
            type="button"
            aria-label={nameOf(c)}
            onClick={() => (c.until === 'date' ? setDating(true) : props.onLater(c.until))}
          >
            <span className="grow">{c.title}</span>
            {c.sub && <span className="small quiet">{c.sub}</span>}
          </button>
        ))}
      </div>
      {dating && <UntilDate today={props.today} onLater={props.onLater} />}
    </Sheet>
  );
}
