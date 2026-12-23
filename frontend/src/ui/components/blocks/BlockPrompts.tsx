// The questions a block asks as it happens: "Have you started?" and the end-of-block prompt, whose answers are Done, Partly
// or Not done for work and Did it, Some or Skipped for a practice, with the time for Partly and Some. Several blocks to
// answer share one sheet, MissedSheet. On desktop these are rows of the Needs you strip at the top of Today, Week and Done;
// on phone they're sheets. A sheet takes focus, and gives it back when it closes.
// A question in the strip isn't modal: one that opens by itself is announced and leaves focus where it is; one the person
// asked for, from Answer, a notification or Partly, takes focus.
// One that opens while you're typing or in another dialog waits until you're done. The block's name opens its
// popup, its task's or practice's, as it does anywhere a block is named.

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { halfOfPractice, isPaused, partlyLeft, spentLine, timeLeftMs, workMinutes } from '../../../core/blocks';
import type { BlockAnswer } from '../../../core/blocks';
import { formatMinutes, formatTime, instantMs, localDate } from '../../../core/dates';
import { minutesSaid } from '../../../core/dayWords';
import type { BlockRow } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import { useOverlay } from '../../app/nav';
import { STILL_GOING_MIN } from '../../app/reminders';
import { useApp, useQuery } from '../../app/store';
import { EST_STEPS } from '../EstimateSlider';
import { Sheet } from '../Sheet';
import { BlockName } from './BlockName';
import { answerFor } from './MissedSheet';
import { useBlockActions } from './useBlockActions';
import { AnswerButtons, Stepper } from '../ds/Answers';
import { ActionBar } from '../ds/Bars';
import { Button } from '../ds/Button';

/** The most time left the Stepper sets, as an estimate's. */
const MAX_LEFT_MIN = EST_STEPS.at(-1)!;

/**
 * On desktop, block questions are rows of the Needs you strip at the top of Today, Week and Done (ds AnswerStrip): a group
 * named by its question. One that arrives by itself is said once, whichever page shows it, and leaves focus where it is;
 * one the person asked for takes focus. Esc puts it away.
 */
export const InStrip = createContext<{ key: string; said: Set<string> } | null>(null);

function StripPrompt(props: { label: string; said?: string; asked?: boolean; onClose(): void; children: ReactNode }) {
  const strip = useContext(InStrip);
  const ref = useRef<HTMLDivElement>(null);
  // Asked for, it takes focus, and gives it back to what had it if it goes while holding focus, as Esc does.
  useLayoutEffect(() => {
    if (!props.asked) return;
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const row = ref.current;
    row?.focus();
    return () => {
      if (from?.isConnected && row?.contains(document.activeElement)) from.focus();
    };
  }, [props.asked]);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!strip || strip.said.has(strip.key)) return;
    strip.said.add(strip.key);
    setSaid(props.said ?? props.label);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <div
        ref={ref}
        className="striprow askq stack8"
        role="group"
        aria-label={props.label}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !ref.current?.contains(e.target as Node)) return;
          e.stopPropagation();
          props.onClose();
        }}
      >
        {props.children}
      </div>
      {!props.asked && (
        <div className="sr" role="status">
          {said}
        </div>
      )}
    </>
  );
}

/** Someone typing, or working in another dialog, whose keys a prompt opening on its own, or Today's P, would take. */
export const busy = () =>
  !!document.querySelector('[data-layer]') ||
  !!document.activeElement?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"]');

/** How often a prompt waiting while you're busy looks again. */
const BUSY_CHECK_MS = 250;

/**
 * Whether the question `key` may show: once you're no longer busy, looking again at each render and every BUSY_CHECK_MS
 * while it waits. Once it may, it stays.
 */
export function useWaited(key: string | null): boolean {
  const [ready, setReady] = useState<string | null>(null);
  // Read only to render again when Capture or Process closes, which renders nothing else here.
  useOverlay();
  // After commit, so a prompt this one replaces has already gone. Closing a block's popup renders nothing here, so it
  // also looks again on a timer while it waits.
  useEffect(() => {
    if (key === null || ready === key) return;
    if (!busy()) {
      setReady(key);
      return;
    }
    const timer = setInterval(() => {
      if (!busy()) setReady(key);
    }, BUSY_CHECK_MS);
    return () => clearInterval(timer);
  });
  return key !== null && ready === key;
}

/**
 * A question: a row of the Needs you strip on desktop, a sheet on phone, or with `sheet` a sheet on both, with that
 * class. It waits while you're busy. `asked` is for one the person asked for, which takes focus on desktop; one that
 * opens by itself says `said`, or its label, instead.
 */
export function PromptFrame(props: { label: string; said?: string; asked?: boolean; onClose(): void; tall?: boolean; sheet?: string; children: ReactNode }) {
  const { layout } = useApp();
  // One in the strip has waited already (usePrompts.tsx).
  const inStrip = layout !== 'phone' && !props.sheet;
  const waited = useWaited(inStrip ? null : 'ask');
  if (inStrip) return <StripPrompt {...props} />;
  if (!waited) return null;
  return (
    <Sheet label={props.label} onClose={props.onClose} {...(props.tall ? { tall: true } : {})} {...(props.sheet ? { className: props.sheet } : {})}>
      {props.children}
    </Sheet>
  );
}

function useTask(block: BlockRow) {
  return useQuery((sql) => (block.task_id ? getRecord(sql, 'task', block.task_id) : Promise.resolve(undefined)), [block.task_id]).data;
}

function Heading(props: { over: ReactNode; title: ReactNode }) {
  const { layout } = useApp();
  return (
    <div>
      <div className="small quiet">{props.over}</div>
      {layout === 'phone' ? <h2>{props.title}</h2> : <div className="strong">{props.title}</div>}
    </div>
  );
}

/**
 * How much is left, for Partly, or how much got done, for a practice's Some, in the one Stepper. From Stop for now, on a
 * block still going, it starts from the time worked when it was pressed, offers Not done too, and either answer ends the
 * block. Back returns to the answers it came from, or puts it away; on phone the sheet has its own way out.
 */
function AmountStep(props: { block: BlockRow; onClose(): void; onBack(): void; stop?: boolean }) {
  const { block, stop } = props;
  const { clock, layout } = useApp();
  const task = useTask(block);
  const actions = useBlockActions();
  const [set, setSet] = useState<number | null>(null);
  const [pressed] = useState(() => clock.now());
  const practice = !!block.practice_id;
  const value = set ?? (practice ? halfOfPractice(block) : task ? partlyLeft(task, block, stop ? pressed : undefined) : null);
  const answer = (said: BlockAnswer) => void (stop ? actions.stopForNow(block, said) : actions.answer(block, said)).then(props.onClose);
  const question = practice ? 'How much did you do?' : 'How much is left?';
  const word = practice ? 'worked' : 'left';
  return (
    // Asked for: from Partly or Some, Stop for now or a notification.
    <PromptFrame label={question} asked onClose={props.onClose}>
      <Heading over={<BlockName block={block} className="rowname" />} title={question} />
      {value !== null && (
        <Stepper
          label={`Time ${word}`}
          value={value}
          onChange={setSet}
          step={5}
          min={5}
          max={practice ? Math.max(5, workMinutes(block)) : MAX_LEFT_MIN}
          shown={(m) => `${formatMinutes(m)} ${word}`}
          said={(m) => `${minutesSaid(m)} ${word}`}
          less="5 minutes less"
          more="5 minutes more"
        />
      )}
      <ActionBar
        primary={
          <Button
            variant="primary"
            type="button"
            disabled={!value || actions.pending}
            aria-label={value ? `Save ${minutesSaid(value)} ${word}` : undefined}
            onClick={() => value && answer(answerFor(block, 'partly', value))}
          >
            Save
          </Button>
        }
        secondary={
          <>
            {stop && (
              <Button type="button" icon="not-done" disabled={actions.pending} onClick={() => answer({ result: 'not' })}>
                Not done
              </Button>
            )}
            {layout !== 'phone' && (
              <Button type="button" onClick={props.onBack}>
                Back
              </Button>
            )}
          </>
        }
      />
    </PromptFrame>
  );
}

/** What a block that ended says when it asks by itself. */
const ended = (block: BlockRow) => (block.title ? `Block ended: ${block.title}` : 'Block ended');

/**
 * The end-of-block prompt, its answers the one AnswerButtons: Done, Partly or Not done for work, Did it, Some or Skipped
 * for a practice. Partly and Some ask how much. onClose without an answer means "Answer later". With `stop`, from Stop for
 * now, Partly's question ends the block when answered. `asked` when the person opened it.
 */
export function EndPrompt(props: { block: BlockRow; onClose(): void; partly?: boolean; stop?: boolean; asked?: boolean }) {
  const { block } = props;
  const { clock } = useApp();
  const actions = useBlockActions();
  const [partly, setPartly] = useState(!!props.partly);
  const [back, setBack] = useState(false);
  if (partly) {
    const goBack = () => {
      if (props.partly) return props.onClose();
      setBack(true);
      setPartly(false);
    };
    return <AmountStep block={block} stop={props.stop} onClose={props.onClose} onBack={goBack} />;
  }
  const now = clock.now();
  const spent = block.practice_id ? null : spentLine(block, clock.zone(), now);
  const paused = isPaused(block);
  // Resume would stretch an earlier day's block into today, so only the day's own block offers it.
  const resumable = paused && localDate(block.start, clock.zone()) === localDate(now, clock.zone());
  return (
    <PromptFrame label="Block ended" said={ended(block)} asked={props.asked || back} onClose={props.onClose}>
      <Heading over="Block ended" title={<BlockName block={block} />} />
      {spent && <div className="small">{spent}</div>}
      <AnswerButtons
        name={block.title ?? 'Time block'}
        practice={!!block.practice_id}
        filled="done"
        onAnswer={(a) => {
          if (a === 'partly') return setPartly(true);
          if (!actions.pending) void actions.answer(block, answerFor(block, a === 'notdone' ? 'not' : a, 0)).then(props.onClose);
        }}
      />
      <div className="row">
        {block.practice_id ? null : resumable ? (
          <Button variant="quiet" type="button" disabled={actions.pending} onClick={() => void actions.resume(block).then(props.onClose)}>
            Resume, {formatMinutes(Math.round(timeLeftMs(block, now) / 60_000))} left
          </Button>
        ) : (
          // Not for one stopped when another started: it isn't still going.
          !paused &&
          !block.ended_at && (
            <Button variant="quiet" type="button" disabled={actions.pending} onClick={() => void actions.stillGoing(block).then(props.onClose)}>
              Still going, add {formatMinutes(STILL_GOING_MIN)}
            </Button>
          )
        )}
        <Button variant="quiet" type="button" onClick={props.onClose}>
          Answer later
        </Button>
      </div>
    </PromptFrame>
  );
}

/** "Have you started?", a few minutes into a block that hasn't been started. */
export function StartCheck(props: { block: BlockRow; next: BlockRow | undefined; onClose(): void }) {
  const { block, next } = props;
  const { clock } = useApp();
  const actions = useBlockActions();
  const ago = Math.max(1, Math.round((clock.now() - instantMs(block.start)) / 60_000));
  return (
    <PromptFrame label="Have you started?" said={block.title ? `Have you started ${block.title}?` : undefined} onClose={props.onClose}>
      <Heading
        over={`${formatTime(block.start, clock.zone())}, ${ago} min ago`}
        title={block.title ? <>Have you started <BlockName block={block} />?</> : 'Have you started this block?'}
      />
      <div className="row">
        <Button variant="primary" type="button" disabled={actions.pending} onClick={() => void actions.start(block).then(props.onClose)}>
          Yes, started
        </Button>
        <Button
          type="button"
          onClick={() => {
            actions.snooze(block);
            props.onClose();
          }}
        >
          Ask again in 10 minutes
        </Button>
        {next && (
          <Button variant="quiet" type="button" disabled={actions.pending} onClick={() => void actions.swap(block, next).then(props.onClose)}>
            Do next block instead
          </Button>
        )}
        <Button variant="quiet" type="button" disabled={actions.pending} onClick={() => void actions.skip(block).then(props.onClose)}>
          Skip, choose a new time later
        </Button>
      </div>
    </PromptFrame>
  );
}
