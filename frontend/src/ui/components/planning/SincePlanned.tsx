// What changed since the week was planned (core/queue.ts sincePlanned): the blocks to answer and what's new in the
// Inbox. One group everywhere: the first of To schedule and of Plan today on both layouts, and in desktop Week's summary
// card. Nothing opens by itself.

import type { ReactNode } from 'react';
import { localDate } from '../../../core/dates';
import type { SincePlanned } from '../../../core/queue';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { dayName } from '../blocks/describe';
import { Button } from '../ds/Button';
import './planning.css';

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
 * On a planned week, a Since you planned group of the to-answer row and what's new in the Inbox, each only when there's
 * something; on a week placed without planning, the to-answer row on its own. onLeave closes the sheet it's in before
 * either opens what it leads to.
 */
export function SinceGroup(props: { since: SincePlanned | null; missed: { title: string; review(): void } | null; onLeave?(): void }) {
  const { since, missed, onLeave } = props;
  const process = useProcess(since);
  const checkIn = missed && (
    <div className="sincerow">
      <span>{missed.title}</span>
      {/* Quiet, as Process is: it opens the blocks to answer first. */}
      <Button
        variant="quiet"
        type="button"
        aria-label={`Answer: ${missed.title}`}
        onClick={() => {
          onLeave?.();
          missed.review();
        }}
      >
        Answer
      </Button>
    </div>
  );
  const inbox = since?.inbox.length ?? 0;
  if (!missed && !inbox) return null;
  if (!since) return <div className="sincerows">{checkIn}</div>;
  return (
    <Group since={since}>
      {checkIn}
      {inbox > 0 && (
        <div className="sincerow">
          <span>{newWords(inbox)}</span>
          <Button
            variant="quiet"
            type="button"
            aria-label={`Process ${inbox} new`}
            onClick={() => {
              onLeave?.();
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
      <h3 className="sincehead">{title}</h3>
      <div className="sincerows">{props.children}</div>
    </section>
  );
}
