// One offs' Later tasks in stretch planning's Goals step (core/later.ts): a card after the goals with one block that
// counts them, opening a sheet that asks Keep or Delete of those untouched for six months, then Bring back or Delete of
// those with no date. Delete asks first, in its row's place. Those with a day come back on it, so the sheet leaves them out. Every change goes through act, so
// each has Undo. Each answer takes its row away, so focus moves to the same button on the next row, or to a heading.

import { useId, useRef, useState } from 'react';
import { untouchedSince } from '../../../core/backlog';
import { formatDate, formatMinutes, nowInstant } from '../../../core/dates';
import { bringBack, isLater, untilWords } from '../../../core/later';
import { applyPlanChange, minutesLeft } from '../../../core/plan';
import type { PlanContext } from '../../../core/plan';
import { closeTask } from '../../../core/tasks';
import type { LocalDate, Task } from '../../../core/types';
import { plural } from '../../../core/words';
import { Sheet } from '../../components/Sheet';
import { useFocusLanding } from '../../components/useFocusLanding';
import { Button } from '../../components/ds/Button';
import { DeleteQuestion } from '../../components/ds/DeleteQuestion';
import type { Act } from './model';

interface Props {
  /** Open one offs, read for Later (queries.ts laterData). */
  oneOffs: Task[];
  /** When each was last touched, in epoch ms (core/backlog.ts backlogTouches). */
  touches: Record<string, number>;
  on: LocalDate;
  act: Act;
  clock: PlanContext['clock'];
}

/** The card, or nothing while no one off is Later. */
export function OneOffsLater(props: Props) {
  const { on } = props;
  const [open, setOpen] = useState(false);
  const block = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();
  const later = props.oneOffs.filter((t) => isLater(t, on));
  // The sheet stays open once its last row is answered, saying so, rather than vanishing under focus.
  if (!later.length && !open) return null;
  const minutes = later.reduce((sum, t) => sum + minutesLeft(t), 0);
  const untouched = later
    .map((t) => untouchedSince(props.touches[t.id], on))
    .filter((d): d is string => !!d)
    .sort();
  const parts = [
    plural(later.length, 'task'),
    minutes ? formatMinutes(minutes) : '',
    untouched.length ? `${untouched.length} untouched since ${formatDate(untouched[0]!)}` : '',
  ];
  return (
    <section className="card stack8 goalcard" aria-labelledby={titleId}>
      <h3 id={titleId}>One offs</h3>
      {later.length > 0 && (
        <button
          ref={block}
          className="projblock ev-later"
          type="button"
          aria-haspopup="dialog"
          aria-label="Open Later for One offs"
          aria-describedby={descId}
          onClick={() => setOpen(true)}
        >
          <span>Later</span>
          <span id={descId} className="small">
            {parts.filter(Boolean).join(', ')}
          </span>
        </button>
      )}
      {open && (
        <LaterSheet
          {...props}
          later={later}
          onClose={() => {
            setOpen(false);
            setTimeout(() => block.current?.focus());
          }}
        />
      )}
    </section>
  );
}

type Answer = 'keep' | 'back' | 'delete';

function LaterSheet(props: Props & { later: Task[]; onClose(): void }) {
  const { act, clock, on } = props;
  const land = useFocusLanding();
  const root = useRef<HTMLDivElement>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const untouchedId = useId();
  const undatedId = useId();
  const btn = { size: 'compact' as const };
  const since = (t: Task) => untouchedSince(props.touches[t.id], on);
  // Longest parked first.
  const parked = [...props.later].sort((a, b) => (a.later_on! < b.later_on! ? -1 : a.later_on! > b.later_on! ? 1 : a.title.localeCompare(b.title)));
  const untouched = parked.filter(since);
  const undated = parked.filter((t) => !since(t) && !t.later_until);
  const oldest = untouched.map((t) => since(t)!).sort()[0];
  const line = (t: Task) => [untilWords(t.later_until), minutesLeft(t) ? formatMinutes(minutesLeft(t)) : ''].filter(Boolean).join(', ');

  const answer = (t: Task, how: Answer, group: 'untouched' | 'undated') => {
    const at = (group === 'untouched' ? untouched : undated).indexOf(t);
    // Not this row's own button, which is still there while the change saves.
    const same = `[data-answer="${how}-${group}"]:not([data-task="${t.id}"])`;
    land(
      () =>
        root.current?.querySelectorAll<HTMLElement>(same)[at] ??
        root.current?.querySelector<HTMLElement>('h3[tabindex]') ??
        root.current?.querySelector<HTMLElement>('h2'),
    );
    const text = how === 'keep' ? `Kept ${t.title}.` : how === 'back' ? `Brought ${t.title} back to One offs.` : `Deleted ${t.title}.`;
    return act(`later-${t.id}`, text, (w) =>
      how === 'keep'
        ? applyPlanChange(w, {
            writes: [
              {
                type: 'task',
                id: t.id,
                fields: { kept_at: nowInstant(clock) },
              },
            ],
          })
        : how === 'back'
          ? bringBack(w, [t.id])
          : closeTask(w, t.id, 'deleted', clock),
    );
  };

  const row = (t: Task, how: 'keep' | 'back', group: 'untouched' | 'undated') => (
    <div key={t.id} className="between strow laterrow">
      <span className="grow">
        <span className="lineblock">{t.title}</span>
        <span className="small quiet lineblock">{line(t)}</span>
      </span>
      <span className="row laterrowbtns">
        <Button
          {...btn}
          type="button"
          data-answer={`${how}-${group}`}
          data-task={t.id}
          aria-label={`${how === 'keep' ? 'Keep' : 'Bring back'}, ${t.title}`}
          onClick={() => void answer(t, how, group)}
        >
          {how === 'keep' ? 'Keep' : 'Bring back'}
        </Button>
        <Button
          {...btn}
          variant="icon"
          icon="bin"
          type="button"
          data-answer={`delete-${group}`}
          data-task={t.id}
          label={`Delete ${t.title}`}
          onClick={() => setDeleting(t.id)}
        />
      </span>
    </div>
  );

  /** The row, or in its place the question its bin asks. */
  const rowOrAsk = (t: Task, how: 'keep' | 'back', group: 'untouched' | 'undated') =>
    deleting === t.id ? (
      <DeleteQuestion
        key={t.id}
        what={t.title}
        onYes={() => void answer(t, 'delete', group).then(() => setDeleting(null))}
        onCancel={() => {
          setDeleting(null);
          land(() => root.current?.querySelector<HTMLElement>(`[data-answer="delete-${group}"][data-task="${t.id}"]`));
        }}
      />
    ) : (
      row(t, how, group)
    );

  return (
    <Sheet label="One offs, Later" onClose={props.onClose}>
      <div ref={root} className="stack8">
        <div className="between laterhead">
          <h2 tabIndex={-1}>One offs, Later</h2>
          <Button {...btn} type="button" onClick={props.onClose}>
            Close
          </Button>
        </div>
        {untouched.length > 0 && (
          <div className="stack8" role="group" aria-labelledby={untouchedId}>
            <h3 id={untouchedId} className="small strong" tabIndex={-1}>
              {`Untouched since ${formatDate(oldest!)}`}
            </h3>
            {untouched.map((t) => rowOrAsk(t, 'keep', 'untouched'))}
          </div>
        )}
        {undated.length > 0 && (
          <div className="stack8" role="group" aria-labelledby={undatedId}>
            <h3 id={undatedId} className="small strong" tabIndex={-1}>
              No date
            </h3>
            {undated.map((t) => rowOrAsk(t, 'back', 'undated'))}
          </div>
        )}
        {!untouched.length && !undated.length && <p className="small quiet">None without a date.</p>}
      </div>
    </Sheet>
  );
}
