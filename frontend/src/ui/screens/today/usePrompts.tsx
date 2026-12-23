// Which question Today asks now, one at a time: a notification's Partly or the Now card's Stop for now, then missed
// blocks (one prompt, or one sheet for several, today's practices among them), then "Have you started?". Closing one
// without answering puts it away for this session; missed blocks keep a Review row so there's always a way back. The
// sheet, once up, stays for its last row. Today's pane stays mounted behind the other tabs, so the prompts show on
// their pages.
// On desktop they're rows of the Needs you strip at the top of Today, Week or Done, whichever shows: the question about the
// block now, then the blocks to answer, a few with their answers beside them, and Answer all opens the sheet with every one.
// No other page shows them.
// On phone, today's blocks ask on themselves, raised on the day, so their questions don't open by themselves: a
// notification's tap still does. Missed blocks from earlier days wait behind the Review in Today's waiting row.

import { useContext, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { instantMs, localDate } from '../../../core/dates';
import { nextBlock } from '../../../core/blocks';
import type { BlockRow } from '../../../core/queries';
import { checkInDue, practicesToLog, recentMissed } from '../../../core/reminders';
import { PaneShown } from '../../app/nav';
import { useStripSlot } from '../../app/stripSlot';
import { requestPrompt, usePromptRequest, useSnoozes } from '../../app/reminders';
import { useApp } from '../../app/store';
import { EndPrompt, InStrip, StartCheck, useWaited } from '../../components/blocks/BlockPrompts';
import { AnswerStrip } from '../../components/ds/Answers';
import { Button } from '../../components/ds/Button';
import { MissedSheet } from '../../components/blocks/MissedSheet';
import { useIsAsker } from './asker';
import type { TodayData } from './data';

type Open = { kind: 'end'; id: string } | { kind: 'sheet' } | null;

/**
 * The questions put away for this session. Today holds one for both its views, Plan your week and the day, so skipping
 * planning, which swaps one for the other, brings back none of them.
 */
export type PutAway = [ReadonlySet<string>, Dispatch<SetStateAction<ReadonlySet<string>>>];
export const usePutAway = (): PutAway => useState<ReadonlySet<string>>(() => new Set());

/** How many blocks to answer the strip gives a row of their own. */
const STRIP_ROWS = 3;

export function usePrompts(
  data: TodayData,
  putAway: PutAway,
  /** quiet: opened from Plan for To schedule, missed blocks wait in its card rather than asking by themselves. */
  opts: { onItself?: boolean; quiet?: boolean } = {},
): {
  prompt: ReactNode;
  missed: { title: string; count: number; review(): void } | null;
  /** The block the strip asks about now, whose buttons on the Now card give way to the strip's. */
  asking: string | null;
} {
  const { clock, layout } = useApp();
  const inStrip = layout === 'desktop';
  const asker = useIsAsker(useContext(PaneShown) ?? true);
  const [said] = useState(() => new Set<string>());
  const snoozed = useSnoozes();
  const request = usePromptRequest();
  const [open, setOpen] = useState<Open>(null);
  const [later, setLater] = putAway;

  const now = clock.now();
  const day = localDate(now, clock.zone());
  const all = [...recentMissed(data.recent, data.away, clock), ...practicesToLog(data.blocks, data.away, clock)].sort((a, b) => instantMs(a.start) - instantMs(b.start));
  const missed = opts.onItself ? all.filter((b) => localDate(b.start, clock.zone()) !== day) : all;
  const asks = asker && !opts.onItself && !opts.quiet;
  const sheetKey = `missed:${missed.map((b) => b.id).join()}`;
  const starting = checkInDue(data.blocks, data.settings.reminders, data.away, clock, snoozed);
  const find = (id: string) => data.recent.find((b) => b.id === id && !b.result);

  const close = (key: string) => () => {
    setOpen(null);
    setLater((keys) => new Set(keys).add(key));
  };
  const end = (id: string, asked: boolean) => {
    const block = find(id);
    return block ? <EndPrompt key={id} block={block} asked={asked} onClose={close(id)} /> : null;
  };

  // Once up, the sheet stays as they're answered, until none are left.
  if (open?.kind === 'sheet' && missed.length === 0) setOpen(null);

  let prompt: ReactNode = null;
  let askingMissed = true;
  // Keyed by its snooze too, so "Ask again" brings it back while closing it doesn't.
  const startId = starting && `start:${starting.id}:${snoozed[starting.id] ?? ''}`;
  const asksStart = !!startId && !later.has(startId);
  const startCheck = () =>
    asksStart ? <StartCheck key={startId} block={starting} next={nextBlock(data.blocks.filter((b) => b.id !== starting.id), clock)} onClose={close(startId)} /> : null;
  const review = () => setOpen(missed.length === 1 ? { kind: 'end', id: missed[0]!.id } : { kind: 'sheet' });

  /** Desktop's rows, each named so it's said once and waits its turn. */
  const rows: { key: string; block: string; node: ReactNode }[] = [];
  const asked = asker && request && find(request.blockId) ? request : null;
  if (inStrip && asker) {
    if (asked) {
      const { blockId, stop } = asked;
      const key = `request:${blockId}:${stop}`;
      rows.push({ key, block: blockId, node: <EndPrompt block={find(blockId)!} partly stop={stop} onClose={() => requestPrompt(null)} /> });
    } else if (asksStart) {
      rows.push({ key: startId, block: starting.id, node: startCheck() });
    }
    // One put away comes back from Answer.
    const own = (b: BlockRow) => open?.kind === 'end' && open.id === b.id;
    const answerable = missed.filter((b) => b.id !== asked?.blockId && (own(b) || (asks && !later.has(b.id))));
    for (const b of answerable.slice(0, STRIP_ROWS)) rows.push({ key: `end:${b.id}`, block: b.id, node: end(b.id, own(b)) });
  }
  const ready = useWaited(rows.map((r) => r.key));
  if (inStrip) {
    const shown = rows.filter((r) => ready.has(r.key));
    return { prompt: <Strip rows={shown} missed={missed} said={said} on={asker} review={review} sheet={open?.kind === 'sheet' ? <MissedSheet blocks={missed} onClose={close(sheetKey)} /> : null} />, missed: null, asking: shown[0]?.block ?? null };
  }

  if (!asker) {
    askingMissed = false;
  } else if (asked) {
    prompt = <EndPrompt key={`request:${asked.blockId}:${asked.stop}`} block={find(asked.blockId)!} partly stop={asked.stop} onClose={() => requestPrompt(null)} />;
  } else if (open?.kind === 'end') {
    // From Review.
    prompt = end(open.id, true);
  } else if (open?.kind === 'sheet' && missed.length > 0) {
    prompt = <MissedSheet blocks={missed} onClose={close(sheetKey)} />;
  } else if (asks && missed.length === 1 && !later.has(missed[0]!.id)) {
    prompt = end(missed[0]!.id, false);
  } else {
    prompt = startCheck();
    askingMissed = false;
  }

  const title = `Check in on ${missed.length} missed ${missed.length === 1 ? 'block' : 'blocks'}`;
  const host = askHost();
  const waiting = missed.length > 0 && !askingMissed ? { title, count: missed.length, review } : null;
  const shown = prompt && <PaneShown.Provider value>{prompt}</PaneShown.Provider>;
  return { prompt: shown && host ? createPortal(shown, host) : shown, missed: waiting, asking: null };
}

/**
 * Out to the layout root, which keeps its styles: Today's pane is hidden while another tab shows, and a block still asks
 * then, so its sheet shows though the pane doesn't. shortcut: needs Today's pane mounted, true while the app always opens
 * on Today; move the prompts into the Shell if it ever opens elsewhere.
 */
const askHost = () => document.querySelector<HTMLElement>('[data-layout]');

/** The Needs you strip, in the place the page in view gives it, and the sheet its Answer opens. */
function Strip(props: { rows: readonly { key: string; block: string; node: ReactNode }[]; missed: readonly BlockRow[]; said: Set<string>; on: boolean; review(): void; sheet: ReactNode }) {
  const { rows, missed, review } = props;
  const slot = useStripSlot();
  const host = askHost();
  const answered = missed.filter((b) => rows.some((r) => r.block === b.id)).length;
  const rest = missed.length - answered;
  const strip = slot && props.on && (
    <AnswerStrip
      count={rows.length + rest}
      action={
        answered > 0 &&
        missed.length > 1 && (
          <Button type="button" size="compact" onClick={review}>
            Answer all
          </Button>
        )
      }
    >
      {rows.map((r, i) => (
        <InStrip.Provider key={r.key} value={{ key: r.key, said: props.said, first: i === 0 }}>
          {r.node}
        </InStrip.Provider>
      ))}
      {rest > 0 && (
        <div className="striprow row">
          <span>{answered ? `${rest} more to answer` : `${rest} ${rest === 1 ? 'block' : 'blocks'} to answer`}</span>
          {!answered && (
            <Button type="button" size="compact" onClick={review}>
              Answer
            </Button>
          )}
        </div>
      )}
    </AnswerStrip>
  );
  return (
    <PaneShown.Provider value>
      {strip && createPortal(strip, slot)}
      {props.sheet && host && createPortal(props.sheet, host)}
    </PaneShown.Provider>
  );
}
