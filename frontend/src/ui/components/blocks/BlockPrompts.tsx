// The questions a block asks as it happens: "Have you started?", the end-of-block prompt (Done, Partly with the
// time left, Not done) and a practice's time logged (All, Partly with the time done, Skipped). Several missed blocks share one sheet, MissedSheet. On desktop
// Today asks in its Now card, and the other screens in the corner over the page, where a question shrinks to a line while
// something's being placed; on phone they're sheets. Inside a flow one that opens by itself waits until the flow closes. A sheet takes focus, and gives it back when it closes.
// The corner prompt isn't modal: one that opens by itself is announced and leaves focus where it is, and Tab reaches it
// after the page and goes on out of it; one the person asked for, from Review, a notification or Partly, takes focus.
// One that opens while you're typing or in another dialog waits until you're done. The block's name opens its
// popup, its task's or practice's, as it does anywhere a block is named.

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { halfOfPractice, isPaused, partlyLeft, spentLine, timeLeftMs } from '../../../core/blocks';
import type { BlockAnswer } from '../../../core/blocks';
import { formatMinutes, formatTime, instantMs, localDate, spokenMinutes } from '../../../core/dates';
import type { BlockRow } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import { useCornerHeld, useInFlow } from '../../app/corner';
import { useOverlay } from '../../app/nav';
import { STILL_GOING_MIN } from '../../app/reminders';
import { useApp, useQuery } from '../../app/store';
import { Sheet } from '../Sheet';
import { useDialogFocus } from '../useDialogFocus';
import { BlockName } from './BlockName';
import { answerFor, BlockStepper, CHOICES, WORDS } from './MissedSheet';
import { useBlockActions } from './useBlockActions';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';

/**
 * Where a block's question is asked on desktop. `own`: in Today's Now card, about its block, in place of its buttons.
 * `above`: in the Now card too, over what it shows, about a block that has ended. Otherwise in the corner. `key` names the
 * asking, and `said` holds those already said, so a question that moves from the corner to the card isn't said again.
 */
export interface Asking {
  place: 'own' | 'above' | 'corner';
  key: string;
  said: Set<string>;
}
export const AskingContext = createContext<Asking | null>(null);

/** What a question that opened by itself says, once, as a polite status. */
function Said(props: { words: string }) {
  const asking = useContext(AskingContext);
  // Filled once the empty region is in the page, so screen readers hear the change.
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (asking?.said.has(asking.key)) return;
    asking?.said.add(asking.key);
    setSaid(props.words);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="sr" role="status">
      {said}
    </div>
  );
}

/**
 * The corner card or its pill sits over the page, so the page gets room at its foot as tall as it is: scrolled to the end,
 * nothing is left under it, such as an Inbox row's button or the timeline's times, and a block that takes focus stops
 * clear of it (shell.css, --prompt).
 */
function useCornerRoom(ref: RefObject<HTMLElement | null>) {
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

function DesktopPrompt(props: { label: string; asked?: boolean; onClose(): void; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose, { modal: false, focus: !!props.asked });
  useCornerRoom(ref);
  return (
    <div ref={ref} className="prompt askq stack" role="dialog" aria-label={props.label} tabIndex={-1} data-corner data-dock>
      {props.children}
    </div>
  );
}

/** The corner question as one line, while its card would cover the work under way. A press opens it. */
export function CornerPill(props: { name?: string | null; words: string; onOpen(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useCornerRoom(ref);
  const { name, words } = props;
  return (
    <button ref={ref} className="promptpill" type="button" aria-label={`${name ? `${name} ` : ''}${words}, Answer`} data-corner data-dock onClick={props.onOpen}>
      {name && <span className="pillname">{name}</span>}
      {name && ' '}
      <span>{words} ·</span>{' '}
      <span className="pillact">Answer</span>
    </button>
  );
}

/** Several blocks to answer, as one line while their sheet would cover the work under way. */
export function SheetPill(props: { words: string; onOpen(): void }) {
  if (!useWaited('ask')) return null;
  return (
    <>
      <CornerPill {...props} />
      <Said words={props.words} />
    </>
  );
}

/**
 * A question in the Now card. It takes focus, on its heading and never on an answer, when it was asked for, or when it
 * took the place of a button that had focus. Gone with focus inside, focus goes back to the button that asked it, if it's
 * still there, else to the card's heading.
 */
function CardQuestion(props: { label: string; asked?: boolean; onClose(): void; children: ReactNode }) {
  const own = useContext(AskingContext)?.place === 'own';
  const ref = useRef<HTMLDivElement>(null);
  // Read as it first draws, while the buttons it replaces are still on the page.
  const [from] = useState(() => document.activeElement);
  const [takes] = useState(() => !!props.asked || !!document.activeElement?.closest(own ? '.nowacts, .nowask' : '.nowask'));
  useLayoutEffect(() => {
    const el = ref.current!;
    const card = el.closest('.now');
    const asker = props.asked && from?.closest('.nowacts') ? (from as HTMLElement) : null;
    if (takes) el.querySelector<HTMLElement>('[data-question]')?.focus();
    return () => {
      if (!el.contains(document.activeElement)) return;
      // Once it has gone, and unless its next step took focus.
      queueMicrotask(() => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        if (asker?.isConnected) return asker.focus();
        (card?.querySelector<HTMLElement>('h2[tabindex]') ?? card?.closest('.pane')?.querySelector<HTMLElement>('h1[tabindex]'))?.focus();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !ref.current?.contains(event.target as Node)) return;
    event.preventDefault();
    props.onClose();
  };
  return (
    <div ref={ref} className="askq nowask stack8" role="group" aria-label={props.label} onKeyDown={onKeyDown}>
      {props.children}
    </div>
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
 * A question: in Today's Now card on desktop, else in the corner, as one line while `pill` says what happened and
 * something's being placed, and after a flow rather than over it; a sheet on phone, or with `sheet` on both, with that class. It waits while
 * you're busy. `asked` is for one the person asked for, which takes focus on desktop; one that opens by itself says
 * `said`, or its label, instead.
 */
export function PromptFrame(props: {
  label: string;
  said?: string;
  asked?: boolean;
  onClose(): void;
  tall?: boolean;
  sheet?: string;
  pill?: { name?: string | null; words: string };
  children: ReactNode;
}) {
  const { layout } = useApp();
  const place = useContext(AskingContext)?.place ?? 'corner';
  const held = useCornerHeld();
  const [opened, setOpened] = useState(false);
  // One in the Now card has waited already, with the card's own buttons in its place (usePrompts.tsx).
  const inCard = place !== 'corner' && layout !== 'phone' && !props.sheet;
  const waited = useWaited(inCard ? null : 'ask');
  // One nobody asked for waits out a flow, opening once it closes.
  const inFlow = useInFlow();
  if (!inCard && (!waited || (inFlow && !props.asked))) return null;
  if (layout === 'phone' || props.sheet) {
    return (
      <Sheet label={props.label} onClose={props.onClose} {...(props.tall ? { tall: true } : {})} {...(props.sheet ? { className: props.sheet, ownTop: true } : {})}>
        {props.children}
      </Sheet>
    );
  }
  const asked = props.asked || opened;
  return (
    <>
      {inCard ? (
        <CardQuestion label={props.label} asked={props.asked} onClose={props.onClose}>
          {props.children}
        </CardQuestion>
      ) : held && !asked && props.pill ? (
        <CornerPill {...props.pill} onOpen={() => setOpened(true)} />
      ) : (
        <DesktopPrompt label={props.label} asked={asked} onClose={props.onClose}>
          {props.children}
        </DesktopPrompt>
      )}
      {!props.asked && <Said words={props.said ?? props.label} />}
    </>
  );
}

function useTask(block: BlockRow) {
  return useQuery((sql) => (block.task_id ? getRecord(sql, 'task', block.task_id) : Promise.resolve(undefined)), [block.task_id]).data;
}

/** A question's words, under what it's about, which the Now card already says when it asks about its own block. */
function Heading(props: { over: ReactNode; title: ReactNode; alone?: ReactNode }) {
  const { layout } = useApp();
  const place = useContext(AskingContext)?.place ?? 'corner';
  if (layout !== 'phone' && place !== 'corner') {
    return (
      <div>
        {place === 'above' && <div className="small quiet">{props.over}</div>}
        <h3 className="strong" data-question tabIndex={-1}>
          {(place === 'own' && props.alone) || props.title}
        </h3>
      </div>
    );
  }
  return (
    <div>
      <div className="small quiet">{props.over}</div>
      {layout === 'phone' ? <h2>{props.title}</h2> : <div className="strong">{props.title}</div>}
    </div>
  );
}

/**
 * How much is left, for Partly, or how much got done, for a practice's Some. From Stop for now, on a block still going, it
 * starts from the time worked when it was pressed, offers Not done too, and either answer ends the block. Back returns to
 * the answers it came from, or puts it away; on phone the sheet has its ×.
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
  return (
    // Asked for: from Partly or Some, Stop for now or a notification.
    <PromptFrame label={question} asked onClose={props.onClose}>
      <Heading over={<BlockName block={block} className="rowname" />} title={question} />
      {value !== null && <BlockStepper block={block} value={value} onChange={setSet} />}
      <div className="row btnrow">
        <Button
          variant="primary"
          type="button"
          disabled={!value}
          pending={actions.pending}
          aria-label={value ? `Save ${spokenMinutes(value)} ${practice ? 'worked' : 'left'}` : undefined}
          onClick={() => value && answer(answerFor(block, 'partly', value))}
        >
          Save
        </Button>
        {stop && (
          <Button type="button" pending={actions.pending} onClick={() => answer({ result: 'not' })}>
            <Icon name="not-done" size="text" />
            Not done
          </Button>
        )}
        {layout !== 'phone' && (
          <Button type="button" onClick={props.onBack}>
            Back
          </Button>
        )}
      </div>
    </PromptFrame>
  );
}

/** What a block that ended says when it asks by itself. */
const ended = (block: BlockRow) => (block.title ? `Block ended: ${block.title}` : 'Block ended');

/**
 * The end-of-block prompt. Work asks Done, Partly or Not done, a practice Did it, Some or Skipped, each after its icon as
 * the sheet of blocks to answer draws it, and Partly and Some ask how much. onClose without an answer means "Answer
 * later". With `stop`, from Stop for now, Partly's question ends the block when answered. `asked` when the person opened it.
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
  const words = WORDS[block.practice_id ? 'practice' : 'task'];
  const now = clock.now();
  const spent = block.practice_id ? null : spentLine(block, clock.zone(), now);
  const paused = isPaused(block);
  // Resume would stretch an earlier day's block into today, so only the day's own block offers it.
  const resumable = paused && localDate(block.start, clock.zone()) === localDate(now, clock.zone());
  return (
    <PromptFrame
      label="Block ended"
      said={ended(block)}
      asked={props.asked || back}
      pill={block.title ? { name: block.title, words: 'ended' } : { words: 'Block ended' }}
      onClose={props.onClose}
    >
      <Heading over="Block ended" title={<BlockName block={block} />} />
      {spent && <div className="small">{spent}</div>}
      <div className="stack8">
        <div className="row btnrow">
          {CHOICES.map((c) => (
            <Button
              key={c}
              variant={c === 'done' ? 'primary' : 'secondary'}
              type="button"
              pending={c === 'partly' ? undefined : actions.pending}
              onClick={() => (c === 'partly' ? setPartly(true) : void actions.answer(block, answerFor(block, c, 0)).then(props.onClose))}
            >
              <Icon name={c === 'not' ? 'not-done' : c} size="text" />
              {words[c]}
            </Button>
          ))}
        </div>
        <div className="row">
          {block.practice_id ? null : resumable ? (
            <Button variant="quiet" type="button" pending={actions.pending} onClick={() => void actions.resume(block).then(props.onClose)}>
              Resume, {formatMinutes(Math.round(timeLeftMs(block, now) / 60_000))} left
            </Button>
          ) : (
            // Not for one stopped when another started: it isn't still going.
            !paused &&
            !block.ended_at && (
              <Button variant="quiet" type="button" pending={actions.pending} onClick={() => void actions.stillGoing(block).then(props.onClose)}>
                Still going, add {formatMinutes(STILL_GOING_MIN)}
              </Button>
            )
          )}
          <Button variant="quiet" type="button" onClick={props.onClose}>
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
    <PromptFrame
      label="Have you started?"
      said={block.title ? `Have you started ${block.title}?` : undefined}
      pill={block.title ? { name: block.title, words: 'started?' } : { words: 'Block started?' }}
      onClose={props.onClose}
    >
      <Heading
        over={`${formatTime(block.start, clock.zone())}, ${ago} min ago`}
        title={block.title ? <>Have you started <BlockName block={block} />?</> : 'Have you started this block?'}
        alone="Have you started?"
      />
      <div className="stack8">
        <div className="row btnrow">
          <Button variant="primary" type="button" pending={actions.pending} onClick={() => void actions.start(block).then(props.onClose)}>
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
            <Button variant="quiet" type="button" pending={actions.pending} onClick={() => void actions.swap(block, next).then(props.onClose)}>
              Do next block instead
            </Button>
          )}
          <Button variant="quiet" type="button" pending={actions.pending} onClick={() => void actions.skip(block).then(props.onClose)}>
            Skip, choose a new time later
          </Button>
        </div>
      </div>
    </PromptFrame>
  );
}
