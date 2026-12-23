// Which question Today asks now, one at a time: a notification's Partly or the Now card's Stop for now, then missed
// blocks (one prompt, or one sheet for several, today's practices among them), then "Have you started?". Closing one
// without answering puts it away for this session; missed blocks keep a Review row so there's always a way back. The
// sheet, once up, stays for its last row. Today's pane stays mounted behind the other tabs, so the prompts show on
// their pages.
// On desktop they're rows of the Needs you strip at the top of Today, Week or Done, whichever shows, with several blocks
// to answer behind its Answer. No other page shows them.
// On phone, today's blocks ask on themselves, raised on the day, so their questions don't open by themselves: a
// notification's tap still does. Missed blocks from earlier days wait behind the Review in Today's waiting row.

import { useContext, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { instantMs, localDate } from '../../../core/dates';
import { nextBlock } from '../../../core/blocks';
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

export function usePrompts(
  data: TodayData,
  putAway: PutAway,
  /** quiet: opened from Plan for To schedule, missed blocks wait in its card rather than asking by themselves. */
  opts: { onItself?: boolean; quiet?: boolean } = {},
): { prompt: ReactNode; missed: { title: string; count: number; review(): void } | null } {
  const { clock, layout } = useApp();
  const inStrip = layout === 'desktop';
  const slot = useStripSlot();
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

  // The sheet never opens by itself: two or more wait behind Answer in the strip. Opened, it stays up as they're
  // answered, until none are left.
  if (open?.kind === 'sheet' && missed.length === 0) setOpen(null);

  let prompt: ReactNode = null;
  let askingMissed = true;
  // A question about a block that isn't one of the missed: the start check-in, or the Now card's Stop for now.
  let other = false;
  /** Names the asking, so it's said once and waits its turn. */
  let key: string | null = null;
  if (!asker) {
    askingMissed = false;
  } else if (request && find(request.blockId)) {
    const { blockId, stop } = request;
    prompt = <EndPrompt key={`request:${blockId}:${stop}`} block={find(blockId)!} partly stop={stop} onClose={() => requestPrompt(null)} />;
    key = `request:${blockId}:${stop}`;
    other = !missed.some((b) => b.id === blockId);
  } else if (open?.kind === 'end') {
    // From Review.
    prompt = end(open.id, true);
    key = `review:${open.id}`;
  } else if (open?.kind === 'sheet' && missed.length > 0) {
    prompt = <MissedSheet blocks={missed} onClose={close(sheetKey)} />;
  } else if (asks && missed.length === 1 && !later.has(missed[0]!.id)) {
    prompt = end(missed[0]!.id, false);
    key = `end:${missed[0]!.id}`;
  } else if (starting && !later.has(`start:${starting.id}:${snoozed[starting.id] ?? ''}`)) {
    // Keyed by its snooze too, so "Ask again" brings it back while closing it doesn't.
    const next = nextBlock(data.blocks.filter((b) => b.id !== starting.id), clock);
    const id = `start:${starting.id}:${snoozed[starting.id] ?? ''}`;
    prompt = <StartCheck key={id} block={starting} next={next} onClose={close(id)} />;
    key = id;
    askingMissed = false;
    other = true;
  } else {
    askingMissed = false;
  }

  const review = () => setOpen(missed.length === 1 ? { kind: 'end', id: missed[0]!.id } : { kind: 'sheet' });
  const title = inStrip ? `${missed.length} ${missed.length === 1 ? 'block' : 'blocks'} to answer` : `Check in on ${missed.length} missed ${missed.length === 1 ? 'block' : 'blocks'}`;
  // Out to the layout root, which keeps its styles: Today's pane is hidden while another tab shows, and a block
  // still asks then, so its sheet shows though the pane doesn't. shortcut: needs Today's pane mounted, true while the
  // app always opens on Today; move the prompts into the Shell if it ever opens elsewhere.
  const host = document.querySelector<HTMLElement>('[data-layout]');
  const waiting = missed.length > 0 && !askingMissed ? { title, count: missed.length, review } : null;
  const sheet = open?.kind === 'sheet' && missed.length > 0;
  const waited = useWaited(inStrip && !sheet ? key : null);
  if (inStrip) {
    const asked = waited && key !== null && prompt;
    const rows = (asked && other ? 1 : 0) + missed.length;
    const strip = slot && asker && (asked || waiting) && (
      <AnswerStrip count={rows}>
        {asked && <InStrip.Provider value={{ key: key!, said }}>{prompt}</InStrip.Provider>}
        {waiting && (
          <div className="striprow row">
            <span>{title}</span>
            <Button type="button" size="compact" onClick={review}>
              Answer
            </Button>
          </div>
        )}
      </AnswerStrip>
    );
    return {
      prompt: (
        <PaneShown.Provider value>
          {strip && createPortal(strip, slot)}
          {sheet && prompt && host && createPortal(prompt, host)}
        </PaneShown.Provider>
      ),
      missed: null,
    };
  }
  const shown = prompt && <PaneShown.Provider value>{prompt}</PaneShown.Provider>;
  return { prompt: shown && host ? createPortal(shown, host) : shown, missed: waiting };
}
