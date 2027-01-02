// How practices went, where the next plan is made: Look back, the first step of planning a week, and the Practices step of
// planning a stretch. Each practice to look at is a row that opens on what to do about it and its last four weeks by day.
// One is open at a time, the first to begin with. A row dealt with stays, saying what became of it, with Undo, and the next
// one opens. The popup a button opens is drawn here, so what it saves is said on the row too.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate, formatMinutes, formatWeekday, localDate, nowInstant } from '../../../core/dates';
import { KEPT, keptSummary } from '../../../core/kept';
import type { KeptList, KeptPractice } from '../../../core/kept';
import { asksFor, canLookBack, LOOK, lookAsks, nextSession, practiceHours, rests, sinceChange, spared } from '../../../core/lookBack';
import type { PlanChange } from '../../../core/plan';
import { usualTime } from '../../../core/slots';
import type { LocalDate, Practice, WeekPlan } from '../../../core/types';
import { sameData, useApp, useQuery } from '../../app/store';
import { useDrawn } from '../../app/drawn';
import { useLargeText } from '../../app/largeText';
import { useOverlay } from '../../app/nav';
import { undoMessage, useUndoHistory } from '../../app/undoHistory';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { Icon } from '../../components/ds/Icon';
import { practiceRule } from '../../components/editors/PracticeSchedule';
import { Pill } from '../../components/Pill';
import { ToastHere, useToast } from '../../components/Toast';
import type { ToastStep } from '../../components/Toast';
import { useFocusLanding } from '../../components/useFocusLanding';
import { PracticePopupFor } from '../practice';
import { AnswerThem, KeptWeeks, PracticeMark, Suggested, useKept, useKeptRead, useOpenKept } from './Kept';
import { half, inOrder, notes, rowName, sum, VERDICT } from './words';
import './look.css';

/** What a practice was changed to here, by what takes it back. */
export interface Became {
  reverse: PlanChange;
  undo(): void;
}

/** Whether a change is to when a practice is, or whether it goes on, rather than to its name or its goal alone. */
export const changesPlan = (reverse: PlanChange) => reverse.writes.some((w) => w.type === 'practice' && Object.keys(w.fields).some((f) => f !== 'title' && f !== 'objective_id'));

/** What became of a practice, as it is now: its new schedule and the day it's on the calendar from, or how it was left. */
function Outcome({ id, was, reverse }: { id: string; was: Practice; reverse: PlanChange }) {
  const { clock } = useApp();
  const list = useKept();
  const now = list?.practices.find((k) => k.practice.id === id);
  const next = useQuery((sql) => nextSession(sql, { id, now: nowInstant(clock) }), [id]).data;
  const p = now?.practice ?? was;
  const day = next && usualTime(p) !== null ? localDate(next.start, next.tz ?? clock.zone()) : null;
  const from = day ? `, from ${formatWeekday(day)} ${formatDate(day)}` : '';
  const [shown, said] =
    list && !now
      ? ['Dropped']
      : now?.verdict === 'paused'
        ? ['Paused']
        : reverse.writes.some((w) => w.id === id && 'kept_as_is_at' in w.fields)
          ? ['Keeping it as it is']
          : [`${practiceRule(p)}${from}`, `${practiceRule(p, true)}${from}`];
  return (
    <>
      <span aria-hidden={!!said || undefined}>{shown}</span>
      {said && <span className="sr">{said}</span>}
    </>
  );
}

/** A practice changed here: what became of it, with Undo. */
export function LookDone({ kept, became, tour }: { kept: KeptPractice; became: Became; tour?: string | undefined }) {
  const id = useId();
  const { title } = kept.practice;
  return (
    <li className="lkrow lkhead lkdone" data-look={kept.practice.id} data-tour={tour}>
      <span className="prmark" aria-hidden="true">
        <Icon name="done" size={16} />
      </span>
      <div className="lkname">
        <h3>{title}</h3>
        <span className="small" id={id}>
          <Outcome id={kept.practice.id} was={kept.practice} reverse={became.reverse} />
        </span>
      </div>
      <Button size="compact" type="button" data-undo aria-label={`Undo, ${title}`} aria-describedby={id} onClick={became.undo}>
        Undo
      </Button>
    </li>
  );
}

/**
 * What a row draws of a practice: its name, then lines under it, and what's at its end, its verdict and its count unless it
 * says more. A row that opens gives the name as its button (.kopen), which lies over all of the row, and whose own name
 * says the rest, so the rest is hidden from a screen reader.
 */
export function LookHead(props: {
  kept: KeptPractice;
  name?: ReactNode;
  lines?: (string | undefined)[];
  end?: ReactNode;
  icon?: 'chevron-up' | 'chevron-down' | 'chevron-right';
  /** What the tour calls it. */
  tour?: string | undefined;
}) {
  const { kept, name } = props;
  const said = name ? true : undefined;
  return (
    <div className={`lkhead${name ? ' lkpress' : ''}`} data-tour={props.tour}>
      <PracticeMark />
      <div className="lkname">
        {name ?? <span className="strong">{kept.practice.title}</span>}
        {[practiceRule(kept.practice), ...(props.lines ?? [])].map(
          (line) =>
            line && (
              <span key={line} className="small quiet" aria-hidden={said}>
                {line}
              </span>
            ),
        )}
      </div>
      <span className="lksum" aria-hidden={said}>
        {props.end ?? (
          <>
            <Pill tone={VERDICT[kept.verdict].tone}>{VERDICT[kept.verdict].word}</Pill>
            <span className="small">{sum(kept)}</span>
          </>
        )}
      </span>
      {props.icon && <Icon name={props.icon} size={16} />}
    </div>
  );
}

/** Its last weeks by day. At the accessibility text sizes they're a list longer than the screen, so there it opens when asked. */
function Weeks({ kept }: { kept: KeptPractice }) {
  const large = useLargeText();
  const id = useId();
  const [open, setOpen] = useState(false);
  const label = `Last four weeks, ${kept.practice.title}`;
  if (!large)
    return (
      <div className="lkweeks">
        <KeptWeeks kept={kept} label={label} />
      </div>
    );
  return (
    <div className="lkweeks">
      <Button size="compact" variant="quiet" type="button" aria-expanded={open} aria-controls={id} aria-label={label} iconEnd={open ? 'chevron-up' : 'chevron-down'} onClick={() => setOpen(!open)}>
        Last four weeks
      </Button>
      <Fold open={open} id={id}>
        <KeptWeeks kept={kept} />
      </Fold>
    </div>
  );
}

interface RowProps {
  kept: KeptPractice;
  open: boolean;
  onToggle(): void;
  /** Opens its popup, filled in as its suggestion's button in that place does. */
  onOpen(button?: number): void;
  onAnswer(): void;
  /** In planning a stretch, where it can be paused or dropped too, and says its goal. */
  stretch: boolean;
  goal: string | undefined;
  tour: string | undefined;
}

function LookRow({ kept, open, onToggle, onOpen, onAnswer, stretch, goal, tour }: RowProps) {
  const id = useId();
  const p = kept.practice;
  // Dealt with elsewhere, as on another device or by answering, there's nothing left to press.
  if (!stretch && !asksFor(kept))
    return (
      <li className="lkrow" data-look={p.id}>
        <LookHead kept={kept} />
      </li>
    );
  return (
    <li className="lkrow" data-look={p.id}>
      <LookHead
        kept={kept}
        name={
          <h3>
            <button type="button" className="kopen" aria-expanded={open} aria-controls={id} aria-label={[rowName(kept, KEPT.weeks), goal].filter(Boolean).join(', ')} onClick={onToggle}>
              {p.title}
            </button>
          </h3>
        }
        lines={[goal]}
        icon={open ? 'chevron-up' : 'chevron-down'}
        tour={tour}
      />
      {/* What to do comes before the weeks that say why, so the buttons stay near the name, and near the next one's. */}
      <Fold open={open} id={id} className="lkbody">
        <div className="lkask">
          {kept.verdict === 'unanswered' && <p>{`${kept.asking.length} not answered.`}</p>}
          <AnswerThem kept={kept} onOpen={onAnswer} />
          <Suggested kept={kept} onFill={(_, button) => onOpen(button)} onActed={() => undefined} />
          {stretch && (
            <Button size="compact" variant="quiet" type="button" aria-haspopup="dialog" aria-label={`Edit, pause or drop… ${p.title}`} onClick={() => onOpen()}>
              Edit, pause or drop…
            </Button>
          )}
        </div>
        <Weeks kept={kept} />
      </Fold>
    </li>
  );
}

/**
 * As one row opens and the one over it closes, keeps the row pressed under the finger, then all of what's opening in
 * sight. One that opens by itself comes into sight as it opens, with the one just dealt with, which has focus.
 */
function useRowInSight(open: string | null, dealt: string | undefined) {
  const list = useRef<HTMLUListElement>(null);
  const pressed = useRef<{ id: string; top: number } | null>(null);
  const row = (id: string | null | undefined) => (id ? list.current?.querySelector<HTMLElement>(`[data-look="${CSS.escape(id)}"]`) : null);
  const opened = useRef(open);
  useLayoutEffect(() => {
    const from = pressed.current;
    pressed.current = null;
    // As the page opens, it's at its top.
    if (opened.current === open) return;
    opened.current = open;
    const [el, held, over] = [row(open), row(from?.id), from ? null : row(dealt)];
    // At the accessibility text sizes the whole flow scrolls, not the step in it.
    const scroller = list.current?.closest('.flowpane.big') ?? list.current?.closest('.scroll, .flowpane');
    if (!scroller) return;
    let frame = 0;
    const settle = () => {
      if (from && held) scroller.scrollTop += held.getBoundingClientRect().top - from.top;
      el?.scrollIntoView?.({ block: 'nearest' });
      over?.scrollIntoView?.({ block: 'nearest' });
      if (from && held) from.top = held.getBoundingClientRect().top;
    };
    const step = () => {
      settle();
      if (list.current?.querySelector('.foldbox[data-moving]')) frame = requestAnimationFrame(step);
    };
    settle();
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return { list, hold: (id: string) => void (pressed.current = { id, top: row(id)?.getBoundingClientRect().top ?? 0 }) };
}

/** Opens a practice's popup: with its weeks at the top, or filled in as its suggestion's button in that place does. */
export type OpenPractice = (id: string, how: { button?: number; weeks?: boolean }) => void;

/**
 * Around the rows, whose changes, and those made in the popup it draws, it hands to `onBecame` to say on the row, rather
 * than in a toast. Focus goes to the row that changed: to its Undo, and after that back to the row. Which changed is told by
 * what each holds, since a stretch's are read again from storage at every change.
 */
export function LookFrame(props: { became: ReadonlyMap<string, Became>; onBecame(step: ToastStep, message: string): void; children(open: OpenPractice): ReactNode }) {
  const { became, onBecame } = props;
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);
  const [popup, setPopup] = useState<{ id: string; button?: number; weeks?: boolean } | null>(null);
  const here = useMemo<typeof toast>(
    () => ({
      ...toast,
      show: (message, options = {}) => {
        const { step } = options;
        if (step?.subject.type !== 'practice') return toast.show(message, options);
        setPopup(null);
        onBecame(step, message);
      },
    }),
    [toast, onBecame],
  );
  // Noted as it draws, so it lands on what this draws. A row can move once more as what changed is read.
  const land = useFocusLanding();
  const was = useRef(became);
  if (was.current !== became) {
    const before = was.current;
    was.current = became;
    const id = [...new Set([...before.keys(), ...became.keys()])].find((x) => !sameData(before.get(x)?.reverse, became.get(x)?.reverse));
    if (id) land(() => box.current?.querySelector<HTMLElement>(`[data-look="${CSS.escape(id)}"] :is([data-undo], button)`), { still: true, again: true });
  }
  return (
    <ToastHere value={here}>
      <div ref={box} className="lkframe">
        {props.children((id, how) => setPopup({ id, ...how }))}
      </div>
      {popup && <PracticePopupFor {...popup} close={() => setPopup(null)} />}
    </ToastHere>
  );
}

/** The rows to look at, one open at a time. In planning a stretch each can be paused or dropped, and says its goal. */
export function LookRows(props: {
  rows: readonly KeptPractice[];
  became: ReadonlyMap<string, Became>;
  onOpen: OpenPractice;
  stretch?: boolean;
  goalOf?(k: KeptPractice): string | undefined;
  /** What the tour calls the first of them. */
  tour?: string;
}) {
  const { rows, became, stretch = false } = props;
  const answer = useOpenKept();
  const waits = (k: KeptPractice) => !became.has(k.practice.id) && (stretch || asksFor(k));
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  // The next one down, once the one that was open has been dealt with.
  const at = rows.findIndex((k) => k.practice.id === picked);
  const next = rows.slice(at + 1).find(waits) ?? rows.find(waits);
  const open = picked === null ? null : at >= 0 && waits(rows[at]!) ? picked! : (next?.practice.id ?? null);
  const { list, hold } = useRowInSight(open, [...became.keys()].at(-1));
  // Answered, a session's button goes, and its row can have nothing left to press.
  const land = useFocusLanding();
  const answering = useRef<string | null>(null);
  const overlay = useOverlay();
  useEffect(() => {
    const id = answering.current;
    if (overlay || !id) return;
    answering.current = null;
    const to = () => list.current?.querySelector<HTMLElement>(`[data-look="${CSS.escape(id)}"] button`) ?? list.current?.closest('.lkpage')?.querySelector<HTMLElement>('h2');
    if (document.activeElement === document.body) to()?.focus();
    land(to, { again: true });
  }, [overlay]);
  return (
    <ul role="list" ref={list}>
      {rows.map((k, i) => {
        const id = k.practice.id;
        const done = became.get(id);
        const tour = i ? undefined : props.tour;
        return done ? (
          <LookDone
            key={id}
            kept={k}
            tour={tour}
            became={{
              ...done,
              undo: () => {
                setPicked(id);
                done.undo();
              },
            }}
          />
        ) : (
          <LookRow
            key={id}
            kept={k}
            open={open === id}
            onToggle={() => {
              hold(id);
              setPicked(open === id ? null : id);
            }}
            onOpen={(button) => {
              setPicked(id);
              props.onOpen(id, button === undefined ? {} : { button, weeks: true });
            }}
            onAnswer={() => {
              setPicked(id);
              answering.current = id;
              answer(id, { answer: true });
            }}
            stretch={stretch}
            goal={props.goalOf?.(k)}
            tour={tour}
          />
        );
      })}
    </ul>
  );
}

/**
 * What Look back shows as a week is planned, from when planning opens until it closes, so a row dealt with keeps its place
 * on another step and back. Undefined until it's read, and null where it can't be. `onChange` runs as a practice is changed.
 */
export function useLook(week: LocalDate, plans: readonly WeekPlan[] | undefined, onChange: () => void) {
  const { data: list, error } = useKeptRead();
  const toast = useToast();
  const history = useUndoHistory();
  const [became, setBecame] = useState<ReadonlyMap<string, Became>>(new Map());
  const asks = useMemo(() => (list && plans ? lookAsks(inOrder(list.practices)) : null), [list, plans]);
  // The rows, and how many of them are asked about. The others, those that rest, and those gone to plan so far this week,
  // which have no question, wait behind N more. A sync can still be bringing what they're worked out from as planning
  // opens, so they're worked out again until a finger or the keyboard is on one, or planning goes on from them, and from
  // then on stay where they were.
  const fresh = useMemo(() => {
    if (!asks) return null;
    const resting = asks.filter((k) => rests(k.practice.id, plans!, week));
    const awake = asks.filter((k) => !resting.includes(k));
    return { rows: [...awake, ...resting, ...spared(inOrder(list!.practices))], count: Math.min(LOOK.shown, awake.length) };
  }, [asks]);
  const held = useRef(fresh);
  const pressed = useRef(false);
  if (!pressed.current) held.current = fresh;
  // Once there, it stays while planning is open, as for the Undo of the one practice it was there for.
  const some = useRef(false);
  some.current ||= !!list && canLookBack(list);
  const [said, setSaid] = useState('');
  const [refused, setRefused] = useState(0);
  const says = useRef<(step: ToastStep, message: string) => void>(() => undefined);
  says.current = (step, message) => {
    onChange();
    const id = step.subject.id;
    const forget = () =>
      setBecame((all) => {
        const rest = new Map(all);
        rest.delete(id);
        return rest;
      });
    if (!changesPlan(step.reverse)) return toast.show(message, { step });
    const after = () => {
      setSaid(`Undone: ${message}`);
      forget();
    };
    const kept = history?.push({ ...step, words: step.words ?? message, after });
    const undo = async () => {
      const outcome = kept && (await history!.undo({ step: kept }));
      if (outcome?.kind === 'failed') return toast.show(undoMessage(outcome));
      // What it changed has been changed since, so there's nothing left to undo on the row.
      if (outcome?.kind !== 'refused') return;
      forget();
      setRefused((n) => n + 1);
      toast.show(undoMessage(outcome));
    };
    setSaid(message);
    setBecame((all) => new Map(all).set(id, { reverse: step.reverse, undo: () => void undo() }));
  };
  const onBecame = useMemo(() => (step: ToastStep, message: string) => says.current(step, message), []);
  if (!list && error) return null;
  if (!list || !asks || !held.current) return undefined;
  // One dropped here stays to say so, and one dropped elsewhere goes.
  const now = (some: readonly KeptPractice[]) => some.flatMap((k) => list.practices.find((x) => x.practice.id === k.practice.id) ?? (became.has(k.practice.id) ? k : []));
  const top = now(held.current.rows.slice(0, held.current.count));
  const rest = now(held.current.rows.slice(held.current.count));
  const rows = [...top, ...rest, ...asks.filter((k) => !held.current!.rows.some((h) => h.practice.id === k.practice.id))];
  const left = top.filter((k) => !became.has(k.practice.id) && asksFor(k));
  return { list, some: some.current, rows, count: top.length, left: left.map((k) => k.practice.id), became, onBecame, said, refused, hold: () => void (pressed.current ||= rows.length > 0) };
}
export type Look = NonNullable<ReturnType<typeof useLook>>;

/** Look back, the first step of planning a week. */
export function LookStep({ look, phone, next, onNext }: { look: Look; phone: boolean; next: string; onNext(): void }) {
  const { list, rows, count } = look;
  const large = useLargeText();
  const [all, setAll] = useState(false);
  const land = useFocusLanding();
  const head = useRef<HTMLHeadingElement>(null);
  // After an Undo that was refused, its row can have nothing to press.
  const refused = useRef(look.refused);
  useEffect(() => {
    if (refused.current !== look.refused && document.activeElement === document.body) head.current?.focus();
    refused.current = look.refused;
  }, [look.refused]);
  useDrawn('plan.step', true);
  const kept = list.practices.filter((k) => k.verdict === 'kept');
  const changed = list.practices.flatMap((k) => {
    const went = sinceChange(k);
    return went && !rows.slice(0, count).includes(k) ? [{ k, ...went }] : [];
  });
  const more = rows.length - count;
  return (
    <div className={`${phone ? 'scroll' : 'stack24'} lkpage${large ? ' big' : ''}`}>
      <h2 ref={head} tabIndex={-1}>
        Look back
      </h2>
      <div className="sr" role="status">
        {look.said}
      </div>
      <section className="card lkcard" aria-label="Practices" onPointerDownCapture={look.hold} onFocusCapture={look.hold} onClickCapture={look.hold}>
        <p className="lksaid">{keptSummary(list).line}</p>
        {kept.length > 0 && kept.length < list.practices.length && <p className="small quiet">{`Kept: ${kept.map((k) => k.practice.title).join(', ')}.`}</p>}
        {rows.length > 0 && (
          <LookFrame became={look.became} onBecame={look.onBecame}>
            {(open) => <LookRows rows={all ? rows : rows.slice(0, count)} became={look.became} onOpen={open} />}
          </LookFrame>
        )}
        {more > 0 && !all && (
          <Button
            variant="quiet"
            type="button"
            onClick={() => {
              setAll(true);
              const first = rows[count]!.practice.id;
              land(() => document.querySelector<HTMLElement>(`[data-look="${CSS.escape(first)}"] button`));
            }}
          >
            {`${more} more ${more === 1 ? 'practice' : 'practices'}`}
          </Button>
        )}
      </section>
      {changed.length > 0 && (
        <section className="card lkcard" aria-labelledby="look-changed">
          <h3 id="look-changed">Changed lately</h3>
          <ul role="list">
            {changed.map(({ k, since, before }) => (
              <li key={k.practice.id} className="lkrow lkhead">
                <PracticeMark />
                <span className="lkname">
                  <span className="strong">{k.practice.title}</span>
                  <span className="small quiet">{notes(k, KEPT.weeks).join('. ')}</span>
                </span>
                <span className="lksum small">
                  <span>{`${half(since.done)} of ${since.want} since`}</span>
                  <span className="quiet">{`${half(before.done)} of ${before.want} before`}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!phone && (
        <div>
          <Button variant="primary" type="button" onClick={onNext}>
            {next}
          </Button>
        </div>
      )}
    </div>
  );
}

/** '10 practices, 13h 30m a week. You do about 8h 45m.' */
export function hoursLine(list: KeptList): string {
  const { count, planned, done } = practiceHours(list);
  return `${count} ${count === 1 ? 'practice' : 'practices'}, ${formatMinutes(planned)} a week.${done === null ? '' : ` You do about ${formatMinutes(done)}.`}`;
}

/** What the Practices step's button says it keeps: 'Keep 10, 13h 30m a week'. */
export function keepWords(list: KeptList): string {
  const { count, planned } = practiceHours(list);
  return count ? `Keep ${count}, ${formatMinutes(planned)} a week` : 'Continue without practices';
}
