// The blocks to answer sheet: every block that ended unanswered, today's practices among them, oldest first. Each row
// answers itself with compact buttons that say their word beside their icon on a line under its name, Done, Partly or
// Not done (Did it, Some or Skipped for a practice), or Select mode answers several at once. The top row's Done is
// filled, as the end-of-block prompt's is, for the block answered first. Partly or Some asks for the minutes inside the
// sheet, with a Stepper. Every answer saves at once with one Undo, and nothing is answered that you didn't press. On
// phone it's a sheet over the lower part of the screen, full height at the largest text; on desktop, a small dialog in
// the middle of the window. Later (Esc, a swipe down, or the button) puts it away until Today's Answer row.

import { useEffect, useId, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, Ref } from 'react';
import { halfOfPractice, partlyLeft, spentLine, workMinutes } from '../../../core/blocks';
import type { BlockAnswer } from '../../../core/blocks';
import { formatTime, formatWeekday, localDate } from '../../../core/dates';
import { plural, spokenMinutes, toAnswer } from '../../../core/words';
import type { BlockRow } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import type { Minutes } from '../../../core/types';
import { useApp, useQuery } from '../../app/store';
import { EstimateSlider } from '../EstimateSlider';
import { useFocusLanding } from '../useFocusLanding';
import { BlockName } from './BlockName';
import { PromptFrame } from './BlockPrompts';
import { formatRange } from './describe';
import { useBlockActions } from './useBlockActions';
import './missed.css';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';

type Choice = BlockAnswer['result'];
export const CHOICES: readonly Choice[] = ['done', 'partly', 'not'];

/** What the three answers are called, for work and for a practice. */
export const WORDS: Record<'task' | 'practice', Record<Choice, string>> = {
  task: { done: 'Done', partly: 'Partly', not: 'Not done' },
  practice: { done: 'Did it', partly: 'Some', not: 'Skipped' },
};

/** How far down a swipe on the sheet's top puts it away. */
const SWIPE_AWAY_PX = 72;

const nameOf = (b: BlockRow) => b.title ?? 'Time block';
const blocks = (n: number) => plural(n, 'block');
const andLater = (freed: number) => (freed ? `, ${plural(freed, 'later block')} removed` : '');
/** The toast for several rows at once: 'Answered 2 blocks.' */
export const answeredMany = (n: number, freed: number) => `Answered ${blocks(n)}${andLater(freed)}.`;

export function answerFor(b: BlockRow, choice: Choice, minutes: Minutes): BlockAnswer {
  if (b.practice_id) {
    if (choice === 'not') return { result: 'not', logged_min: 0 };
    return { result: 'done', logged_min: choice === 'done' ? workMinutes(b) : minutes };
  }
  return choice === 'partly' ? { result: 'partly', remaining_min: minutes } : { result: choice };
}

/**
 * The toast for one row, in one form for every answer (foundation 12): 'Answered Draft chapter five: done.',
 * 'Answered Draft chapter five: partly, 45 minutes left in To schedule.', 'Answered Piano: some, 20 minutes done.'
 */
export function saidOf(b: BlockRow, choice: Choice, minutes: Minutes, freed: number): string {
  const said = `Answered ${nameOf(b)}`;
  if (b.practice_id) return { done: `${said}: did it.`, partly: `${said}: some, ${spokenMinutes(minutes)} done.`, not: `${said}: skipped.` }[choice];
  if (choice === 'done') return `${said}: done${andLater(freed)}.`;
  return choice === 'partly' ? `${said}: partly, ${spokenMinutes(minutes)} left in To schedule.` : `${said}: not done, in To schedule.`;
}

/** saidOf for an answer as it's saved: a practice's minutes say whether it was all of it or some. */
export function saidOfAnswer(b: BlockRow, answer: BlockAnswer, freed = 0): string {
  if (answer.result === 'partly') return saidOf(b, 'partly', answer.remaining_min ?? 0, freed);
  if (b.practice_id && answer.result === 'done' && answer.logged_min != null && answer.logged_min < workMinutes(b)) return saidOf(b, 'partly', answer.logged_min, freed);
  if (b.practice_id && answer.result === 'done' && answer.logged_min === 0) return saidOf(b, 'not', 0, freed);
  return saidOf(b, answer.result, 0, freed);
}

/**
 * Partly's time left, or Some's minutes done, on the EstimateSlider every amount in the app uses (ts-14 A2), up to a
 * practice's length for its minutes. Its label is said only: the step's heading (labelledBy) shows the question. In a
 * list of several it says its row's name too. Focus given to it goes to the slider.
 */
export function Stepper(props: { block: BlockRow; value: Minutes; labelledBy: string; several?: boolean; onChange(minutes: Minutes): void; focusRef?: Ref<HTMLDivElement> }) {
  const { block } = props;
  const what = block.practice_id ? 'Minutes done' : 'Time left';
  return (
    <div
      ref={props.focusRef}
      className="missslider"
      role="group"
      aria-labelledby={props.labelledBy}
      tabIndex={-1}
      onFocus={(event) => event.target === event.currentTarget && event.currentTarget.querySelector<HTMLInputElement>('input[type="range"]')?.focus()}
    >
      <EstimateSlider
        label={props.several ? `${what}: ${nameOf(block)}` : what}
        hideLabel
        value={props.value}
        onChange={(m) => props.onChange(block.practice_id ? Math.min(Math.max(5, m), workMinutes(block)) : Math.max(5, m))}
        {...(block.practice_id ? { max: workMinutes(block) } : {})}
      />
    </div>
  );
}

export function MissedSheet(props: { blocks: readonly BlockRow[]; onClose(): void }) {
  const count = props.blocks.length;
  return (
    <PromptFrame label={toAnswer(count)} onClose={props.onClose} sheet="missed">
      <MissedRows {...props} />
    </PromptFrame>
  );
}

/** Inside the sheet, so its effect runs before the sheet's own, and focus can start on a row. */
function MissedRows(props: { blocks: readonly BlockRow[]; onClose(): void }) {
  const { blocks: rows } = props;
  const { clock, layout } = useApp();
  const actions = useBlockActions();
  const land = useFocusLanding();
  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  /** The rows in the Partly step, and where Back returns to. */
  const [step, setStep] = useState<{ ids: readonly string[]; from: 'row' | 'bar' } | null>(null);
  const [minutes, setMinutes] = useState<Readonly<Record<string, Minutes>>>({});
  const headId = useId();
  const top = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const taskIds = [...new Set(rows.flatMap((b) => (b.task_id ? [b.task_id] : [])))];
  const tasks = useQuery((sql) => Promise.all(taskIds.map((id) => getRecord(sql, 'task', id))), [taskIds.join()]).data;

  const ids = rows.map((b) => b.id);
  const selected = rows.filter((b) => ticked.has(b.id));
  const stepRows = step ? rows.filter((b) => step.ids.includes(b.id)) : [];
  const stepping = stepRows.length > 0;
  const zone = clock.zone();
  const today = localDate(clock.now(), zone);
  const day = (b: BlockRow) => (localDate(b.start, zone) === today ? 'Today' : formatWeekday(localDate(b.start, zone)));
  const practice = (b: BlockRow) => (b.practice_id ? ' · practice' : '');
  const spent = (b: BlockRow) => spentLine(b, zone, clock.now());

  /** Where Partly starts: what was left before, or for a practice half its length. */
  const startOf = (b: BlockRow): Minutes => {
    if (b.practice_id) return halfOfPractice(b);
    const task = tasks?.find((t) => t?.id === b.task_id);
    return task ? partlyLeft(task, b) : workMinutes(b);
  };
  const valueOf = (b: BlockRow) => minutes[b.id] ?? startOf(b);

  const rowEl = (id: string) => [...(list.current?.querySelectorAll<HTMLElement>('[data-id]') ?? [])].find((el) => el.dataset.id === id);
  /** Once rows have left: focus the next row (at `part` in it, if given), or the one before, or the title. */
  const landAfter = (gone: readonly string[], part?: string) => {
    const at = ids.findIndex((id) => gone.includes(id));
    const next = ids.slice(at).find((id) => !gone.includes(id)) ?? ids.slice(0, at).filter((id) => !gone.includes(id)).at(-1);
    land(() => {
      const row = next ? rowEl(next) : undefined;
      return (part && row?.querySelector<HTMLElement>(part)) || row || title.current;
    });
  };

  const leaveSelect = () => {
    setSelecting(false);
    setTicked(new Set());
  };
  // Focus stays on its row, which both modes share, or else moves from Select to Cancel and back.
  const toggleSelect = () => {
    const row = document.activeElement?.closest<HTMLElement>('[data-id]');
    land(() => (row?.isConnected ? row : top.current?.querySelector<HTMLElement>('[data-toggle]')));
    if (selecting) leaveSelect();
    else setSelecting(true);
  };
  const tick = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // The step takes focus on its first slider, under the step's question, as main's autoFocus did (foundation 8).
  const openStep = (gone: readonly string[], from: 'row' | 'bar') => {
    setStep({ ids: gone, from });
    land(() => list.current?.querySelector<HTMLElement>('.missslider input[type="range"]') ?? title.current);
  };
  const back = () => {
    const from = step;
    setStep(null);
    setMinutes({});
    land(() => (from?.from === 'row' ? rowEl(from.ids[0]!)?.querySelector<HTMLElement>('[data-answer="partly"]') : list.current?.parentElement?.querySelector<HTMLElement>('.missbar [data-answer="partly"]')));
  };

  const answerRow = (b: BlockRow, choice: Choice, part?: string) => {
    if (actions.pending) return;
    if (choice === 'partly') return openStep([b.id], 'row');
    landAfter([b.id], part);
    void actions.answerAll([{ blockId: b.id, answer: answerFor(b, choice, 0) }], (freed) => saidOf(b, choice, 0, freed));
  };
  const answerSelected = (choice: Choice) => {
    if (actions.pending || selected.length === 0) return;
    if (choice === 'partly') return openStep(selected.map((b) => b.id), 'bar');
    const answering = selected;
    landAfter(answering.map((b) => b.id));
    void actions
      .answerAll(
        answering.map((b) => ({ blockId: b.id, answer: answerFor(b, choice, 0) })),
        (freed) => answeredMany(answering.length, freed),
      )
      .then((saved) => saved && leaveSelect());
  };
  const save = () => {
    if (actions.pending) return;
    const answering = stepRows;
    const only = answering.length === 1 ? answering[0] : undefined;
    landAfter(answering.map((b) => b.id));
    void actions
      .answerAll(
        answering.map((b) => ({ blockId: b.id, answer: answerFor(b, 'partly', valueOf(b)) })),
        (freed) => (only ? saidOf(only, 'partly', valueOf(only), freed) : answeredMany(answering.length, freed)),
      )
      .then((saved) => {
        if (!saved) return;
        setStep(null);
        setMinutes({});
        leaveSelect();
      });
  };

  // The keys, read before the dialog's own Esc: arrows move between rows, 1 2 3 answer, S toggles Select, Space ticks
  // and A selects all there. Esc with focus fallen to the page, as after the toast's Undo, is still Later.
  const onKey = (event: KeyboardEvent, outside: boolean) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape' && outside) {
      event.stopImmediatePropagation();
      props.onClose();
      return;
    }
    if (stepping) return;
    const active = document.activeElement as HTMLElement | null;
    const here = active?.closest<HTMLElement>('[data-id]');
    const row = here ? rows.find((b) => b.id === here.dataset.id) : undefined;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const at = row ? ids.indexOf(row.id) : key === 'ArrowDown' ? -1 : ids.length;
      const to = ids[Math.min(ids.length - 1, Math.max(0, at + (key === 'ArrowDown' ? 1 : -1)))];
      if (to) rowEl(to)?.focus();
    } else if (key === '1' || key === '2' || key === '3') {
      const choice = CHOICES[Number(key) - 1]!;
      if (selecting) answerSelected(choice);
      else if (row) answerRow(row, choice);
    } else if (key === 's') {
      toggleSelect();
    } else if (key === 'a' && selecting) {
      setTicked(new Set(ids));
    } else if (key === ' ' && selecting && row && active === here) {
      tick(row.id);
    } else {
      return;
    }
    event.preventDefault();
  };
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const dialog = top.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    // Keys pressed inside the dialog, or with focus fallen to the page, are the sheet's; anywhere else they aren't.
    // Captured, so they arrive before the dialog's own Esc.
    const listen = (event: KeyboardEvent) => {
      const active = document.activeElement;
      const outside = !active || active === document.body;
      if (outside || dialog.contains(active)) keys.current(event, outside);
    };
    document.addEventListener('keydown', listen, true);
    // On desktop, the first row takes focus, ready for the keys. On phone the dialog does, so its name is read first.
    if (layout === 'desktop') list.current?.querySelector<HTMLElement>('[data-id]')?.focus();
    return () => document.removeEventListener('keydown', listen, true);
  }, [layout]);

  // A swipe down from the sheet's top puts it away, as Later does. Moves and the release are read from the window,
  // since a finger soon leaves the strip it started on.
  const swipe = (event: ReactPointerEvent<HTMLElement>) => {
    if (layout !== 'phone' || (event.target as Element).closest('button, input, label')) return;
    const sheet = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
    if (!sheet) return;
    const from = event.clientY;
    let down = 0;
    const move = (e: PointerEvent) => {
      down = Math.max(0, e.clientY - from);
      sheet.style.transform = down ? `translateY(${down}px)` : '';
    };
    const end = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      sheet.style.transform = '';
      if (e.type === 'pointerup' && down >= SWIPE_AWAY_PX) props.onClose();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const heading = stepping
    ? stepRows.every((b) => b.practice_id)
      ? 'How much did you do?'
      : 'How much is left?'
    : toAnswer(rows.length);

  return (
    <>
      <div className="misstop" ref={top} onPointerDown={swipe}>
        {layout === 'phone' && <div className="missgrab" aria-hidden="true" />}
        <div className="misshead">
          {selecting && !stepping ? (
            <>
              <Button type="button" variant="link" onClick={() => setTicked(new Set(ids))}>
                Select all
              </Button>
              <span className="misscount" role="status">
                {selected.length} selected
              </span>
              <Button type="button" variant="link" data-toggle onClick={toggleSelect}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <h2 ref={title} id={headId} tabIndex={-1}>
                {heading}
              </h2>
              {!stepping && (
                <>
                  <span className="grow" />
                  <Button type="button" variant="link" aria-pressed="false" data-toggle onClick={toggleSelect}>
                    Select
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {!stepping && !selecting && <AnswerHeads rows={rows} />}
      <div className="misslist" ref={list}>
        {stepping ? (
          <>
            {stepRows.map((b) => (
              <div key={`step:${b.id}`} className="missstep" role="group" aria-label={nameOf(b)}>
                <div className="missname">
                  <BlockName block={{ ...b, title: nameOf(b) }} className="rowname" />
                </div>
                <Stepper block={b} value={valueOf(b)} labelledBy={headId} several={stepRows.length > 1} onChange={(m) => setMinutes((all) => ({ ...all, [b.id]: m }))} />
              </div>
            ))}
            {stepRows.length > 1 && stepRows.some((b) => !b.practice_id) && <p className="small quiet">Each starts at what was left before.</p>}
          </>
        ) : (
          rows.map((b, i) => (
            <div key={b.id} className="missrow" role="group" aria-label={nameOf(b)} data-id={b.id} tabIndex={-1}>
              {selecting ? (
                <label className="misstick">
                  <input type="checkbox" aria-label={nameOf(b)} checked={ticked.has(b.id)} onChange={() => tick(b.id)} />
                  <span className="missname grow">{nameOf(b)}</span>
                  <span className="small quiet">
                    {day(b)} {formatTime(b.start, zone)}
                    {practice(b)}
                  </span>
                </label>
              ) : (
                <>
                  <div className="misstext grow">
                    <div className="missname">
                      <BlockName block={{ ...b, title: nameOf(b) }} />
                    </div>
                    <div className="small quiet">
                      {day(b)} {formatRange(b.start, b.end, zone)}
                      {practice(b)}
                    </div>
                    {spent(b) && <div className="small quiet">{spent(b)}</div>}
                  </div>
                  <AnswerButtons block={b} filled={i === 0} disabled={actions.pending} onAnswer={(c) => answerRow(b, c, `[data-answer="${c}"]`)} />
                </>
              )}
            </div>
          ))
        )}
      </div>

      <div className="missbar">
        {stepping ? (
          <>
            <Button key="back" type="button" onClick={back}>
              Back
            </Button>
            <Button key="save" type="button" variant="primary" className="grow" disabled={actions.pending} onClick={save}>
              {stepRows.length > 1 ? `Save ${stepRows.length} answers` : 'Save'}
            </Button>
          </>
        ) : selecting ? (
          <>
            {selected.some((b) => b.practice_id) && <p key="note" className="small quiet missnote">For a practice, Done counts as Did it.</p>}
            {CHOICES.map((c) => (
              <Button
                key={c}
                type="button"
                className="grow"
                data-answer={c}
                disabled={selected.length === 0 || actions.pending}
                onClick={() => answerSelected(c)}
              >
                <Icon name={c === 'not' ? 'not-done' : c} size={16} />
                {WORDS.task[c]}
              </Button>
            ))}
          </>
        ) : (
          <Button key="later" type="button" variant="link" className="misslater" onClick={props.onClose}>
            Later
          </Button>
        )}
      </div>
    </>
  );
}

/**
 * A row's answers (ts-02 A1): compact buttons, each its icon and its word, on a line under the row's name, named word
 * first with the block ('Done: Write the report'). The top row's Done is the sheet's one filled button.
 */
export function AnswerButtons(props: { block: BlockRow; filled: boolean; disabled: boolean; onAnswer(choice: Choice): void }) {
  const { block } = props;
  const words = WORDS[block.practice_id ? 'practice' : 'task'];
  return (
    <div className="missanswers">
      {CHOICES.map((c) => (
        <Button
          key={c}
          variant="icon"
          filled={props.filled && c === 'done'}
          className="missround"
          type="button"
          data-answer={c}
          icon={c === 'not' ? 'not-done' : c}
          label={`${words[c]}: ${nameOf(block)}`}
          disabled={props.disabled}
          onClick={() => props.onAnswer(c)}
        >
          {/* Shown only at the large text sizes, where the column heads go (ts-02 A2). */}
          <span className="missword">{words[c]}</span>
        </Button>
      ))}
    </div>
  );
}

/** The heads over the answers' columns: a practice's words when every row is a practice. Said by each button instead. */
function AnswerHeads(props: { rows: readonly BlockRow[] }) {
  const words = WORDS[props.rows.every((b) => b.practice_id) ? 'practice' : 'task'];
  return (
    <div className="misscols small quiet" aria-hidden="true">
      <div>
        {CHOICES.map((c) => (
          <span key={c}>{words[c]}</span>
        ))}
      </div>
    </div>
  );
}
