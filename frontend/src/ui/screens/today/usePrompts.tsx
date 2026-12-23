// Which question Today asks now, one at a time: a notification's Partly or the Now card's Stop for now, then missed
// blocks (one prompt, or one sheet for several, today's practices among them), then "Have you started?". Closing one
// without answering puts it away for this session; missed blocks keep a Review row so there's always a way back. The
// sheet, once up, stays for its last row. Today's pane stays mounted behind the other tabs, so the prompts show on
// every tab: in the Now card while Today shows on desktop, and in the corner on the others (BlockPrompts.tsx).
// On phone, today's blocks ask on themselves, raised on the day, so their questions don't open by themselves: a
// notification's tap still does. Missed blocks from earlier days wait behind the Review in Today's waiting row.

import { useContext, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { instantMs, localDate } from '../../../core/dates';
import { nextBlock } from '../../../core/blocks';
import { checkInDue, practicesToLog, recentMissed } from '../../../core/reminders';
import { useCornerHeld, useInFlow } from '../../app/corner';
import { PaneShown } from '../../app/nav';
import { requestPrompt, usePromptRequest, useSnoozes } from '../../app/reminders';
import { useApp } from '../../app/store';
import { AskingContext, EndPrompt, SheetPill, StartCheck, useWaited } from '../../components/blocks/BlockPrompts';
import { MissedSheet } from '../../components/blocks/MissedSheet';
import { useIsAsker } from './asker';
import type { TodayData } from './data';

/** A question for the Now card to ask, about its own block or another. */
export interface CardAsk {
  key: string;
  blockId: string;
  /** The questions said already, on any screen. */
  said: Set<string>;
  node: ReactNode;
}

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
): { prompt: ReactNode; ask: CardAsk | null; missed: { title: string; count: number; review(): void } | null } {
  const { clock, layout } = useApp();
  // Today's pane stays mounted behind the other tabs, and only while it shows can its Now card ask.
  const paneShown = useContext(PaneShown) ?? true;
  const asker = useIsAsker(paneShown);
  const inCard = paneShown && layout === 'desktop' && !opts.onItself;
  const held = useCornerHeld();
  const inFlow = useInFlow();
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

  const title = `${missed.length} ${missed.length === 1 ? 'block' : 'blocks'} to answer`;
  // The sheet opens by itself for two or more, and stays up as they're answered, until none are left. While it would
  // cover a block being placed, it waits as a line in the corner, and inside a flow it waits until the flow closes.
  const sheetDue = !open && !request && asks && missed.length > 1 && !later.has(sheetKey) && !inFlow;
  if (sheetDue && !held) setOpen({ kind: 'sheet' });
  if (open?.kind === 'sheet' && missed.length === 0) setOpen(null);

  let prompt: ReactNode = null;
  /** The one block the question is about; none for the sheet. */
  let about: { key: string; blockId: string } | null = null;
  let askingMissed = true;
  if (!asker) {
    askingMissed = false;
  } else if (request && find(request.blockId)) {
    const { blockId, stop } = request;
    prompt = <EndPrompt key={`request:${blockId}:${stop}`} block={find(blockId)!} partly stop={stop} onClose={() => requestPrompt(null)} />;
    about = { key: `request:${blockId}:${stop}`, blockId };
  } else if (open?.kind === 'end') {
    // From Review.
    prompt = end(open.id, true);
    about = { key: `review:${open.id}`, blockId: open.id };
  } else if (open?.kind === 'sheet' && missed.length > 0) {
    prompt = <MissedSheet blocks={missed} onClose={close(sheetKey)} />;
  } else if (sheetDue) {
    prompt = <SheetPill key={sheetKey} words={title} onOpen={() => setOpen({ kind: 'sheet' })} />;
  } else if (asks && missed.length === 1 && !later.has(missed[0]!.id)) {
    prompt = end(missed[0]!.id, false);
    about = { key: `end:${missed[0]!.id}`, blockId: missed[0]!.id };
  } else if (starting && !later.has(`start:${starting.id}:${snoozed[starting.id] ?? ''}`)) {
    // Keyed by its snooze too, so "Ask again" brings it back while closing it doesn't.
    const next = nextBlock(data.blocks.filter((b) => b.id !== starting.id), clock);
    const key = `start:${starting.id}:${snoozed[starting.id] ?? ''}`;
    prompt = <StartCheck key={key} block={starting} next={next} onClose={close(key)} />;
    about = { key, blockId: starting.id };
    askingMissed = false;
  } else {
    askingMissed = false;
  }

  const review = () => setOpen(missed.length === 1 ? { kind: 'end', id: missed[0]!.id } : { kind: 'sheet' });
  // Until it may ask, the Now card keeps its own buttons.
  const waited = useWaited(inCard && prompt && about ? about.key : null);
  const ask = waited && about ? { ...about, said, node: prompt } : null;
  // Out to the layout root, which keeps its styles: Today's pane is hidden while another tab shows, and a block
  // still asks then, so its sheet shows though the pane doesn't. shortcut: needs Today's pane mounted, true while the
  // app always opens on Today; move the prompts into the Shell if it ever opens elsewhere.
  const host = document.querySelector<HTMLElement>('[data-layout]');
  const elsewhere = inCard && about ? null : prompt;
  const shown = elsewhere && (
    <AskingContext.Provider value={{ place: 'corner', key: about?.key ?? sheetKey, said }}>
      <PaneShown.Provider value>{elsewhere}</PaneShown.Provider>
    </AskingContext.Provider>
  );
  return { prompt: shown && host ? createPortal(shown, host) : shown, ask, missed: missed.length > 0 && !askingMissed ? { title, count: missed.length, review } : null };
}
