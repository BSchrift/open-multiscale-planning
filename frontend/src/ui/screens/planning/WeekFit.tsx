// Does it fit: the week's time against its open time, pinned under the steps on desktop and in the top bar on phone,
// on every step: the week-fit ring and the words every screen uses (core/weekNumbers.ts), with Nearly full here only.
// On phone a tap opens the figures it's worked out from. Each change shows beside it for a few seconds, "+1h" or "2h freed", which screen readers skip: the step that
// made the change says it. A step can preview a change before it's made, such as what a selection would add.

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { formatMinutes } from '../../../core/dates';
import type { LocalDate, Minutes } from '../../../core/types';
import { fitState, numbersWords } from '../../../core/weekNumbers';
import type { WeekNumbers } from '../../../core/weekNumbers';
import { still } from '../../app/motion';
import { useApp, useQuery } from '../../app/store';
import type { AddItem } from '../../components/AddMenu';
import { Sheet } from '../../components/Sheet';
import { Icon } from '../../components/ds/Icon';
import { FitPop } from '../../components/week/FitPop';
import type { FitAdd } from '../../components/week/FitPop';
import { FitRing } from '../../components/week/FitRing';
import { onAddedToWeek } from '../../components/week/ownAdd';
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

export function WeekFit(props: { week: LocalDate; phone: boolean; preview: FitPreview | null }) {
  const { clock } = useApp();
  const [sheet, setSheet] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const data = useQuery((sql) => loadFit(sql, clock, props.week), [props.week]).data;
  const fit = useMemo(() => data && weekFit(data, clock), [data, clock]);
  const used = fit?.use.used;
  // The last change, until it's had its few seconds.
  const [delta, setDelta] = useState<Minutes | null>(null);
  const before = useRef<WeekNumbers | undefined>(undefined);
  // What someone just added here, on the larger ring until it has gone. An add is said once it's saved, before the read
  // it starts has come, so the next figures are that add's.
  const [pop, setPop] = useState<FitAdd | null>(null);
  const mine = useRef(false);
  const bar = useRef<HTMLElement>(null);
  // What was last pressed, whose row is the one an add in a list added.
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    const press = (event: MouseEvent) => void (pressed.current = event.target as Element);
    document.addEventListener('click', press, true);
    return () => document.removeEventListener('click', press, true);
  }, []);
  useEffect(() => onAddedToWeek((week) => void (mine.current ||= week === props.week)), [props.week]);
  useEffect(() => {
    if (!fit) return;
    const [was, now] = [before.current, fit.numbers];
    const change = was ? now.planned.total - was.planned.total : 0;
    if (was && change) {
      setDelta(change);
      const own = mine.current && change > 0 && !still();
      const as = (n: WeekNumbers) => ({ share: n.share, state: fitState(n, true) });
      // Any other change puts the larger ring away, so the two never disagree.
      setPop((p) => (own ? { n: (p?.n ?? 0) + 1, minutes: change, from: as(was), to: as(now) } : null));
    }
    mine.current = false;
    before.current = now;
  }, [fit]);
  useEffect(() => {
    if (delta === null) return;
    const timer = setTimeout(() => setDelta(null), DELTA_MS);
    return () => clearTimeout(timer);
  }, [delta]);
  if (!fit || used === undefined) return null;

  const { open, numbers } = fit;
  const state = fitState(numbers, true);
  const { preview } = props;
  // The ring sweeps to each change; a preview shows pale after the fill until it's made.
  const change = !preview && delta ? (delta > 0 ? `+${formatMinutes(delta)}` : `${formatMinutes(-delta)} freed`) : null;
  const words = numbersWords(numbers);
  const said = [state === 'nearly' ? 'Nearly full' : '', words.planned, words.rest].filter(Boolean).join(', ');
  const body = (
    <>
      <span className="fitslot">
        <span className="strong fitname">Does it fit?</span>
        {change && (
          <span key={change} className="fdelta" aria-hidden="true">
            {change}
          </span>
        )}
      </span>
      <FitRing share={numbers.share} state={state} extra={preview ? preview.minutes / (open || 1) : 0} />
      <span>
        {state === 'nearly' && <span className="weeknearly">Nearly full · </span>}
        {`${words.planned} · `}
        <span className={state === 'over' ? 'over' : undefined}>
          {state === 'over' && <Icon name="warning" size={16} className="fwarn" />}
          {words.rest}
        </span>
      </span>
      {preview && (
        <span key={preview.text} className="fdelta" aria-hidden="true">
          {preview.text}
        </span>
      )}
    </>
  );

  // The larger ring keeps off the row just added, and on phone, off Process's next card.
  const off = () => pressed.current?.closest('li') ?? (props.phone ? document.querySelector('.pxitem') : null);
  // The tutorial has something to say of it once there's something in the week, and after the larger ring has played.
  const tour = pop ? undefined : state === 'over' ? 'week-fit' : numbers.planned.total > 0 ? 'week-room' : undefined;
  const larger = pop && <FitPop add={pop} ring={() => (opener.current ?? bar.current)!.querySelector('.fitring')} off={off} onGone={() => setPop(null)} />;

  if (props.phone) {
    const close = () => {
      setSheet(false);
      opener.current?.focus();
    };
    return (
      <>
        <button ref={opener} className="fitline" type="button" data-tour={tour} aria-haspopup="dialog" aria-label={`Does it fit? ${said}`} onClick={() => setSheet(true)}>
          {body}
          <Icon name="chevron-right" size={16} className="fend" />
        </button>
        {sheet && <FitSheet numbers={numbers} onClose={close} />}
        {larger}
      </>
    );
  }
  return (
    <section ref={bar} className="fitbar" data-tour={tour} aria-label="Does it fit?">
      {body}
      {larger}
    </section>
  );
}

/** What Does it fit is worked out from: what's planned, the hours available, the events, what's free and each kind. */
function FitSheet(props: { numbers: WeekNumbers; onClose(): void }) {
  const n = props.numbers;
  const kinds = weekSegments(n).filter((g) => g.cls !== 'seg-events');
  return (
    <Sheet label="Does it fit?" onClose={props.onClose}>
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
