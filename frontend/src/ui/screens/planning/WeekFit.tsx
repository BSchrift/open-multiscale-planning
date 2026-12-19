// Does it fit: the week's time against its open time, one line under the steps on every step (FitLine), leading with
// how it stands in the words every screen uses (core/weekNumbers.ts), with Nearly full here only. A tap opens the
// figures it's worked out from. Each change shows beside it for a few seconds, "+1h" or "2h freed", which screen
// readers skip: the step that made the change says it. A step can preview a change before it's made, such as what a
// selection would add.

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { formatMinutes } from '../../../core/dates';
import type { LocalDate, Minutes } from '../../../core/types';
import { fitLine, fitState, numbersWords } from '../../../core/weekNumbers';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { useApp, useQuery } from '../../app/store';
import type { AddItem } from '../../components/AddMenu';
import { weekSegments } from '../../components/week/TimeUse';
import { FitLine } from '../../components/planning/FitLine';
import { loadFit, weekFit } from './model';

const DELTA_MS = 3000;

/** A change a step is about to make: its minutes show as a pale part of the bar, and its words beside it. */
export interface FitPreview {
  minutes: Minutes;
  text: string;
}

interface FitHooks {
  preview(p: FitPreview | null): void;
  /** What Add offers on this step, if anything; without it Add captures to the Inbox. */
  add(items: readonly AddItem[] | null): void;
  /** What Add does on a step that makes a new task at a time, rather than capturing to the Inbox. */
  newTask(open: (() => void) | null): void;
  /** Continue's full name on this step and what describes it, or the step's own primary, if the step has one. */
  next(name: NextName | null): void;
}

export interface NextName {
  /** Continue's name in full, when the step has more to say. */
  label?: string;
  describedBy?: string;
  /** A primary of the step's own, such as Process 2 items, with Continue beside it as secondary. */
  own?: { text: string; label?: string; run(): void };
  /** Continue steps down to secondary while the step's own control takes the fill, as Place here does on Schedule. */
  secondary?: boolean;
}

export const FitContext = createContext<FitHooks>({ preview: () => {}, add: () => {}, newTask: () => {}, next: () => {} });

/** For a step: names Continue in full while it's showing, such as with what still needs you, or gives its own primary. */
export function useNextName(name: NextName) {
  const hooks = useContext(FitContext);
  const latest = useRef(name);
  latest.current = name;
  useEffect(() => {
    const { own } = latest.current;
    hooks.next({ ...latest.current, ...(own ? { own: { ...own, run: () => latest.current.own?.run() } } : {}) });
    return () => hooks.next(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name.label, name.describedBy, name.own?.text, name.own?.label, name.secondary]);
}

/** For a step: Continue steps down to secondary while `on`, as the step's own control takes the fill. */
export function ContinueSecondary(props: { on: boolean }) {
  useNextName(props.on ? { secondary: true } : {});
  return null;
}

/** For a step: what + Add offers while it's showing. Each item's action is read when it's picked. */
export function useAddItems(items: readonly AddItem[]) {
  const hooks = useContext(FitContext);
  const latest = useRef(items);
  latest.current = items;
  const labels = items.map((i) => i.label).join('|');
  useEffect(() => {
    hooks.add(latest.current.map((item, i) => ({ label: item.label, onPick: () => latest.current[i]?.onPick() })));
    return () => hooks.add(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labels]);
}

/** For a step: what the phone's + does while it's showing, New task, given an action; without one, + captures. */
export function useNewTask(open?: () => void) {
  const hooks = useContext(FitContext);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!latest.current) return;
    hooks.newTask(() => latest.current?.());
    return () => hooks.newTask(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!open]);
}

/** For a step: shows its preview while it has one. */
export function useFit(preview: FitPreview | null) {
  const hooks = useContext(FitContext);
  const text = preview ? `${preview.minutes}:${preview.text}` : '';
  useEffect(() => {
    hooks.preview(preview);
    return () => hooks.preview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
}

export function WeekFit(props: { week: LocalDate; preview: FitPreview | null }) {
  const { clock } = useApp();
  const data = useQuery((sql) => loadFit(sql, clock, props.week), [props.week]).data;
  const fit = useMemo(() => data && weekFit(data, clock), [data, clock]);
  const used = fit?.use.used;
  // The last change, until it's had its few seconds.
  const [delta, setDelta] = useState<Minutes | null>(null);
  const before = useRef<Minutes | undefined>(undefined);
  useEffect(() => {
    if (used === undefined) return;
    if (before.current !== undefined && used !== before.current) setDelta(used - before.current);
    before.current = used;
  }, [used]);
  useEffect(() => {
    if (delta === null) return;
    const timer = setTimeout(() => setDelta(null), DELTA_MS);
    return () => clearTimeout(timer);
  }, [delta]);
  if (!fit || used === undefined) return null;

  const { open, numbers } = fit;
  const { preview } = props;
  // Nothing to fit yet: no line, until something is planned or a step previews a change.
  if (numbers.planned.total === 0 && !preview) return null;
  const note = preview?.text ?? (delta ? (delta > 0 ? `+${formatMinutes(delta)}` : `${formatMinutes(-delta)} freed`) : null);
  const line = fitLine(numbers);
  const words = numbersWords(numbers);
  return (
    <FitLine
      text={line.text}
      said={line.said}
      over={fitState(numbers, true) === 'over'}
      now={numbers.planned.total + (preview?.minutes ?? 0)}
      max={open}
      meterSaid={`${words.planned}, ${words.rest}`}
      note={note}
    >
      <FitRows numbers={numbers} />
    </FitLine>
  );
}

/** What Does it fit is worked out from: the hours available, the events, what's free and each kind. */
function FitRows(props: { numbers: WeekNumbers }) {
  const n = props.numbers;
  const kinds = weekSegments(n).filter((g) => g.cls !== 'seg-events');
  return (
      <dl className="fitrows">
        <div>
          <dt>Available</dt>
          <dd>{formatMinutes(n.available)}</dd>
        </div>
        <div>
          <dt>
            <i className="seg-events" />
            Events
          </dt>
          <dd>{formatMinutes(n.events)}</dd>
        </div>
        <div className="strong">
          <dt>{n.free < 0 ? 'Over' : 'Free'}</dt>
          <dd className={n.free < 0 ? 'weekover' : undefined}>{formatMinutes(Math.abs(n.free))}</dd>
        </div>
        {kinds.map((g) => (
          <div key={g.cls}>
            <dt>
              <i className={g.cls} />
              {g.label}
            </dt>
            <dd>{formatMinutes(g.min)}</dd>
          </div>
        ))}
      </dl>
  );
}
