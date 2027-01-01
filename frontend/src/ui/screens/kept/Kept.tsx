// How each practice is going, as Analytics, Plan's cards and the practice's popup show it: what core/kept.ts works out, in
// words.ts's words. A suggestion's button that says exactly what it does acts at once, with Undo; one that ends in … opens
// the practice's popup with the change filled in, and nothing is saved until Save.

import { useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { formatDate } from '../../../core/dates';
import { KEPT, keepAsIs, keptSummary, loadKept } from '../../../core/kept';
import type { KeptList, KeptPractice, KeptWeek, Mark } from '../../../core/kept';
import { listRecords } from '../../../core/records';
import type { Practice } from '../../../core/types';
import { useLargeText } from '../../app/largeText';
import { PaneShown, useNav, useOverlay } from '../../app/nav';
import { useApp, useQuery, useToday } from '../../app/store';
import { AnswerBadge } from '../../components/ds/AnswerBadge';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { PracticeAdd, usePracticeActions, useSaidChange, useScheduleSave } from '../../components/editors/PracticeEditor';
import type { Filled } from '../../components/editors/PracticeEditor';
import { DAY_NAMES, practiceRule } from '../../components/editors/PracticeSchedule';
import { Pill } from '../../components/Pill';
import { useFocusLanding } from '../../components/useFocusLanding';
import { inOrder, notes, rowName, suggestionWords, sum, VERDICT, weekWords } from './words';
import './kept.css';

/** Every practice's verdict, shared by every screen that shows one (core/kept.ts). */
export const useKept = (): KeptList | undefined => useKeptRead().data;

/** The same, with what stopped it being read. */
export function useKeptRead() {
  const day = useToday();
  return useQuery((sql, clock) => loadKept(sql, clock), [day]);
}

/** A practice's own mark, a round arrow, where a project has its dot. */
export const PracticeMark = () => (
  <span className="prmark" aria-hidden="true">
    <Icon name="practice" size={16} />
  </span>
);

/** Opens a practice's popup: filled in from its suggestion's button, by its place, or on its sessions with no answer. */
export function useOpenKept() {
  const { openOverlay } = useNav();
  return (id: string, more: { button?: number; answer?: true } = {}) =>
    openOverlay('practice', { practice: id, ...(more.button === undefined ? {} : { button: `${more.button}` }), ...(more.answer ? { answer: '1' } : {}) });
}

/**
 * What would make it easier to keep, its buttons and Keep it as it is. `onActed` runs as a press acts, before it goes, and
 * `onSaved` once one has saved a schedule.
 */
export function Suggested(props: { kept: KeptPractice; inPopup?: boolean; onFill(filled: Filled, button: number): void; onActed(): void; onSaved?(): void }) {
  const { kept, onFill, onActed, onSaved } = props;
  const p = kept.practice;
  const { clock } = useApp();
  const save = useScheduleSave(p);
  const said = useSaidChange(p);
  const { pause } = usePracticeActions(p);
  const [busy, setBusy] = useState(false);
  if (!kept.suggestion) return null;
  const { text, buttons } = suggestionWords(p, kept.suggestion);
  const act = async (run: () => Promise<boolean>, saves = false) => {
    setBusy(true);
    onActed();
    if ((await run()) && saves) onSaved?.();
    setBusy(false);
  };
  return (
    <div className={`kadvice${props.inPopup ? ' inpop' : ''}`}>
      <p>{text}</p>
      <div className="row">
        {buttons.map(({ label, name, act: does }, i) => (
          <Button
            key={label}
            size="compact"
            type="button"
            aria-label={name}
            aria-haspopup={does.do === 'open' && !props.inPopup ? 'dialog' : undefined}
            disabled={busy}
            onClick={() => (does.do === 'open' ? onFill(does, i) : void act(() => (does.do === 'pause' ? pause() : save(does.schedule)), does.do === 'save'))}
          >
            {label}
          </Button>
        ))}
        <Button
          size="compact"
          variant="quiet"
          type="button"
          aria-label={`Keep it as it is, ${p.title}`}
          disabled={busy}
          onClick={() => void act(() => said('Keep it as it is', async (w) => ({ ...(await keepAsIs(w, p.id, clock)), said: `Keeping ${p.title} as it is.` })))}
        >
          Keep it as it is
        </Button>
      </div>
    </div>
  );
}

/** Goes through the sessions with no answer, where answers are what a verdict wants. */
export function AnswerThem({ kept, onOpen }: { kept: KeptPractice; onOpen(): void }) {
  const n = kept.asking.length;
  if (kept.verdict !== 'unanswered' || !n) return null;
  const words = `Answer ${n} ${n === 1 ? 'session' : 'sessions'}`;
  return (
    <Button size="compact" type="button" aria-label={`${words}, ${kept.practice.title}`} aria-haspopup="dialog" onClick={onOpen}>
      {words}
    </Button>
  );
}

/** A week's bar: done in the practices' green, not answered striped, and this week, which isn't counted, an outline. */
function Week({ week: w, now }: { week: KeptWeek; now?: boolean }) {
  if (w.out) return <span className="kcell small quiet">{weekWords(w)}</span>;
  const share = (n: number) => ({ width: `${(n / w.want) * 100}%` });
  return (
    <span className={`kcell${now ? ' know' : ''}`}>
      <span className="kbar">
        <i style={share(w.done)} />
        <b style={share(w.unanswered)} />
      </span>
      <span className="small">{weekWords(w)}</span>
    </span>
  );
}

function Row(props: { kept: KeptPractice; suggests: boolean; bars: boolean; onOpen(more?: { button?: number; answer?: true }): void; onActed(): void }) {
  const { kept, onOpen } = props;
  const p = kept.practice;
  // The button lies over the whole row, and what's drawn is outside it, so the word on it, the practice's name, starts its
  // own name, which goes on to say what's drawn but the weeks, which the popup has.
  return (
    <li className="krow">
      <div className="kdrawn">
        <PracticeMark />
        <span className="kname">
          <button type="button" className="kopen" data-kept={p.id} aria-haspopup="dialog" aria-label={rowName(kept, KEPT.weeks)} onClick={() => onOpen()}>
            {p.title}
          </button>
          {[practiceRule(p), ...notes(kept, KEPT.weeks)].map((line) => (
            <span key={line} className="small quiet" aria-hidden="true">
              {line}
            </span>
          ))}
        </span>
        <span className="kpill" aria-hidden="true">
          <Pill tone={VERDICT[kept.verdict].tone}>{VERDICT[kept.verdict].word}</Pill>
        </span>
        <span className="ksum" aria-hidden="true">
          <span>{sum(kept)}</span>
          {kept.unanswered > 0 && <span className="small quiet">{`${kept.unanswered} not answered`}</span>}
        </span>
        {props.bars && kept.verdict !== 'paused' && (
          <span className="kweeks" aria-hidden="true">
            {kept.weeks.slice(-KEPT.weeks).map((w) => (
              <Week key={w.week} week={w} />
            ))}
            <Week week={kept.now} now />
          </span>
        )}
        <Icon name="chevron-right" size={16} />
      </div>
      {kept.verdict === 'unanswered' && kept.asking.length > 0 && (
        <div className="kadvice">
          <AnswerThem kept={kept} onOpen={() => onOpen({ answer: true })} />
        </div>
      )}
      {props.suggests && <Suggested kept={kept} onFill={(_, button) => onOpen({ button })} onActed={props.onActed} />}
    </li>
  );
}

/** The rows with a suggestion under them. The rest are in their practices' popups. */
const SUGGESTED = 2;

/**
 * The first rows with a suggestion, as the page was opened: when one is dealt with, another doesn't take its place until
 * it's opened again.
 */
function useSuggested(rows: readonly KeptPractice[]): readonly string[] {
  const shown = useContext(PaneShown) ?? true;
  const held = useRef<readonly string[] | null>(null);
  if (!shown) held.current = null;
  else held.current ??= rows.filter((k) => k.suggestion).slice(0, SUGGESTED).map((k) => k.practice.id);
  return held.current ?? [];
}

/** Analytics' first card. */
export function KeptCard({ list }: { list: KeptList }) {
  const large = useLargeText();
  const open = useOpenKept();
  const overlay = useOverlay();
  const land = useFocusLanding();
  const box = useRef<HTMLElement>(null);
  const opened = useRef<string | null>(null);
  const rows = inOrder(list.practices);
  const suggested = useSuggested(rows);
  const { line, under } = keptSummary(list);
  // A press can take away what was pressed, and move its row, so focus goes to the row, or with it gone, to the heading.
  const rowOf = (id: string) => box.current?.querySelector<HTMLElement>(`[data-kept="${CSS.escape(id)}"]`) ?? box.current?.querySelector<HTMLElement>('h2');
  // The popup gives focus back to what opened it, which may have gone, or may yet go once this has read what was saved.
  useEffect(() => {
    const id = opened.current;
    if (overlay || !id) return;
    opened.current = null;
    if (document.activeElement === document.body) rowOf(id)?.focus();
    else land(() => rowOf(id));
  }, [overlay]);
  return (
    <section ref={box} className={`card kcard${large ? ' big' : ''}`} aria-labelledby="kept-heading">
      <h2 id="kept-heading" tabIndex={-1}>
        Practices
      </h2>
      <p className={rows.length ? 'ksaid' : 'quiet'}>{line}</p>
      {under.length > 0 && <p className="small quiet">{under.join(' ')}</p>}
      {rows.length ? (
        <>
          {!large && rows.some((k) => k.verdict !== 'paused') && (
            <div className="khead small quiet" aria-hidden="true">
              {list.weeks.map((w) => (
                <span key={w}>{formatDate(w)}</span>
              ))}
              <span>This week</span>
            </div>
          )}
          <ul role="list">
            {rows.map((k) => (
              <Row
                key={k.practice.id}
                kept={k}
                suggests={suggested.includes(k.practice.id)}
                bars={!large}
                onOpen={(more) => {
                  opened.current = k.practice.id;
                  open(k.practice.id, more);
                }}
                onActed={() => land(() => rowOf(k.practice.id))}
              />
            ))}
          </ul>
        </>
      ) : (
        <FirstPractice />
      )}
    </section>
  );
}

function FirstPractice() {
  const [adding, setAdding] = useState(false);
  const goals = useQuery((sql) => listRecords(sql, 'objective'), []).data ?? [];
  return (
    <>
      <Button className="kadd" icon="plus" type="button" onClick={() => setAdding(true)}>
        Add practice
      </Button>
      {adding && <PracticeAdd goals={goals} objectiveId={null} onClose={() => setAdding(false)} />}
    </>
  );
}

/** Plan's line under the current plan, which opens Analytics: how all of them are going, in a few words. */
export function KeptLine({ list }: { list: KeptList | undefined }) {
  const nav = useNav();
  return (
    <section className="card pccard kline" data-card="kept">
      {/* With what it's for, it's a page opened from Plan, which back returns to, on the computer too. */}
      <button type="button" className="pcopen" onClick={() => nav.go('analytics', { show: 'practices' })}>
        <span className="pctop">
          <span className="pcname strong">Practices</span> <span className="pcwhen small quiet">{list && keptSummary(list).short}</span>
        </span>{' '}
        <Icon name="chevron-right" size={16} />
      </button>
    </section>
  );
}

/** A practice on its goal's card, with its verdict: a pill where it needs a look, quiet words where it's kept. */
export function PracticeNamed({ practice: p, list }: { practice: Practice; list: KeptList | undefined }) {
  const open = useOpenKept();
  const verdict = p.state === 'paused' ? 'paused' : list?.practices.find((k) => k.practice.id === p.id)?.verdict;
  const says = verdict && verdict !== 'early' && verdict !== 'few' ? VERDICT[verdict] : null;
  return (
    <li>
      <button type="button" className="pcproject kpractice" data-practice={p.id} aria-haspopup="dialog" aria-label={[p.title, says?.word, 'practice'].filter(Boolean).join(', ')} onClick={() => open(p.id)}>
        <PracticeMark /> <span className="grow">{p.title}</span> {says && (verdict === 'kept' ? <span className="small quiet">{says.word}</span> : <Pill tone={says.tone}>{says.word}</Pill>)}
      </button>
    </li>
  );
}

const MARKS: readonly { mark: Mark; word: string; drawn: ReactNode }[] = [
  { mark: 'did', word: 'Did it', drawn: <AnswerBadge answer="done" /> },
  { mark: 'some', word: 'Some', drawn: <AnswerBadge answer="partly" /> },
  { mark: 'skipped', word: 'Skipped', drawn: <AnswerBadge answer="notdone" /> },
  { mark: 'unanswered', word: 'No answer', drawn: <AnswerBadge answer="none" /> },
  { mark: 'untimed', word: 'Unscheduled', drawn: <i className="kuntimed" aria-hidden="true" /> },
];
const OFF: Partial<Record<NonNullable<Mark>, string>> = { away: 'Away', paused: 'Paused' };

/**
 * A practice's last four weeks and this one, a row a week and a column a day, with the key to its marks; at the accessibility
 * text sizes a list. `label` names it where nothing around it does.
 */
export function KeptWeeks({ kept, label }: { kept: KeptPractice; label?: string }) {
  const large = useLargeText();
  const weeks = [...kept.weeks.slice(-KEPT.weeks), kept.now].filter((w) => w.out !== 'before');
  const name = (w: KeptWeek) => (w === kept.now ? 'This week' : formatDate(w.week));
  const drawn = MARKS.filter(({ mark }) => weeks.some((w) => w.marks.includes(mark)));
  if (large)
    return (
      <ul role="list" className="klist" aria-label={label}>
        {weeks.map((w) => (
          <li key={w.week}>
            <span className="strong">{`${name(w)}: ${weekWords(w)}`}</span>
            {MARKS.map(({ mark, word }) => {
              const days = w.marks.flatMap((m, d) => (m === mark ? [DAY_NAMES[d]!.slice(0, 3)] : []));
              return days.length > 0 && <span key={word}>{`${word} ${days.join(', ')}`}</span>;
            })}
          </li>
        ))}
      </ul>
    );
  return (
    <>
      <table className="kgrid" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr">Week</span>
            </th>
            {DAY_NAMES.map((day) => (
              <th key={day} scope="col">
                <span aria-hidden="true">{day[0]}</span>
                <span className="sr">{day}</span>
              </th>
            ))}
            <th scope="col">
              <span className="sr">Done</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.week}>
              <th scope="row">{name(w)}</th>
              {w.marks.map((mark, d) => {
                const shown = MARKS.find((x) => x.mark === mark);
                return (
                  <td key={d}>
                    {mark && shown?.drawn}
                    {mark && <span className="sr">{shown?.word ?? OFF[mark]}</span>}
                  </td>
                );
              })}
              <td>{weekWords(w)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {drawn.length > 0 && (
        <div className="kkey small quiet" aria-hidden="true">
          {drawn.map(({ word, drawn: mark }) => (
            <span key={word}>
              {mark}
              {word}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/** The top of a practice's popup: its last four weeks and this one by day, and what would make it easier to keep. */
export function KeptRecord(props: { kept: KeptPractice; onFill(filled: Filled): void; onSaved(): void }) {
  const { kept } = props;
  const large = useLargeText();
  const open = useOpenKept();
  const land = useFocusLanding();
  const verdict = useRef<HTMLSpanElement>(null);
  const lines = notes(kept, KEPT.weeks);
  return (
    <section className={`krecord${large ? ' big' : ''}`} aria-label="Last four weeks">
      <div className="between ktop">
        <h3>Last four weeks</h3>
        <span className="row">
          <span className="small">{sum(kept)}</span>
          <VerdictAt innerRef={verdict} kept={kept} />
        </span>
      </div>
      {lines.length > 0 && <p className="small quiet">{lines.join('. ')}</p>}
      <KeptWeeks kept={kept} />
      <AnswerThem kept={kept} onOpen={() => open(kept.practice.id, { answer: true })} />
      <Suggested kept={kept} inPopup onFill={props.onFill} onActed={() => land(() => verdict.current)} onSaved={props.onSaved} />
    </section>
  );
}

/** The verdict, which takes focus once a suggestion has been dealt with. */
const VerdictAt = ({ kept, innerRef }: { kept: KeptPractice; innerRef: Ref<HTMLSpanElement> }) => (
  <span ref={innerRef} tabIndex={-1}>
    <Pill tone={VERDICT[kept.verdict].tone}>{VERDICT[kept.verdict].word}</Pill>
  </span>
);
