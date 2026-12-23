// The blocks to answer sheet: every block that ended unanswered, today's practices among them, oldest first. Each row
// answers itself with compact buttons that say their word beside their icon on a line under its name, Done, Partly or
// Not done (Did it, Some or Skipped for a practice), or, with several, Select mode answers them at once. The top row's
// Done is filled, as the end-of-block prompt's is, for the block answered first. Partly or Some asks for the minutes
// inside the sheet, with a Stepper. Every answer saves at once with one Undo, and nothing is answered that you didn't
// press. On phone it's a sheet over the lower part of the screen, full height at the largest text; on desktop, a small
// dialog in the middle of the window. Closed (Close, Esc, a swipe down), it waits for Today's Answer row.

import { useEffect, useRef, useState } from 'react';
import type { Ref } from 'react';
import { halfOfPractice, partlyLeft, spentLine, workMinutes } from '../../../core/blocks';
import type { BlockAnswer } from '../../../core/blocks';
import { formatMinutes, formatTime, formatWeekday, localDate, spokenMinutes } from '../../../core/dates';
import { toAnswer } from '../../../core/words';
import type { BlockRow } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import type { Minutes } from '../../../core/types';
import { useApp, useQuery } from '../../app/store';
import { EST_STEPS } from '../EstimateSlider';
import { Sheet } from '../Sheet';
import { useFocusLanding } from '../useFocusLanding';
import { BlockName } from './BlockName';
import { useAskable } from './BlockPrompts';
import { formatRange } from './describe';
import { useBlockActions } from './useBlockActions';
import './missed.css';
import { Button } from '../ds/Button';
import { answeredCount, answeredWords } from './answerWords';
import { ActionBar } from '../ds/ActionBar';
import { Stepper } from '../ds/Parts';

type Choice = BlockAnswer['result'];
export const CHOICES: readonly Choice[] = ['done', 'partly', 'not'];

/** What the three answers are called, for work and for a practice. */
export const WORDS: Record<'task' | 'practice', Record<Choice, string>> = {
  task: { done: 'Done', partly: 'Partly', not: 'Not done' },
  practice: { done: 'Did it', partly: 'Some', not: 'Skipped' },
};

const nameOf = (b: BlockRow) => b.title ?? 'Time block';

/** Time left moves through the estimate's steps; a practice's minutes done move in 5s up to its length. */
function stepsFor(b: BlockRow): readonly Minutes[] {
  if (!b.practice_id) return EST_STEPS.filter((m) => m > 0);
  return Array.from({ length: Math.max(1, Math.floor(workMinutes(b) / 5)) }, (_, i) => (i + 1) * 5);
}

export function answerFor(b: BlockRow, choice: Choice, minutes: Minutes): BlockAnswer {
  if (b.practice_id) {
    if (choice === 'not') return { result: 'not', logged_min: 0 };
    return { result: 'done', logged_min: choice === 'done' ? workMinutes(b) : minutes };
  }
  return choice === 'partly' ? { result: 'partly', remaining_min: minutes } : { result: choice };
}

/** A block's minutes, left or worked, in the one Stepper. */
export function BlockStepper(props: { block: BlockRow; value: Minutes; labelledBy?: string; focusRef?: Ref<HTMLDivElement>; onChange(minutes: Minutes): void }) {
  const { block, value, onChange } = props;
  const what = block.practice_id ? 'worked' : 'left';
  return (
    <Stepper
      ref={props.focusRef}
      {...(props.labelledBy ? { labelledBy: props.labelledBy } : { label: `Time ${what}: ${nameOf(block)}` })}
      value={value}
      steps={stepsFor(block)}
      onChange={onChange}
      shown={(m) => `${formatMinutes(m)} ${what}`}
      said={(m) => `${spokenMinutes(m)} ${what}`}
      less={`Less time ${what}`}
      more={`More time ${what}`}
      row={nameOf(block)}
    />
  );
}

export function MissedSheet(props: { blocks: readonly BlockRow[]; onClose(): void }) {
  return useAskable() ? <MissedRows {...props} /> : null;
}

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
  const list = useRef<HTMLDivElement>(null);
  const dialog = () => list.current?.closest<HTMLElement>('[role="dialog"]') ?? null;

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
      return (part && row?.querySelector<HTMLElement>(part)) || row || dialog();
    });
  };

  const leaveSelect = () => {
    setSelecting(false);
    setTicked(new Set());
  };
  // Focus stays on its row, which both modes share, or else moves from Select to Cancel and back.
  const toggleSelect = () => {
    const row = document.activeElement?.closest<HTMLElement>('[data-id]');
    land(() => (row?.isConnected ? row : dialog()?.querySelector<HTMLElement>('[data-toggle]')));
    if (selecting) leaveSelect();
    else setSelecting(true);
  };
  const tick = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // The step takes focus on its first stepper, named by the step's question, as main's autoFocus did.
  const openStep = (gone: readonly string[], from: 'row' | 'bar') => {
    setStep({ ids: gone, from });
    land(() => list.current?.querySelector<HTMLElement>('.stepper') ?? dialog());
  };
  const back = () => {
    const from = step;
    setStep(null);
    setMinutes({});
    land(() => (from?.from === 'row' ? rowEl(from.ids[0]!)?.querySelector<HTMLElement>('[data-answer="partly"]') : dialog()?.querySelector<HTMLElement>('.missbar [data-answer="partly"]')));
  };

  const answerRow = (b: BlockRow, choice: Choice, part?: string) => {
    if (actions.pending) return;
    if (choice === 'partly') return openStep([b.id], 'row');
    landAfter([b.id], part);
    void actions.answerAll([{ blockId: b.id, answer: answerFor(b, choice, 0) }], (later) => answeredWords(b, answerFor(b, choice, 0), later));
  };
  const answerSelected = (choice: Choice) => {
    if (actions.pending || selected.length === 0) return;
    if (choice === 'partly') return openStep(selected.map((b) => b.id), 'bar');
    const answering = selected;
    landAfter(answering.map((b) => b.id));
    void actions
      .answerAll(
        answering.map((b) => ({ blockId: b.id, answer: answerFor(b, choice, 0) })),
        (later) => answeredCount(answering.length, later),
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
        (later) => (only ? answeredWords(only, answerFor(only, 'partly', valueOf(only)), later) : answeredCount(answering.length, later)),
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
    const sheet = list.current?.closest<HTMLElement>('[role="dialog"]');
    if (!sheet) return;
    // Keys pressed inside the dialog, or with focus fallen to the page, are the sheet's; anywhere else they aren't.
    // Captured, so they arrive before the dialog's own Esc.
    const listen = (event: KeyboardEvent) => {
      const active = document.activeElement;
      const outside = !active || active === document.body;
      if (outside || sheet.contains(active)) keys.current(event, outside);
    };
    document.addEventListener('keydown', listen, true);
    // On desktop, the first row takes focus, ready for the keys. On phone the dialog does, so its name is read first.
    if (layout === 'desktop') list.current?.querySelector<HTMLElement>('[data-id]')?.focus();
    return () => document.removeEventListener('keydown', listen, true);
  }, [layout]);

  const heading = stepping
    ? stepRows.every((b) => b.practice_id)
      ? 'How much did you do?'
      : 'How much is left?'
    : toAnswer(rows.length);

  const footer = stepping ? (
    <ActionBar
      primary={
        <Button type="button" variant="primary" pending={actions.pending} onClick={save}>
          {stepRows.length > 1 ? `Save ${stepRows.length} answers` : 'Save'}
        </Button>
      }
    >
      <Button type="button" onClick={back}>
        Back
      </Button>
    </ActionBar>
  ) : (
    selecting && (
      <>
        {selected.some((b) => b.practice_id) && <p className="small quiet">For a practice, Done counts as Did it.</p>}
        <div className="btnrow missbar">
          {CHOICES.map((c) => (
            <Button
              key={c}
              variant={c === 'done' ? 'primary' : 'secondary'}
              type="button"
              data-answer={c}
              icon={c === 'not' ? 'not-done' : c}
              disabled={selected.length === 0}
              pending={actions.pending}
              onClick={() => answerSelected(c)}
            >
              {WORDS.task[c]}
            </Button>
          ))}
        </div>
      </>
    )
  );

  return (
    <Sheet title={heading} onClose={props.onClose} className="missed" footer={footer || undefined}>
      {!stepping && (rows.length > 1 || selecting) && (
        <div className="row misstools">
          {selecting ? (
            <>
              <Button type="button" variant="quiet" size="compact" onClick={() => setTicked(new Set(ids))}>
                Select all
              </Button>
              <span className="small quiet grow" role="status">
                {selected.length} selected
              </span>
              <Button type="button" variant="quiet" size="compact" data-toggle onClick={toggleSelect}>
                Cancel
              </Button>
            </>
          ) : (
            <Button type="button" variant="quiet" size="compact" aria-pressed="false" data-toggle onClick={toggleSelect}>
              Select
            </Button>
          )}
        </div>
      )}
      <div className="misslist" ref={list}>
        {stepping ? (
          <>
            {stepRows.map((b) => (
              <div key={`step:${b.id}`} className="missstep" role="group" aria-label={nameOf(b)}>
                <div className="missname">
                  <BlockName block={{ ...b, title: nameOf(b) }} className="rowname" />
                </div>
                <BlockStepper block={b} value={valueOf(b)} onChange={(m) => setMinutes((all) => ({ ...all, [b.id]: m }))} />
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
                  <AnswerButtons block={b} filled={i === 0} pending={actions.pending} onAnswer={(c) => answerRow(b, c, `[data-answer="${c}"]`)} />
                </>
              )}
            </div>
          ))
        )}
      </div>
    </Sheet>
  );
}

/**
 * A row's answers : compact buttons, each its icon and its word, on a line under the row's name, named word
 * first with the block ('Done: Write the report'). The top row's Done is the sheet's one filled button.
 */
export function AnswerButtons(props: { block: BlockRow; filled: boolean; pending: boolean; onAnswer(choice: Choice): void }) {
  const { block } = props;
  const words = WORDS[block.practice_id ? 'practice' : 'task'];
  return (
    <div className="missanswers">
      {CHOICES.map((c) => (
        <Button
          key={c}
          variant={props.filled && c === 'done' ? 'primary' : 'secondary'}
          size="compact"
          type="button"
          data-answer={c}
          icon={c === 'not' ? 'not-done' : c}
          aria-label={`${words[c]}: ${nameOf(block)}`}
          pending={props.pending}
          onClick={() => props.onAnswer(c)}
        >
          {words[c]}
        </Button>
      ))}
    </div>
  );
}
