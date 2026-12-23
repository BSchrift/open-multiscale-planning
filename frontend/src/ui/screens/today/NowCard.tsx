// The block in progress with its countdown and time-spent ring, or the next one with Start early. The ring is also
// Pause and Resume: a tap stops the countdown and the ring together, and the sign inside says which a tap will do. On
// desktop, P does the same.
// During a task's block the card also shows the first lines of its description, its links, which open in the browser,
// and how many photos it has. The block's name opens its popup: a task's, or a practice's with the block's section at
// its top.
// Once a task's block is started, it can end early either way: Mark done now, or Stop for now, which asks how much is
// left, as Partly at the end does. A practice's block has only Mark done now, which already logs just the time spent,
// and a practice has no time left to place.

import { useEffect, useId, useRef, useState } from 'react';
import { webAddress } from '../../../core/attachments';
import { currentBlock, isPaused, nextBlock, pauseWords, ringFill, timeLeftMs, timeSpentMs } from '../../../core/blocks';
import { formatTime, instantMs } from '../../../core/dates';
import { notesLines } from '../../../core/notes';
import { taskAttachments } from '../../../core/queries';
import type { BlockRow } from '../../../core/queries';
import { freeOrBusy } from '../../../core/dayWords';
import type { CalendarEvent } from '../../../core/types';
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
import { capText, keyshortcuts } from '../process/Keys';
import { PlanningNow } from './PlanningNow';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';

const pad = (n: number) => String(n).padStart(2, '0');
const MINUTE_MS = 60_000;

function Countdown(props: { block: BlockRow; now: number }) {
  const left = Math.floor(timeLeftMs(props.block, props.now) / 1000);
  const h = Math.floor(left / 3600);
  const m = Math.floor(left / 60) % 60;
  return (
    <div className={`clock${isPaused(props.block) ? ' quiet' : ''}`} role="timer">
      {h ? `${h}:${pad(m)}` : m}:{pad(left % 60)}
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
/**
 * The ring in twelve segments, like a clock's hours, so it never reads as the week-fit meter's smooth ring. The track
 * draws them all; the fill as many as a share covers, the last one partly. Lengths rather than pathLength, which older
 * WebKit ignores on circles.
 */
const SEGMENTS = 12;
const gap = (length: number) => length / 48;
const segments = (length: number) => `${(length / SEGMENTS - gap(length)).toFixed(2)} ${gap(length).toFixed(2)}`;
function dash(share: number, length: number): string {
  const step = length / SEGMENTS;
  const filled = Math.max(0, Math.min(1, share)) * length;
  const out: string[] = [];
  for (let k = 0; k < SEGMENTS && filled > k * step; k++) {
    const part = Math.min(step - gap(length), filled - k * step);
    out.push(part.toFixed(2), (k === SEGMENTS - 1 || part < step - gap(length) ? length : gap(length)).toFixed(2));
  }
  return out.length ? out.join(' ') : `0 ${length.toFixed(2)}`;
}

/**
 * The ring, which fills toward the block's end, and the control that pauses and resumes it. It never disables while
 * saving, which would drop its focus to the page; a tap that lands meanwhile finds Pause or Resume already done.
 */
/**
 * The ring alone, small and silent, beside the same said in words: the block in progress on the phone's Today, drawn
 * within its own times until a tap shows its actions.
 */
export function MiniRing(props: { block: BlockRow; now: number }) {
  return (
    <svg className={`miniring${isPaused(props.block) ? ' paused' : ''}`} viewBox="0 0 64 64" aria-hidden="true">
      <circle className="rtrack" cx="32" cy="32" r={R} strokeDasharray={segments(C)} />
      <circle className="rfill" cx="32" cy="32" r={R} strokeDasharray={dash(ringFill(props.block, props.now), C)} />
    </svg>
  );
}

export function SpentRing(props: { block: BlockRow; now: number; phone: boolean; onToggle(): void }) {
  const [keysOn] = useProcessKeys();
  const { block, now } = props;
  const paused = isPaused(block);
  const spent = Math.floor(timeSpentMs(block, now) / MINUTE_MS);
  const fill = ringFill(block, now);
  const percent = Math.round(fill * 100);
  // The name says what a tap does first, then the time spent, which the ring doesn't show, and the percent it does.
  const label = `${paused ? 'Resume' : 'Pause'}, ${spoken(spent)} spent, ${percent}% of the block`;
  return (
    <button
      type="button"
      className={`spentring${paused ? ' paused' : ''}`}
      aria-label={label}
      aria-keyshortcuts={props.phone ? undefined : keyshortcuts('P', keysOn)}
      onClick={props.onToggle}
    >
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle className="rtrack" cx="32" cy="32" r={R} strokeDasharray={segments(C)} />
        <circle className="rfill" cx="32" cy="32" r={R} strokeDasharray={dash(fill, C)} />
      </svg>
      <span className="rmid" aria-hidden="true">
        {percent}%
        <Sign paused={paused} />
      </span>
    </button>
  );
}

/** The label over the countdown, with the ⓘ that opens the key to the ring inside the card. */
function ClockLabel(props: { block: BlockRow; now: number; phone: boolean }) {
  const { block, now } = props;
  const [open, setOpen] = useState(false);
  const [keysOn] = useProcessKeys();
  const keyId = useId();
  const paused = isPaused(block);
  const pausedFor = paused ? Math.floor((now - instantMs(block.paused_at!)) / MINUTE_MS) : 0;
  return (
    <>
      <div className="small quiet nowlabel">
        {!paused ? 'In progress, time left' : pausedFor ? `Paused for ${pauseWords(pausedFor)}` : 'Paused'}
        <button
          type="button"
          className="nowinfo"
          aria-label="What the ring means"
          aria-expanded={open}
          aria-controls={keyId}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name="info" />
        </button>
      </div>
      {open && (
        <div id={keyId} className="nowkey" role="group" aria-label="Key">
          <div className="nowkeyrow">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle className="rtrack" cx="8" cy="8" r="6" strokeDasharray={segments(2 * Math.PI * 6)} />
              <circle className="rfill" cx="8" cy="8" r="6" strokeDasharray={dash(0.38, 2 * Math.PI * 6)} />
            </svg>
            Time spent, filling toward the end
          </div>
          <div className="nowkeyrow">
            <Sign paused={false} />
            {props.phone ? 'Tap the ring to pause the countdown' : `Tap the ring or press ${capText('P', keysOn)} to pause the countdown`}
          </div>
          <div className="nowkeyrow">
            <Sign paused />
            Resume, and the end moves later
          </div>
        </div>
      )}
    </>
  );
}

/** events: the day's calendar events, which the time free from now stops at. */
export function NowCard(props: { blocks: readonly BlockRow[]; events: readonly CalendarEvent[]; layout: Layout }) {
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
  const photos = (details?.attached.length ?? 0) - links.length;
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
    // keys be. Nor while another tab or a flow is in front: Today's pane stays mounted behind them, hidden. Option with
    // P types another character on a Mac, so its code says which key it was.
    const onKey = (event: KeyboardEvent) => {
      const p = event.altKey ? event.code === 'KeyP' : (event.key === 'p' || event.key === 'P') && keysAlone.current;
      if (!p || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.repeat || event.defaultPrevented || busy() || !latest.current) return;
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
      <section className={`now stack${started ? ' timed' : ''}`} aria-label="Current block">
        <div className="small quiet">Now, {formatRange(cur.start, cur.end, zone)}</div>
        <h2 ref={head} tabIndex={-1}>
          <BlockName block={cur} />
        </h2>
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
        {photos > 0 && <div className="small quiet">{photos === 1 ? '1 photo' : `${photos} photos`}</div>}
        {toggle && <SpentRing block={cur} now={now} phone={phone} onToggle={toggle} />}
        {started && (
          <div>
            <ClockLabel block={cur} now={now} phone={phone} />
            <Countdown block={cur} now={now} />
            {paused && <div className="small quiet">Ends at {formatTime(cur.end, zone)} unless you resume.</div>}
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
    const free = freeOrBusy(props.events, next.start, clock.now(), zone).shown;
    return (
      <section className="now stack" aria-label="Current block">
        <div className="small quiet">{phone ? `${free}. Next:` : free}</div>
        <h2 ref={head} tabIndex={-1}>
          {!phone && 'Next: '}
          <BlockName block={next} />
        </h2>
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
