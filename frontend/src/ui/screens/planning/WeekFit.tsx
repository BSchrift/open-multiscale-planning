// Does it fit: the week's time against its open time, pinned under the steps on desktop and in the top bar on phone,
// on every step, in the words every screen uses (core/weekNumbers.ts). On phone a tap opens the figures it's worked out
// from. Each change shows beside it for a few seconds, "+1h" or "2h freed", which screen readers skip: the step that
// made the change says it. A step can preview a change before it's made, such as what a selection would add.

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { formatMinutes } from '../../../core/dates';
import type { LocalDate, Minutes } from '../../../core/types';
import { numbersWords } from '../../../core/weekNumbers';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { useApp, useQuery } from '../../app/store';
import type { AddItem } from '../../components/AddMenu';
import { Sheet } from '../../components/Sheet';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { WeekBar, weekSegments } from '../../components/week/TimeUse';
import { loadFit, weekFit } from './model';

const DELTA_MS = 3000;

/** A change a step is about to make: its minutes show as a pale part of the bar, and its words beside it. */
export interface FitPreview {
  minutes: Minutes;
  text: string;
}

interface FitHooks {
  preview(p: FitPreview | null): void;
  /** What + Add offers on this step, if anything; without it the phone's + captures to the Inbox. */
  add(items: readonly AddItem[] | null): void;
  /** What the phone's + does on a step that makes a new task at a time, rather than capturing to the Inbox. */
  newTask(open: (() => void) | null): void;
  /** The phone's Continue button's full name on this step, and the element that describes it, if the step has one. */
  next(name: NextName | null): void;
}

export interface NextName {
  label: string;
  describedBy?: string;
}

export const FitContext = createContext<FitHooks>({ preview: () => {}, add: () => {}, newTask: () => {}, next: () => {} });

/** For a step: names the phone's Continue in full while it's showing, such as with what still needs you. */
export function useNextName(name: NextName) {
  const hooks = useContext(FitContext);
  useEffect(() => {
    hooks.next(name);
    return () => hooks.next(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name.label, name.describedBy]);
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

const pct = (share: number) => `${(share * 100).toFixed(1)}%`;

export function WeekFit(props: { week: LocalDate; phone: boolean; preview: FitPreview | null }) {
  const { clock } = useApp();
  const [sheet, setSheet] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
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
  const over = numbers.free < 0;
  const { preview } = props;
  // Just added shows pale at the end of the bar, just freed as an outline after it, and a preview pale after it.
  const added = preview ? 0 : Math.max(0, delta ?? 0);
  const freed = preview ? 0 : Math.max(0, -(delta ?? 0));
  const extra = preview?.minutes ?? added;
  const fill = used - added;
  const scale = Math.max(fill + extra + freed, open, 1);
  const note = preview?.text ?? (delta ? (delta > 0 ? `+${formatMinutes(delta)}` : `${formatMinutes(-delta)} freed`) : null);
  const words = numbersWords(numbers);
  const body = (
    <>
      <span className="strong fitname">Does it fit?</span>
      <span className="mmeter" aria-hidden="true">
        <span className={`mfill${over ? '' : ' calm'}`} style={{ width: pct(fill / scale) }} />
        {extra > 0 && <span className="mnew" style={{ left: pct(fill / scale), width: pct(extra / scale) }} />}
        {freed > 0 && <span className="mgone" style={{ left: pct(fill / scale), width: pct(freed / scale) }} />}
        <span className="mtick" style={{ left: pct(open / scale) }} />
      </span>
      <span>
        {words.planned} · <span className={over ? 'over' : undefined}>{words.rest}</span>
      </span>
      {note && (
        <span key={note} className="fdelta" aria-hidden="true">
          {note}
        </span>
      )}
    </>
  );

  if (props.phone) {
    const close = () => {
      setSheet(false);
      opener.current?.focus();
    };
    return (
      <>
        <button ref={opener} className="fitline" type="button" aria-haspopup="dialog" aria-label={`Does it fit? ${words.planned}, ${words.rest}`} onClick={() => setSheet(true)}>
          {body}
          <Icon name="chevron-right" size={16} className="fend" />
        </button>
        {sheet && <FitSheet numbers={numbers} onClose={close} />}
      </>
    );
  }
  return (
    <section className="fitbar" aria-label="Does it fit?">
      {body}
    </section>
  );
}

/** What Does it fit is worked out from: what's planned, the hours available, the events, what's free and each kind. */
function FitSheet(props: { numbers: WeekNumbers; onClose(): void }) {
  const n = props.numbers;
  const kinds = weekSegments(n).filter((g) => g.cls !== 'seg-events');
  return (
    <Sheet label="Does it fit?" onClose={props.onClose}>
      <div className="between">
        <h2>Does it fit?</h2>
        <Button variant="icon" icon="close" label="Close" type="button" onClick={props.onClose} />
      </div>
      <div>
        <span className="fitbig">{formatMinutes(n.planned.total)}</span> planned
      </div>
      <WeekBar numbers={n} />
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
    </Sheet>
  );
}
