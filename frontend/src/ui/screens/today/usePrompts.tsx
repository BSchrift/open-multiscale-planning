// Which question Today asks now, one at a time: a notification's Partly or the Now card's Stop for now, then missed
// blocks (one prompt, or one sheet for several, today's practices among them), then "Have you started?". Closing one
// without answering puts it away for this session; missed blocks keep a Review row so there's always a way back. The
// sheet, once up, stays for its last row. Today's pane stays mounted behind the other tabs, so the prompts show on
// every tab.
// On desktop, while Today shows, they're rows of the answer strip at its top, with missed blocks behind its Review.
// On phone, today's blocks ask on themselves, raised on the day, so their questions don't open by themselves: a
// notification's tap still does. Missed blocks from earlier days wait behind the Review in Today's waiting row.

import { useContext, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { instantMs, localDate } from '../../../core/dates';
import { nextBlock } from '../../../core/blocks';
import { checkInDue, practicesToLog, recentMissed } from '../../../core/reminders';
import { PaneShown } from '../../app/nav';
import { requestPrompt, usePromptRequest, useSnoozes } from '../../app/reminders';
import { useApp } from '../../app/store';
import { EndPrompt, InStrip, StartCheck } from '../../components/blocks/BlockPrompts';
import { Button } from '../../components/ds/Button';
import { MissedSheet } from '../../components/blocks/MissedSheet';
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
): { prompt: ReactNode; missed: { title: string; count: number; review(): void } | null; strip: { count: number; content: ReactNode } | null } {
  const { clock } = useApp();
  // On desktop, while Today shows, its questions are rows of the answer strip at its top, and missed blocks wait there
  // behind Review rather than opening their sheet by themselves; on other tabs they're in the corner card.
  const inStrip = (useContext(PaneShown) ?? true) && !opts.onItself;
  const snoozed = useSnoozes();
  const request = usePromptRequest();
  const [open, setOpen] = useState<Open>(null);
  const [later, setLater] = putAway;

  const now = clock.now();
  const day = localDate(now, clock.zone());
  const all = [...recentMissed(data.recent, data.away, clock), ...practicesToLog(data.blocks, data.away, clock)].sort((a, b) => instantMs(a.start) - instantMs(b.start));
  const missed = opts.onItself ? all.filter((b) => localDate(b.start, clock.zone()) !== day) : all;
  const asks = !opts.onItself && !opts.quiet;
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

  // The sheet never opens by itself: two or more wait behind Review in the answer strip. Opened, it stays up as they're
  // answered, until none are left.
  if (open?.kind === 'sheet' && missed.length === 0) setOpen(null);

  let prompt: ReactNode = null;
  let askingMissed = true;
  // A question about a block that isn't one of the missed: the start check-in, or the Now card's Stop for now.
  let other = false;
  if (request && find(request.blockId)) {
    const { blockId, stop } = request;
    prompt = <EndPrompt key={`request:${blockId}:${stop}`} block={find(blockId)!} partly stop={stop} onClose={() => requestPrompt(null)} />;
    other = !missed.some((b) => b.id === blockId);
  } else if (open?.kind === 'end') {
    // From Review.
    prompt = end(open.id, true);
  } else if (open?.kind === 'sheet' && missed.length > 0) {
    prompt = <MissedSheet blocks={missed} onClose={close(sheetKey)} />;
  } else if (asks && missed.length === 1 && !later.has(missed[0]!.id)) {
    prompt = end(missed[0]!.id, false);
  } else if (starting && !later.has(`start:${starting.id}:${snoozed[starting.id] ?? ''}`)) {
    // Keyed by its snooze too, so "Ask again" brings it back while closing it doesn't.
    const next = nextBlock(data.blocks.filter((b) => b.id !== starting.id), clock);
    const key = `start:${starting.id}:${snoozed[starting.id] ?? ''}`;
    prompt = <StartCheck key={key} block={starting} next={next} onClose={close(key)} />;
    askingMissed = false;
    other = true;
  } else {
    askingMissed = false;
  }

  const review = () => setOpen(missed.length === 1 ? { kind: 'end', id: missed[0]!.id } : { kind: 'sheet' });
  const title = `Check in on ${missed.length} missed ${missed.length === 1 ? 'block' : 'blocks'}`;
  // Out to the layout root, which keeps its styles: Today's pane is hidden while another tab shows, and a block
  // still asks then, so its sheet shows though the pane doesn't. shortcut: needs Today's pane mounted, true while the
  // app always opens on Today; move the prompts into the Shell if it ever opens elsewhere.
  const host = document.querySelector<HTMLElement>('[data-layout]');
  const waiting = missed.length > 0 && !askingMissed ? { title, count: missed.length, review } : null;
  const sheet = open?.kind === 'sheet' && missed.length > 0;
  if (inStrip) {
    const count = missed.length + (other ? 1 : 0);
    const content = (
      <>
        {!sheet && prompt && <InStrip.Provider value>{prompt}</InStrip.Provider>}
        {waiting && (
          <div className="striprow row">
            <span>{title}</span>
            <Button type="button" size="compact" onClick={review}>
              Review
            </Button>
          </div>
        )}
      </>
    );
    const drawn = sheet && prompt && <PaneShown.Provider value>{prompt}</PaneShown.Provider>;
    return { prompt: drawn && host ? createPortal(drawn, host) : drawn, missed: null, strip: count ? { count, content } : null };
  }
  const shown = prompt && <PaneShown.Provider value>{prompt}</PaneShown.Provider>;
  return { prompt: shown && host ? createPortal(shown, host) : shown, missed: waiting, strip: null };
}
