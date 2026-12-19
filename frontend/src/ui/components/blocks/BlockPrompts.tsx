// The questions a block asks as it happens: "Have you started?", the end-of-block prompt (Done, Partly with the
// time left, Not done) and a practice's time logged (All, Partly with the time done, Skipped). Several missed blocks share one sheet, MissedSheet. On desktop
// these sit in the corner over the page; on phone they're sheets. A sheet takes focus, and gives it back when it closes.
// The corner prompt isn't modal: one that opens by itself is announced and leaves focus where it is, and Tab reaches it
// after the page and goes on out of it; one the person asked for, from Review, a notification or Partly, takes focus.
// One that opens while you're typing or in another dialog waits until you're done. The block's name opens its
// popup, its task's or practice's, as it does anywhere a block is named.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { halfOfPractice, isPaused, partlyLeft, spentLine, timeLeftMs, workMinutes } from '../../../core/blocks';
import type { BlockAnswer } from '../../../core/blocks';
import { formatMinutes, instantMs, localDate } from '../../../core/dates';
import type { BlockRow } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import { useNav, useOverlay } from '../../app/nav';
import { useCornerQuiet } from '../../app/cornerQuiet';
import { STILL_GOING_MIN } from '../../app/reminders';
import { useApp, useQuery } from '../../app/store';
import { EstimateSlider } from '../EstimateSlider';
import { Sheet } from '../Sheet';
import { useDialogFocus } from '../useDialogFocus';
import { BlockName } from './BlockName';
import { useBlockActions } from './useBlockActions';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';

/** The corner card's height, written for the page's room and scroll padding at its foot (shell.css, --prompt). */
function useCornerRoom(ref: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const el = ref.current;
    const root = el?.closest<HTMLElement>('[data-layout]');
    if (!el || !root) return;
    const measure = () => root.style.setProperty('--prompt', `${el.offsetHeight}px`);
    measure();
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    sized?.observe(el);
    return () => {
      sized?.disconnect();
      root.style.removeProperty('--prompt');
    };
  }, [ref]);
}

/**
 * The corner card as its one-line pill (week-03 A), while a calendar places or moves a block, Shift days is open or a
 * flow is: "Feed the starter ended · Answer", with no filled button. Pressed, it opens the question as one asked for.
 * Arriving by itself, it's said once, politely, and focus stays where it was.
 */
function CornerPill(props: { text: string; said: string; onOpen(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useCornerRoom(ref);
  const [said, setSaid] = useState('');
  useEffect(() => setSaid(props.said), []);
  return (
    <>
      <button ref={ref} type="button" className="prompt promptpill" data-dock aria-haspopup="dialog" onClick={props.onOpen}>
        {props.text}
      </button>
      <div className="sr" role="status">
        {said}
      </div>
    </>
  );
}

function DesktopPrompt(props: { label: string; said?: string; asked?: boolean; fromPill?: boolean; onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose, { modal: false, focus: !!props.asked });
  // Opened from its pill: once answered and gone, focus goes to the page's title rather than being lost.
  const fromPill = !!props.fromPill;
  useEffect(() => {
    if (!fromPill) return;
    const card = ref.current;
    return () => {
      const active = document.activeElement;
      if (active && active !== document.body && !card?.contains(active)) return;
      const title = document.querySelector<HTMLElement>('.pane:not([aria-hidden="true"]) h1');
      if (!title) return;
      title.tabIndex = -1;
      title.focus();
    };
  }, [fromPill, ref]);
  // The corner card sits over the page, so the page gets room at its foot as tall as the card: scrolled to the end,
  // nothing is left under it, such as an Inbox row's button or the timeline's times (shell.css, --prompt).
  useCornerRoom(ref);
  // Filled once the empty region is in the page, so screen readers hear the change.
  const [said, setSaid] = useState('');
  useEffect(() => setSaid(props.said ?? props.label), []);
  return (
    <>
      <div ref={ref} className="prompt stack" role="dialog" aria-label={props.label} tabIndex={-1} data-dock>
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
 * The corner panel on desktop, a sheet on phone, or with `sheet` a sheet on both, with that class. It waits while you're
 * busy, looking again each time it re-renders and every BUSY_CHECK_MS while it waits. `asked` is for one the person
 * asked for, which takes focus on desktop; one that opens by itself says `said`, or its label, instead.
 */
export function PromptFrame(props: {
  label: string;
  said?: string;
  /** Its one line as the corner's pill: "Feed the starter ended · Answer". */
  brief?: string;
  asked?: boolean;
  onClose(): void;
  tall?: boolean;
  sheet?: string;
  children: ReactNode;
}) {
  const { layout } = useApp();
  const [ready, setReady] = useState(false);
  // While a calendar places or moves a block, Shift days is open or a flow is, the corner card is its pill.
  const quiet = useCornerQuiet() || !!useNav().flow;
  const [opened, setOpened] = useState(false);
  // Read only to render again when Capture or Process closes, which renders nothing else here.
  useOverlay();
  // After commit, so a prompt this one replaces has already gone. Closing a block's popup renders nothing here, so it
  // also looks again on a timer while it waits.
  useEffect(() => {
    if (ready) return;
    if (!busy()) {
      setReady(true);
      return;
    }
    const timer = setInterval(() => {
      if (!busy()) setReady(true);
    }, BUSY_CHECK_MS);
    return () => clearInterval(timer);
  });
  if (!ready) return null;
  if (layout === 'phone' || props.sheet) {
    return (
      <Sheet label={props.label} onClose={props.onClose} {...(props.tall ? { tall: true } : {})} {...(props.sheet ? { className: props.sheet } : {})}>
        {props.children}
      </Sheet>
    );
  }
  if (quiet && !opened && !props.asked) return <CornerPill text={props.brief ?? props.label} said={props.said ?? props.label} onOpen={() => setOpened(true)} />;
  return <DesktopPrompt {...props} asked={props.asked || opened} fromPill={opened} />;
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
 * How much is left, for Partly. From Stop for now, on a block still going, it starts from the time spent when it was
 * pressed, offers Not done too, and either answer ends the block.
 */
function PartlyStep(props: { block: BlockRow; onClose(): void; stop?: boolean }) {
  const { block, stop } = props;
  const { clock } = useApp();
  const task = useTask(block);
  const actions = useBlockActions();
  const [left, setLeft] = useState<number | null>(null);
  const [pressed] = useState(() => clock.now());
  const value = left ?? (task ? partlyLeft(task, block, stop ? pressed : undefined) : null);
  const answer = (said: BlockAnswer) => void (stop ? actions.stopForNow(block, said) : actions.answer(block, said)).then(props.onClose);
  return (
    // Asked for: from Partly, Stop for now or a notification.
    <PromptFrame label="How much is left?" asked onClose={props.onClose}>
      <Heading over={<BlockName block={block} className="rowname" />} title="How much is left?" />
      <EstimateSlider label="Time left" value={value} noneLabel="Choose a time" onChange={setLeft} />
      <div className="row">
        <Button variant="primary" type="button" disabled={!value || actions.pending} onClick={() => answer({ result: 'partly', remaining_min: value })}>
          Save
        </Button>
        {stop && (
          <Button type="button" disabled={actions.pending} onClick={() => answer({ result: 'not' })}>
            <Icon name="not-done" size={16} />
            Not done
          </Button>
        )}
      </div>
    </PromptFrame>
  );
}

/** What a block that ended says when it asks by itself. */
const ended = (block: BlockRow) => (block.title ? `Block ended: ${block.title}` : 'Block ended');

/** A practice's three answers, as the missed blocks sheet and the notification give them; Partly then asks how much. */
function PracticeLog(props: { block: BlockRow; asked?: boolean; onClose(): void }) {
  const { block } = props;
  const actions = useBlockActions();
  const id = useId();
  const length = Math.max(5, workMinutes(block));
  const [minutes, setMinutes] = useState<number | null>(null);
  const answer = (logged: number) =>
    void actions.answer(block, logged ? { result: 'done', logged_min: logged } : { result: 'not', logged_min: 0 }).then(props.onClose);
  return (
    <PromptFrame label="Block ended" said={ended(block)} brief={`${block.title ?? 'Block'} ended · Answer`} asked={props.asked} onClose={props.onClose}>
      <Heading over="Block ended" title={<BlockName block={block} />} />
      {minutes !== null && (
        <div className="stack8">
          <div className="between">
            <label className="small quiet" htmlFor={id}>
              How much did you do?
            </label>
            <span className="strong">{formatMinutes(minutes)}</span>
          </div>
          <input
            id={id}
            className="logrange"
            type="range"
            // Partly replaces itself with this, so focus goes where the next move is.
            autoFocus
            min={5}
            max={length}
            step={5}
            value={minutes}
            aria-valuetext={formatMinutes(minutes)}
            onChange={(event) => setMinutes(Number(event.target.value))}
          />
        </div>
      )}
      <div className="row">
        {minutes === null ? (
          <>
            <Button variant="primary" type="button" disabled={actions.pending} onClick={() => answer(length)}>
              All {formatMinutes(length)}
            </Button>
            <Button type="button" onClick={() => setMinutes(Math.min(length, halfOfPractice(block)))}>
              Partly
            </Button>
          </>
        ) : (
          <Button variant="primary" type="button" disabled={actions.pending} onClick={() => answer(minutes)}>
            Log {formatMinutes(minutes)}
          </Button>
        )}
        <Button type="button" disabled={actions.pending} onClick={() => answer(0)}>
          Skipped
        </Button>
      </div>
    </PromptFrame>
  );
}

/**
 * The end-of-block prompt. Work asks Done, Partly or Not done, each after its icon as the missed blocks sheet draws it,
 * with Partly setting the time left; a practice logs how much was done. onClose without an answer means "Answer later".
 * With `stop`, from Stop for now, Partly's question ends the block when answered. `asked` when the person opened it.
 */
export function EndPrompt(props: { block: BlockRow; onClose(): void; partly?: boolean; stop?: boolean; asked?: boolean }) {
  const { block } = props;
  const { clock } = useApp();
  const actions = useBlockActions();
  const [partly, setPartly] = useState(!!props.partly);
  if (block.practice_id) return <PracticeLog block={block} asked={props.asked} onClose={props.onClose} />;
  if (partly) return <PartlyStep block={block} stop={props.stop} onClose={props.onClose} />;
  const answer = (result: 'done' | 'not') => void actions.answer(block, { result }).then(props.onClose);
  const now = clock.now();
  const spent = spentLine(block, clock.zone(), now);
  const paused = isPaused(block);
  // Resume would stretch an earlier day's block into today, so only the day's own block offers it.
  const resumable = paused && localDate(block.start, clock.zone()) === localDate(now, clock.zone());
  return (
    <PromptFrame label="Block ended" said={ended(block)} brief={`${block.title ?? 'Block'} ended · Answer`} asked={props.asked} onClose={props.onClose}>
      <Heading over="Block ended" title={<BlockName block={block} />} />
      {spent && <div className="small">{spent}</div>}
      <div className="stack8">
        <div className="row">
          <Button variant="primary" type="button" disabled={actions.pending} onClick={() => answer('done')}>
            <Icon name="done" size={16} />
            Done
          </Button>
          <Button type="button" onClick={() => setPartly(true)}>
            <Icon name="partly" size={16} />
            Partly
          </Button>
          <Button type="button" disabled={actions.pending} onClick={() => answer('not')}>
            <Icon name="not-done" size={16} />
            Not done
          </Button>
        </div>
        <div className="row">
          {resumable ? (
            <Button variant="link" className="small" type="button" disabled={actions.pending} onClick={() => void actions.resume(block).then(props.onClose)}>
              Resume, {formatMinutes(Math.round(timeLeftMs(block, now) / 60_000))} left
            </Button>
          ) : (
            // Not for one stopped when another started: it isn't still going.
            !paused &&
            !block.ended_at && (
              <Button variant="link" className="small" type="button" disabled={actions.pending} onClick={() => void actions.stillGoing(block).then(props.onClose)}>
                Still going, add {formatMinutes(STILL_GOING_MIN)}
              </Button>
            )
          )}
          <Button variant="link" className="small" type="button" onClick={props.onClose}>
            Answer later
          </Button>
        </div>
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
    <PromptFrame label="Have you started?" said={block.title ? `Have you started ${block.title}?` : undefined} brief={`${block.title ?? 'Block'} started · Answer`} onClose={props.onClose}>
      <Heading over={`Started ${ago} ${ago === 1 ? 'minute' : 'minutes'} ago`} title={block.title ? <>Have you started <BlockName block={block} />?</> : 'Have you started this block?'} />
      <div className="stack8">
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
        </div>
        <div className="row">
          {next && (
            <Button variant="link" className="small" type="button" disabled={actions.pending} onClick={() => void actions.swap(block, next).then(props.onClose)}>
              Do next block instead
            </Button>
          )}
          <Button variant="link" className="small" type="button" disabled={actions.pending} onClick={() => void actions.skip(block).then(props.onClose)}>
            Skip, choose a new time later
          </Button>
        </div>
      </div>
    </PromptFrame>
  );
}
