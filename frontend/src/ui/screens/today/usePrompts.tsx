// Which question Today asks now, one at a time: a notification's Partly or the Now card's Stop for now, then missed
// blocks (one prompt, or one sheet for several, today's practices among them), then "Have you started?". Closing one
// without answering puts it away for this session; missed blocks keep a Review row so there's always a way back. The
// sheet, once up, stays for its last row. Today's pane stays mounted behind the other tabs, so the prompts show on
// every tab.
// On phone, today's blocks ask on themselves, raised on the day, so their questions don't open by themselves: a
// notification's tap still does. Missed blocks from earlier days wait behind the Review in Today's waiting row.
// While Today shows, "Have you started?" asks on the block's own card, the Now card or the raised block, rather than in
// a corner card or sheet beside it; on another page it asks in the corner.

import { useContext, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { instantMs, localDate } from '../../../core/dates';
import { nextBlock } from '../../../core/blocks';
import { checkInDue, practicesToLog, recentMissed } from '../../../core/reminders';
import { PaneShown } from '../../app/nav';
import type { BlockRow } from '../../../core/queries';
import { requestPrompt, usePromptRequest, useSnoozes } from '../../app/reminders';
import { useApp } from '../../app/store';
import { EndPrompt, StartCheck } from '../../components/blocks/BlockPrompts';
import { MissedSheet } from '../../components/blocks/MissedSheet';
import type { TodayData } from './data';

type Open = { kind: 'end'; id: string } | { kind: 'sheet' } | null;

/** "Have you started?" for the block's own card to ask; closing it puts it away for the session, as the corner card's does. */
export interface StartAsk {
  block: BlockRow;
  next: BlockRow | undefined;
  /** Asked for, from its notification, so it takes focus. */
  asked: boolean;
  close(): void;
}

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
): { prompt: ReactNode; missed: { title: string; count: number; review(): void } | null; start: StartAsk | null } {
  const { clock } = useApp();
  // Today's pane stays mounted behind the other tabs; only while it shows does the block's card ask.
  const shown = useContext(PaneShown) ?? true;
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

  // The sheet opens by itself for two or more, and stays up as they're answered, until none are left.
  if (!open && !request && asks && missed.length > 1 && !later.has(sheetKey)) setOpen({ kind: 'sheet' });
  if (open?.kind === 'sheet' && missed.length === 0) setOpen(null);

  let prompt: ReactNode = null;
  let start: StartAsk | null = null;
  let askingMissed = true;
  // A request for the block "Have you started?" is due on is its check-in's notification, tapped; others ask how it went.
  const startAsked = !!starting && !!request && !request.stop && request.blockId === starting.id;
  if (request && find(request.blockId) && !startAsked) {
    const { blockId, stop } = request;
    prompt = <EndPrompt key={`request:${blockId}:${stop}`} block={find(blockId)!} partly stop={stop} onClose={() => requestPrompt(null)} />;
  } else if (open?.kind === 'end') {
    // From Review.
    prompt = end(open.id, true);
  } else if (open?.kind === 'sheet' && missed.length > 0) {
    prompt = <MissedSheet blocks={missed} onClose={close(sheetKey)} />;
  } else if (asks && missed.length === 1 && !later.has(missed[0]!.id)) {
    prompt = end(missed[0]!.id, false);
  } else if (starting && (startAsked || !later.has(`start:${starting.id}:${snoozed[starting.id] ?? ''}`))) {
    // Keyed by its snooze too, so "Ask again" brings it back while closing it doesn't.
    const next = nextBlock(data.blocks.filter((b) => b.id !== starting.id), clock);
    const key = `start:${starting.id}:${snoozed[starting.id] ?? ''}`;
    // Asked for, from its notification: on the card with focus on it, or on phone in a sheet of its own.
    const asked = startAsked;
    const done = () => {
      if (asked) requestPrompt(null);
      close(key)();
    };
    if (shown && !(asked && opts.onItself)) start = { block: starting, next, asked, close: done };
    else prompt = <StartCheck key={key} block={starting} next={next} asked={asked} onClose={done} />;
    askingMissed = false;
  } else {
    askingMissed = false;
  }

  const review = () => setOpen(missed.length === 1 ? { kind: 'end', id: missed[0]!.id } : { kind: 'sheet' });
  const title = `Check in on ${missed.length} missed ${missed.length === 1 ? 'block' : 'blocks'}`;
  // Out to the layout root, which keeps its styles: Today's pane is hidden while another tab shows, and a block
  // still asks then, so its sheet shows though the pane doesn't. shortcut: needs Today's pane mounted, true while the
  // app always opens on Today; move the prompts into the Shell if it ever opens elsewhere.
  const host = document.querySelector<HTMLElement>('[data-layout]');
  const drawn = prompt && <PaneShown.Provider value>{prompt}</PaneShown.Provider>;
  return { prompt: drawn && host ? createPortal(drawn, host) : drawn, missed: missed.length > 0 && !askingMissed ? { title, count: missed.length, review } : null, start };
}
