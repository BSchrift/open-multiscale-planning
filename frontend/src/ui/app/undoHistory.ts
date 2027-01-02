// The undo history: the last changes made on this device since the window opened, so Cmd+Z can step back through them
// after their toasts have gone, and Shift+Cmd+Z forward again. It lives in memory and goes with the window, on sign-out
// and on switching account. Each step keeps the reverse its change returned and what the change wrote, and
// core/undo.ts checks it before each undo or redo, so nothing changed since, here or by a sync, is overwritten.
//
//   const history = createUndoHistory({ db, clock, sync: appSync.syncNow });
//   history.push({ name: 'Mark done', words: 'Marked Renew passport done.', subject: { type: 'task', id }, reverse, wrote });
//   toast.show(undoMessage(await history.undo()));

import { createContext, useContext } from 'react';
import type { Clock } from '../../core/clock';
import type { Db } from '../../core/db';
import { applyPlanChange } from '../../core/plan';
import type { PlanChange, RecordWrite } from '../../core/plan';
import { getRecord, newId, transact } from '../../core/records';
import type { Writer } from '../../core/records';
import type { RecordType } from '../../core/types';
import { checkUndo, mergeWrites, readWrote } from '../../core/undo';
import type { Refusal } from '../../core/undo';

/** How long a toast offers Undo. A step older than that syncs before its check. */
export const TOAST_UNDO_MS = 5000;
/** How long an undo waits for that sync, on a connection that hangs. */
export const UNDO_SYNC_MS = 3000;
/** How many changes back it goes. */
export const UNDO_STEPS = 50;
/** Changes from one control closer together than this, such as arrow presses on a slider, are one step. */
const QUICK_MS = 1000;

export interface UndoStep {
  /** The verb from the glossary, which the Mac and iPad menus name: 'Mark done', 'Delete task', 'Move'. */
  name: string;
  /** The first sentence of the change's toast: 'Marked Renew passport done.' */
  words: string;
  /** What it was done to. A refusal names its title as it is then, or a block's task's or practice's. */
  subject: { type: RecordType; id: string };
  /** What the change returned from applyPlanChange. */
  reverse: PlanChange;
  /** readWrote of that reverse, in the change's own transaction. */
  wrote: RecordWrite[];
  /** For a change its screen undoes with its own code: runs that, and returns the reverse for a redo, or null for none. */
  apply?: (w: Writer) => Promise<PlanChange | null>;
  /** Puts back what the screen showed, while that screen is open. */
  after?: () => void;
  /** The control that made it, such as an estimate slider, so quick changes from it are one step. */
  control?: string;
  /** Goes on from the newest step by the same control, however long since, as arrow steps in a row on the timeline do. */
  continues?: boolean;
}

/** A step as the history keeps it. */
export interface HeldStep extends UndoStep {
  id: string;
  /** When it was done, or undone for a redo. */
  at: number;
}

export type UndoOutcome =
  | { kind: 'done'; redo: boolean; step: UndoStep }
  | { kind: 'refused'; redo: boolean; reason: Refusal; title: string | null }
  | { kind: 'empty'; redo: boolean }
  | { kind: 'failed'; redo: boolean };

/** What the toast says after an undo or a redo. */
export function undoMessage(outcome: UndoOutcome): string {
  const verb = outcome.redo ? 'redo' : 'undo';
  if (outcome.kind === 'done') return `${outcome.redo ? 'Redid' : 'Undid'}: ${outcome.step.words}`;
  if (outcome.kind === 'empty') return `Nothing to ${verb}.`;
  if (outcome.kind === 'failed') return `Couldn't ${verb}. Try again.`;
  return outcome.reason === 'past' ? `Can't ${verb}: that time has gone by.` : `Can't ${verb}: ${outcome.title ?? 'it'} changed since.`;
}

/** The subject's title as it is now. A block has none, so it's its task's or practice's. */
async function titleOf(w: Writer, { type, id }: UndoStep['subject']): Promise<string | null> {
  const record = (await getRecord(w.sql, type, id)) as { title?: unknown; task_id?: string | null; practice_id?: string | null } | undefined;
  if (typeof record?.title === 'string') return record.title;
  if (record?.task_id) return titleOf(w, { type: 'task', id: record.task_id });
  if (record?.practice_id) return titleOf(w, { type: 'practice', id: record.practice_id });
  return null;
}

export function createUndoHistory(deps: { db: Db; clock: Clock; sync: () => Promise<unknown> }) {
  const { db, clock } = deps;
  const undos: HeldStep[] = [];
  let redos: HeldStep[] = [];
  /** Those undone, by id, so one asked for twice is undone once. */
  const undone = new Set<string>();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  // One undo or redo at a time, so two quick presses take two steps.
  let queue: Promise<unknown> = Promise.resolve();
  // Counts new changes and clears, so an undo that waited through one leaves no redo behind it.
  let changes = 0;

  /**
   * Undoes the newest step, or redoes the newest undone. A step that fails its checks leaves the history; one that
   * couldn't be saved stays, to try again. showing: from
   * its toast, still up, so the step isn't older than its toast however long the mouse or focus has held it. picked: that
   * step, as push returned it, rather than the newest. Its checks are all it needs, so it can have been kept elsewhere, as
   * planning a stretch keeps them, and be one this history never had or has let go.
   */
  async function take(redo: boolean, showing = false, picked?: HeldStep): Promise<UndoOutcome> {
    const at = undos.findIndex((x) => x.id === picked?.id);
    const step = !picked ? (redo ? redos : undos).pop() : at >= 0 ? undos.splice(at, 1)[0] : undone.has(picked.id) ? undefined : picked;
    if (!step) return { kind: 'empty', redo };
    const place = picked ? at : (redo ? redos : undos).length;
    const before = changes;
    // So a change another device has already sent is checked against. Offline, or with no answer in a moment, the check goes
    // ahead without it: the next undo waits for this one.
    if (!showing && clock.now() - step.at > TOAST_UNDO_MS) await Promise.race([deps.sync().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, UNDO_SYNC_MS))]);
    const result = await transact(db, clock, async (w) => {
      const checked = await checkUndo(w, step.reverse, step.wrote, clock, step.at);
      if (typeof checked === 'string') return { refused: checked, title: await titleOf(w, step.subject) };
      const reverse = step.apply ? await step.apply(w) : await applyPlanChange(w, checked);
      return { refused: null, reverse, wrote: reverse ? await readWrote(w.sql, reverse) : [] };
    }).catch((error: unknown) => console.error('An undo failed', error));
    if (!result) {
      // Back where it was, but for one that was never in the history, or a redo a change made since has let go.
      if (place >= 0 && (!redo || changes === before)) (redo ? redos : undos).splice(place, 0, step);
      tell();
      return { kind: 'failed', redo };
    }
    if (result.refused) {
      tell();
      return { kind: 'refused', redo, reason: result.refused, title: result.title };
    }
    // The other way is the reverse this returned, applied as it is: a step's own code runs only for its first undo.
    if (result.reverse?.writes.length && (redo || changes === before)) {
      const { name, words, subject, control } = step;
      (redo ? undos : redos).push({ name, words, subject, reverse: result.reverse, wrote: result.wrote, id: newId(clock), at: clock.now(), ...(control ? { control } : {}) });
    }
    if (!redo) {
      undone.add(step.id);
      step.after?.();
    }
    tell();
    return { kind: 'done', redo, step };
  }

  const inTurn = (redo: boolean, showing?: boolean, picked?: HeldStep) => {
    const run = queue.then(() => take(redo, showing, picked));
    queue = run.catch(() => undefined);
    return run;
  };

  return {
    /** What marking a task done changed, while that's still the finish it has, so unmarking it can give back its time. */
    marked: (task: { id: string; done_at?: string | null }): PlanChange | undefined =>
      undos.findLast((step) => step.wrote.some((w) => w.type === 'task' && w.id === task.id && !!task.done_at && w.fields.done_at === task.done_at))?.reverse,
    /** Records a change, and returns the step as kept, for undoing that one. A new change empties the redo list. */
    push(step: UndoStep): HeldStep | undefined {
      if (!step.apply && step.reverse.writes.length === 0) return undefined;
      const now = clock.now();
      const last = undos.at(-1);
      const goesOn = step.continues || now - (last?.at ?? 0) < QUICK_MS;
      if (last && step.control && last.control === step.control && !last.apply && !step.apply && goesOn) {
        // Newest first, so the reverse ends on the values from before the first.
        undos[undos.length - 1] = {
          ...step,
          id: newId(clock),
          at: now,
          reverse: { writes: [...step.reverse.writes, ...last.reverse.writes] },
          wrote: mergeWrites([...last.wrote, ...step.wrote]),
        };
      } else {
        undos.push({ ...step, id: newId(clock), at: now });
        if (undos.length > UNDO_STEPS) undos.shift();
      }
      redos = [];
      changes++;
      tell();
      return undos.at(-1);
    },
    undo: (options: { showing?: boolean; step?: HeldStep } = {}) => inTurn(false, options.showing, options.step),
    redo: () => inTurn(true),
    /** The names of the next undo and redo, for the Mac's Edit menu and the iPad's. */
    next: () => ({ undo: undos.at(-1)?.name ?? null, redo: redos.at(-1)?.name ?? null }),
    /** Calls back on each change to the history. Returns what stops it. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Empties it, as on sign-out or switching account. */
    clear(): void {
      undos.length = 0;
      redos = [];
      changes++;
      tell();
    },
  };
}

export type UndoHistory = ReturnType<typeof createUndoHistory>;

/** The window's history, from AppProvider. */
export const UndoHistoryContext = createContext<UndoHistory | null>(null);

export function useUndoHistory(): UndoHistory | null {
  return useContext(UndoHistoryContext);
}
