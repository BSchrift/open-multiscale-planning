// The Practices step of planning a stretch: what the practices add up to, against what's done, then those to look at, each
// a row that opens on its weeks and what to do about it (screens/kept/Look.tsx), then the rest, each opening its popup, and
// the paused ones. Continuing says how many are kept, and counts as Keep it as it is for each one left as it was.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { KEPT, keepAsIs } from '../../../core/kept';
import type { KeptList, KeptPractice } from '../../../core/kept';
import { asksFor, goneToPlan, sinceChange } from '../../../core/lookBack';
import { useLargeText } from '../../app/largeText';
import { useApp } from '../../app/store';
import { PracticeAdd } from '../../components/editors';
import { usePracticeActions } from '../../components/editors/PracticeEditor';
import type { ToastStep } from '../../components/Toast';
import { Pill } from '../../components/Pill';
import { Button } from '../../components/ds/Button';
import { PracticeMark } from '../kept/Kept';
import { changesPlan, hoursLine, LookDone, LookFrame, LookHead, LookRows } from '../kept/Look';
import type { Became } from '../kept/Look';
import { half, inOrder, notes, rowName, VERDICT } from '../kept/words';
import type { PlanData } from './data';
import type { Change } from './flowState';
import { useAdd } from './GoalPicker';
import type { Act } from './model';
import { StepHead } from './StepHead';
import type { Head } from './StepHead';

/** One that isn't being kept, or can't be said to be; not one changed lately with nothing to ask yet, nor gone to plan so far this week. */
const toLookAt = (k: KeptPractice) => ['not', 'partly', 'unanswered'].includes(k.verdict) && !(sinceChange(k) && !k.suggestion) && !goneToPlan(k);

type Part = 'look' | 'fine' | 'paused';
const partOf = (k: KeptPractice): Part => (k.verdict === 'paused' ? 'paused' : toLookAt(k) ? 'look' : 'fine');

/**
 * Whether a change is said on its practice's row, with its Undo, so the plan's own line needn't say it too. Not one a
 * released app noted, which didn't keep what an Undo is checked against.
 */
export const saidOnRow = (c: Change) => c.key.startsWith('edit-') && !!c.step && !!c.reverse && changesPlan(c.reverse);

/** A change to a practice, among the plan's changes. */
export const practiceKey = (id: string) => `edit-${id}`;

/** One that needs nothing: a line, which opens its popup. */
function Line({ kept, onOpen, tour }: { kept: KeptPractice; onOpen(): void; tour: string | undefined }) {
  const went = sinceChange(kept);
  const { word, tone } = VERDICT[kept.verdict];
  return (
    <li className="lkrow" data-look={kept.practice.id}>
      <LookHead
        kept={kept}
        name={
          <button type="button" className="kopen" aria-haspopup="dialog" aria-label={rowName(kept, KEPT.weeks)} onClick={onOpen}>
            {kept.practice.title}
          </button>
        }
        lines={went ? [notes(kept, KEPT.weeks).join('. ')] : []}
        end={went ? <span className="small">{`${half(went.since.done)} of ${went.since.want} since`}</span> : <Pill tone={tone}>{word}</Pill>}
        icon="chevron-right"
        tour={tour}
      />
    </li>
  );
}

function Paused({ kept, onOpen, tour }: { kept: KeptPractice; onOpen(): void; tour: string | undefined }) {
  const p = kept.practice;
  const { pause } = usePracticeActions(p);
  return (
    <li className="lkrow lkhead" data-look={p.id} data-tour={tour}>
      <PracticeMark />
      <span className="lkname">
        <button type="button" className="kopen" aria-haspopup="dialog" onClick={onOpen}>
          {p.title}
        </button>
        <span className="small quiet">Paused</span>
      </span>
      <Button size="compact" type="button" aria-label={`Resume ${p.title}`} onClick={() => void pause()}>
        Resume
      </Button>
    </li>
  );
}

/** Keep it as it is for each one still asked about, as the step is left by its button. */
export function useKeepRest(list: KeptList | undefined, changes: readonly Change[], act: Act) {
  const { clock } = useApp();
  const left = (list?.practices ?? []).filter((k) => asksFor(k) && k.suggestion && !changes.some((c) => c.key === practiceKey(k.practice.id) && saidOnRow(c)));
  return async () => {
    if (!left.length) return;
    const words = left.length === 1 ? `Keeping ${left[0]!.practice.title} as it is.` : `Keeping ${left.length} practices as they are.`;
    await act('practices-kept', words, async (w) => {
      const writes = [];
      for (const k of left) writes.push(...(await keepAsIs(w, k.practice.id, clock)).writes);
      return { writes };
    });
  };
}

export function PracticesStep(props: {
  data: PlanData;
  list: KeptList | undefined;
  phone: boolean;
  head: Head;
  act: Act;
  changes: readonly Change[];
  /** Notes a change already saved, among the plan's changes and in the undo history. */
  noted(key: string, text: string, step: ToastStep): void;
  undo(key: string): void;
  next: string;
  onNext(): void;
}) {
  const { data, list, phone } = props;
  const large = useLargeText();
  const add = useAdd(props.act);
  const [adding, setAdding] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const became = useMemo(() => {
    const all = new Map<string, Became>();
    for (const c of props.changes) if (saidOnRow(c)) all.set(c.key.slice(5), { reverse: c.reverse!, undo: () => latest.current.undo(c.key) });
    return all;
  }, [props.changes]);
  const onBecame = useMemo(() => (step: ToastStep, message: string) => latest.current.noted(practiceKey(step.subject.id), message, step), []);
  // Each is where it was when the step first had it, so one changed here keeps its place to say so.
  const held = useRef(new Map<string, { kept: KeptPractice; part: Part }>());
  const now = list ? inOrder(list.practices) : [];
  for (const k of now) if (!held.current.has(k.practice.id)) held.current.set(k.practice.id, { kept: k, part: became.has(k.practice.id) ? 'look' : partOf(k) });
  const rows = [...held.current].flatMap(([id, { kept: was, part }]) => {
    const k = now.find((x) => x.practice.id === id);
    if (became.has(id)) return [{ kept: k ?? was, part }];
    // One looked at stays there, whatever answering made of it, unless it was paused elsewhere.
    return k ? [{ kept: k, part: part === 'look' && k.verdict !== 'paused' ? part : partOf(k) }] : [];
  });
  const [look, fine, paused] = (['look', 'fine', 'paused'] as const).map((part) => rows.filter((x) => x.part === part).map((x) => x.kept)) as [KeptPractice[], KeptPractice[], KeptPractice[]];
  // The tour speaks of how often and how long, which the first practice shows, and with none Add practice asks.
  const tour = 'stretch-practices';
  const firstOf = (k: KeptPractice) => (!look.length && k === (fine[0] ?? paused[0]) ? tour : undefined);
  const line = (k: KeptPractice, as: ReactNode) => (became.has(k.practice.id) ? <LookDone key={k.practice.id} kept={k} became={became.get(k.practice.id)!} tour={firstOf(k)} /> : as);
  const goalOf = (k: KeptPractice) => data.objectives.find((g) => g.id === k.practice.objective_id)?.title;
  // The new one, once it's on screen.
  const added = useRef<string | null>(null);
  useEffect(() => {
    const row = added.current && root.current?.querySelector<HTMLElement>(`[data-look="${CSS.escape(added.current)}"] button`);
    if (!row) return;
    added.current = null;
    row.focus();
  });
  return (
    <div ref={root} className={`${phone ? 'stack' : 'wrap stack'} lkpage${large ? ' big' : ''}`}>
      <StepHead head={props.head}>Your practices</StepHead>
      {list && now.length === 0 && <p className={phone ? 'small quiet' : 'quiet'}>No practices yet.</p>}
      {list && look.length + fine.length > 0 && <p className="lksaid" data-tour="stretch-fit">{hoursLine(list)}</p>}
      <LookFrame became={became} onBecame={onBecame}>
        {(open) => (
          <>
            {look.length > 0 && (
              <section className="card lkcard" aria-label="Practices to look at">
                <LookRows rows={look} became={became} onOpen={open} stretch goalOf={goalOf} tour={tour} />
              </section>
            )}
            {fine.length > 0 && (
              <section className="card lkcard" aria-label={look.length ? 'The rest' : 'Practices'}>
                <ul role="list">
                  {fine.map((k) => line(k, <Line key={k.practice.id} kept={k} onOpen={() => open(k.practice.id, { weeks: true })} tour={firstOf(k)} />))}
                </ul>
              </section>
            )}
            {paused.length > 0 && (
              <section className="card lkcard" aria-label="Paused">
                <ul role="list">
                  {paused.map((k) => line(k, <Paused key={k.practice.id} kept={k} onOpen={() => open(k.practice.id, { weeks: true })} tour={firstOf(k)} />))}
                </ul>
              </section>
            )}
          </>
        )}
      </LookFrame>
      {/* Stays while the form is open, so closing it has somewhere to give focus back to. */}
      <div>
        <Button ref={addRef} size="compact" icon="plus" type="button" data-tour={list && !now.length ? tour : undefined} onClick={() => setAdding(true)}>
          Add practice
        </Button>
      </div>
      {adding && <PracticeAdd goals={data.objectives} objectiveId={null} write={add.practice} onAdded={(id) => (added.current = id)} onClose={() => setAdding(false)} />}
      {!phone && (
        <div>
          <Button variant="primary" type="button" onClick={props.onNext}>
            {props.next}
          </Button>
        </div>
      )}
    </div>
  );
}
