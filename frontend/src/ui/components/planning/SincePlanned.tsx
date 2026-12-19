// What changed since the week was planned (core/queue.ts sincePlanned): the missed blocks and what's new in the
// Inbox. It's the first group of To schedule and of Plan today on both layouts, and the last line of desktop Week's
// summary card. No new row anywhere, and nothing opens by itself.

import type { ReactNode } from 'react';
import { localDate } from '../../../core/dates';
import type { SincePlanned } from '../../../core/queue';
import { missedBlocks } from '../../../core/words';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { dayName } from '../blocks/describe';
import { Button } from '../ds/Button';

/** "Since you planned, Mon Nov 2". */
function useSinceTitle(since: SincePlanned) {
  const { clock } = useApp();
  return `Since you planned, ${dayName(localDate(since.at, clock.zone()))}`;
}

const newWords = (n: number) => `${n} new in the Inbox`;

/** Process opens on the first item made since, then the rest of the Inbox. */
function useProcess(since: SincePlanned | null) {
  const nav = useNav();
  return () => since?.inbox[0] && nav.openOverlay('process', { item: since.inbox[0] });
}

/**
 * The top of To schedule's sheet: on a planned week a Since you planned group of the check-in row and what's new in the
 * Inbox, each only when there's something; on a week placed without planning, the check-in row on its own. onLeave
 * closes the sheet before either opens what it leads to.
 */
export function SinceGroup(props: { since: SincePlanned | null; missed: { title: string; review(): void } | null; onLeave(): void }) {
  const { since, missed, onLeave } = props;
  const process = useProcess(since);
  const checkIn = missed && (
    <div className="attn tdrow">
      <span>{missed.title}</span>
      {/* Quiet, as Process is: it opens the missed blocks first (foundation 5). */}
      <Button
        variant="quiet"
        type="button"
        aria-label={`Check in: ${missed.title}`}
        onClick={() => {
          onLeave();
          missed.review();
        }}
      >
        Check in
      </Button>
    </div>
  );
  const inbox = since?.inbox.length ?? 0;
  if (!since || (!missed && !inbox)) return checkIn;
  return (
    <Group since={since}>
      {checkIn}
      {inbox > 0 && (
        <div className="attn tdrow">
          <span>{newWords(inbox)}</span>
          <Button
            variant="quiet"
            type="button"
            aria-label={`Process ${inbox} new`}
            onClick={() => {
              onLeave();
              process();
            }}
          >
            Process
          </Button>
        </div>
      )}
    </Group>
  );
}

function Group(props: { since: SincePlanned; children: ReactNode }) {
  const title = useSinceTitle(props.since);
  return (
    <section className="stack8" aria-label={title}>
      <h3 className="tdsh">{title}</h3>
      {props.children}
    </section>
  );
}

/** The foot of desktop Week's summary card: "Since you planned, Mon Nov 2: 2 missed blocks, 3 new in the Inbox". */
export function SinceLine(props: { since: SincePlanned; onCheckIn(): void }) {
  const { since } = props;
  const title = useSinceTitle(since);
  const process = useProcess(since);
  const inbox = since.inbox.length;
  const counts = [since.missed ? missedBlocks(since.missed) : '', inbox ? newWords(inbox) : ''].filter(Boolean);
  if (!counts.length) return null;
  return (
    <div className="row">
      <span className="small">{`${title}: ${counts.join(', ')}`}</span>
      {since.missed > 0 && (
        <Button variant="quiet" size="compact" type="button" aria-label={`Check in: ${missedBlocks(since.missed)}`} onClick={props.onCheckIn}>
          Check in
        </Button>
      )}
      {inbox > 0 && (
        <Button variant="quiet" size="compact" type="button" aria-label={`Process ${inbox} new`} onClick={process}>
          Process
        </Button>
      )}
    </div>
  );
}
