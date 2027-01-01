// The block in progress with its countdown and time-spent ring, or the next one with Start early. The ring is also
// Pause and Resume, with the sign and the word of what a press does: it stops the countdown and the ring together. On
// desktop, P does the same.
// Until Start is pressed it says where to start, when the task has a line for it.
// During a task's block the card also shows the first lines of its description, its links, which open in the browser,
// and how many photos and files it has. The block's name opens its popup: a task's, or a practice's with the block's section at
// its top.
// Once a task's block is started, it can end early either way: Mark done now, or Stop for now, which asks how much is
// left, as Partly at the end does. A practice's block has only Mark done now, which already logs just the time spent,
// and a practice has no time left to place.

import { useEffect, useRef } from 'react';
import { countLine, webAddress } from '../../../core/attachments';
import { currentBlock, isPaused, nextBlock, pauseWords, ringFill, timeLeftMs, timeSpentMs } from '../../../core/blocks';
import { formatTime, instantMs } from '../../../core/dates';
import { notesLines } from '../../../core/notes';
import { taskAttachments } from '../../../core/queries';
import type { BlockRow } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import { plural } from '../../../core/words';
import type { Layout } from '../../app/registry';
import { useProcessKeys } from '../../app/processKeys';
import { requestPrompt } from '../../app/reminders';
import { useApp, useNow, useQuery } from '../../app/store';
import { busy } from '../../components/blocks/BlockPrompts';
import { formatRange } from '../../components/blocks/describe';
import { useBlockActions } from '../../components/blocks/useBlockActions';
import { BlockName } from '../../components/blocks/BlockName';
import { StartLine } from '../../components/blocks/StartWith';
import { capText, keyshortcuts } from '../process/Keys';
import { PlanningNow } from './PlanningNow';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { InfoTip } from '../../components/ds/InfoTip';

const pad = (n: number) => String(n).padStart(2, '0');
const MINUTE_MS = 60_000;

function Countdown(props: { block: BlockRow; now: number }) {
  const left = Math.floor(timeLeftMs(props.block, props.now) / 1000);
  const h = Math.floor(left / 3600);
  const m = Math.floor(left / 60) % 60;
  return (
    <div className={`clock${isPaused(props.block) ? ' quiet' : ''}`} role="timer">
      {`${h ? `${h}:${pad(m)}` : m}:${pad(left % 60)}`}
    </div>
  );
}

/** '22 minutes', '1 hour 4 minutes', for screen readers, which read '1h 4m' letter by letter. */
export function spoken(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? plural(h, 'hour') : '', m || !h ? plural(m, 'minute') : ''].filter(Boolean).join(' ');
}

/** What a tap on the ring does: two bars to pause, a triangle to resume. */
function Sign(props: { paused: boolean }) {
  return (
    <svg className="sign" viewBox="0 0 12 12" aria-hidden="true">
      {props.paused ? <path className="play" d="M3 1.5L10.5 6L3 10.5Z" /> : <path className="bars" d="M4 2V10M8 2V10" />}
    </svg>
  );
}

const R = 27;
const C = 2 * Math.PI * R;
/** One arc on a thin track, from 12 o'clock. A round cap draws a dot at nothing spent, so there's no arc then. */
function Arc(props: { share: number }) {
  const share = Math.max(0, Math.min(1, props.share));
  return (
    <>
      <circle className="rtrack" cx="32" cy="32" r={R} />
      {share > 0 && <circle className="rfill" cx="32" cy="32" r={R} strokeDasharray={`${(share * C).toFixed(2)} ${C.toFixed(2)}`} />}
    </>
  );
}

/**
 * The ring alone, small and silent, beside the same said in words: the block in progress on the phone's Today, drawn
 * within its own times until a tap shows its actions.
 */
export function MiniRing(props: { block: BlockRow; now: number }) {
  return (
    <svg className={`miniring${isPaused(props.block) ? ' paused' : ''}`} viewBox="0 0 64 64" aria-hidden="true">
      <Arc share={ringFill(props.block, props.now)} />
    </svg>
  );
}

/**
 * Pause and Resume, as the ring of time spent, which fills toward the block's end: the sign of what a press does inside
 * it, and the word under it. It never disables while saving, which would drop its focus to the page; a press that lands
 * meanwhile finds Pause or Resume already done.
 */
export function SpentRing(props: { block: BlockRow; now: number; phone: boolean; onToggle(): void }) {
  const [keysOn] = useProcessKeys();
  const { block, now } = props;
  const paused = isPaused(block);
  const spent = Math.floor(timeSpentMs(block, now) / MINUTE_MS);
  const fill = ringFill(block, now);
  const word = paused ? 'Resume' : 'Pause';
  // The word it shows, then what the ring draws.
  const label = `${word}, ${spoken(spent)} spent, ${Math.round(fill * 100)}% of the block`;
  return (
    <button
      type="button"
      className={`spentring${paused ? ' paused' : ''}`}
      aria-label={label}
      aria-keyshortcuts={props.phone ? undefined : keyshortcuts('P', keysOn)}
      onClick={props.onToggle}
    >
      <span className="ringface">
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <Arc share={fill} />
        </svg>
        <Sign paused={paused} />
      </span>
      {word}
    </button>
  );
}

/** The label over the countdown, with the ⓘ that says what the ring means. */
function ClockLabel(props: { block: BlockRow; now: number; phone: boolean }) {
  const { block, now } = props;
  const [keysOn] = useProcessKeys();
  const paused = isPaused(block);
  const pausedFor = paused ? Math.floor((now - instantMs(block.paused_at!)) / MINUTE_MS) : 0;
  return (
    <div className="small quiet nowlabel">
      {!paused ? 'In progress, time left' : pausedFor ? `Paused for ${pauseWords(pausedFor)}` : 'Paused'}
      <InfoTip label="What the ring means" className="nowinfo" from="button">
        <div className="infokey nowkey">
          <div>
            <svg viewBox="0 0 64 64" aria-hidden="true">
              <Arc share={0.38} />
            </svg>
            Time spent, filling toward the end
          </div>
          <div>
            <Sign paused={false} />
            {props.phone ? 'Tap the ring to pause the countdown' : `Tap the ring or press ${capText('P', keysOn)} to pause the countdown`}
          </div>
          <div>
            <Sign paused />
            Resume, and the end moves later
          </div>
        </div>
      </InfoTip>
    </div>
  );
}

export function NowCard(props: { blocks: readonly BlockRow[]; layout: Layout }) {
  const { blocks, layout } = props;
  const { clock } = useApp();
  const now = useNow(1000);
  const actions = useBlockActions();
  const head = useRef<HTMLHeadingElement>(null);
  // Start, Start early and Do next block instead go once pressed, so focus moves to the card's heading, not the page.
  const thenFocus = (done: Promise<unknown>) => void done.then(() => head.current?.focus());
  const zone = clock.zone();
  const cur = currentBlock(blocks, clock);
  const next = nextBlock(blocks, clock);
  const phone = layout === 'phone';
  const taskId = cur?.task_id ?? null;
  const details = useQuery(
    async (sql) => (taskId ? { task: await getRecord(sql, 'task', taskId), attached: await taskAttachments(sql, taskId) } : null),
    [taskId],
  ).data;
  const glance = details?.task?.notes ? notesLines(details.task.notes, 2) : [];
  const links = details?.attached.filter((a) => a.kind === 'link') ?? [];
  const stored = countLine(details?.attached.filter((a) => a.kind !== 'link') ?? []);
  // The ring's tap, and P on desktop: the same action, so the same toast and take-back. P alone only once Settings turns
  // single keys on, as Process's, since speech input can type it (WCAG 2.1.4); Option or Alt with P either way.
  const [keysOn] = useProcessKeys();
  const keysAlone = useRef(keysOn);
  keysAlone.current = keysOn;
  const toggle = cur?.started_at ? () => void (isPaused(cur) ? actions.resume(cur) : actions.pause(cur)) : null;
  const latest = useRef(toggle);
  latest.current = toggle;
  useEffect(() => {
    if (phone) return;
    // Not while someone types or works in a dialog, nor with another modifier held, leaving the browser's and the Mac's
    // keys be; the ring's own ⓘ, which names the key, doesn't count. Nor while another tab or a flow is in front: Today's
    // pane stays mounted behind them, hidden. Option with P types another character on a Mac, so its code says which key
    // it was.
    const onKey = (event: KeyboardEvent) => {
      const p = event.altKey ? event.code === 'KeyP' : (event.key === 'p' || event.key === 'P') && keysAlone.current;
      if (!p || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.repeat || event.defaultPrevented || (busy() && !document.activeElement?.closest('.infotip')) || !latest.current) return;
      if (head.current?.closest('[aria-hidden="true"]')) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phone]);

  if (cur?.task_kind === 'planning') return <PlanningNow block={cur} layout={layout} />;
  if (cur) {
    const started = !!cur.started_at;
    const paused = isPaused(cur);
    const markDone = (
      <Button type="button" className={phone ? 'grow' : undefined} disabled={actions.pending} onClick={() => void actions.markDoneNow(cur, next)}>
        Mark done now
      </Button>
    );
    const stop =
      started && cur.task_id ? (
        <Button type="button" className={phone ? 'grow' : undefined} disabled={actions.pending} onClick={() => requestPrompt(cur.id, true)}>
          Stop for now
        </Button>
      ) : null;
    return (
      <section className={`now stack${started ? ' timed' : ''}`} data-tour={started ? undefined : 'today-now'} aria-label="Current block">
        <div className="small quiet">{`Now, ${formatRange(cur.start, cur.end, zone)}`}</div>
        <h2 ref={head} tabIndex={-1}>
          <BlockName block={cur} />
        </h2>
        <StartLine block={cur} />
        {glance.length > 0 && <p className="nownotes">{glance.join('\n')}</p>}
        {links.length > 0 && (
          <ul className="nowlinks">
            {links.map((a) => {
              const href = webAddress(a.url);
              return (
                <li key={a.id}>
                  <Icon name="link" />
                  {href ? (
                    <a href={href} target="_blank" rel="noreferrer">
                      {a.name}
                    </a>
                  ) : (
                    a.name
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {stored && <div className="small quiet">{stored}</div>}
        {toggle && <SpentRing block={cur} now={now} phone={phone} onToggle={toggle} />}
        {started && (
          <div>
            <ClockLabel block={cur} now={now} phone={phone} />
            <Countdown block={cur} now={now} />
            {paused && <div className="small quiet">{`Ends at ${formatTime(cur.end, zone)} unless you resume.`}</div>}
          </div>
        )}
        {phone && started && (
          <div className="row">
            {markDone}
            {stop}
          </div>
        )}
        {(!phone || !started) && (
          <div className="row">
            {!started && (
              <>
                <Button variant="primary" className={phone ? ' grow' : ''} type="button" disabled={actions.pending} onClick={() => thenFocus(actions.start(cur))}>
                  Start
                </Button>
                {next && (
                  <Button type="button" disabled={actions.pending} onClick={() => thenFocus(actions.swap(cur, next))}>
                    Do next block instead
                  </Button>
                )}
              </>
            )}
            {!phone && markDone}
            {!phone && stop}
          </div>
        )}
      </section>
    );
  }

  if (next) {
    const free = `Free until ${formatTime(next.start, zone)}`;
    return (
      <section className="now stack" data-tour="today-now" aria-label="Current block">
        <div className="small quiet">{phone ? `${free}. Next:` : free}</div>
        <h2 ref={head} tabIndex={-1}>
          {!phone && 'Next: '}
          <BlockName block={next} />
        </h2>
        <StartLine block={next} />
        <div className="row">
          <Button variant={phone ? 'primary' : 'secondary'} type="button" disabled={actions.pending} onClick={() => thenFocus(actions.startEarly(next))}>
            Start early
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="now stack" aria-label="Current block">
      <div className="small quiet">Nothing else planned today.</div>
    </section>
  );
}
