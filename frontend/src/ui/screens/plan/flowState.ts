// Where planning ahead is up to: the step, the steps continued from and opened, the note, and what changed so far with
// each change's reverse. The Plan page, the flow and the More line all read it, so it's one store rather than
// per-component state. It's kept on this device, and all but the changes are shared with your other devices through
// settings.plan_progress, so planning begun on one resumes on another: the newer of the two wins, and either is over
// once its stretch is planned, on any device.
//
// Released apps read the same key on the same origin, and know the step only as a number over their own steps: Look
// back or Start, Practices, Projects, Time and Finish. So that number is still written beside the step's key, and a
// number one of them has moved since wins over the key.

import { useSyncExternalStore } from 'react';
import { currentStretch } from '../../../core/plan';
import type { CadenceSettings, PlanChange } from '../../../core/plan';
import type { Instant, LocalDate, PlanProgress } from '../../../core/types';
import type { HeldStep } from '../../app/undoHistory';

export type StepKey = 'start' | 'goals' | 'practices' | 'projects' | 'inbox' | 'finish';

/** Each step as a released app numbers it. The Inbox is new, so it reads as Projects, the step before it. */
const OLD_NUMBER: Record<StepKey, number> = { start: 0, goals: 0, practices: 1, projects: 2, inbox: 2, finish: 4 };

export interface Change {
  /** One line per thing changed: a later change to the same thing replaces it. */
  key: string;
  text: string;
  /** What takes this change back. Lines a released app wrote have none. */
  reverse?: PlanChange;
  /**
   * For a change that's in the undo history too: the rest of its step, so that its Undo is checked as Cmd+Z's is, however
   * long after, and in a window opened since.
   */
  step?: Pick<HeldStep, 'id' | 'at' | 'name' | 'subject' | 'wrote'>;
  /** The line this one replaced, which its Undo puts back. */
  prev?: Change | null;
}

export interface PlanFlow {
  begun: boolean;
  /** The step in a released app's numbering. */
  step: number;
  stepKey: StepKey | null;
  /** Steps continued from. */
  done: StepKey[];
  /** Steps opened, so Finish can name any never looked at. */
  seen: StepKey[];
  note: string;
  changes: Change[];
  /** Started again after ending a plan early, so there's a stretch to look back on rather than a first one. */
  restart: boolean;
  /** The day this planning began, which a first plan's stretch starts on. */
  begunOn: LocalDate | null;
  /** The Inbox's items when its step was continued from, so weekly planning can tell whether any came in since. */
  inbox: string[] | null;
  /** The start of the stretch being planned. Once that stretch is planned, on any device, this planning is over. */
  for: LocalDate | null;
  /** When the step, the done marks or the note last changed here, to weigh against another device's. */
  at: Instant | null;
}

// Own keys only: a step synced from another device could be named like one of an object's own, such as toString.
const isStep = (s: unknown): s is StepKey => typeof s === 'string' && Object.hasOwn(OLD_NUMBER, s);

const KEY = 'multiscale.plan.flow';
const EMPTY: PlanFlow = {
  begun: false,
  step: 0,
  stepKey: null,
  done: [],
  seen: [],
  note: '',
  changes: [],
  restart: false,
  begunOn: null,
  inbox: null,
  for: null,
  at: null,
};
const now = () => new Date().toISOString();
const listeners = new Set<() => void>();
let lastRaw: string | null = null;
let last: PlanFlow = EMPTY;

/** While its tutorial has planning open to be looked at, where it is isn't kept, and what was kept is as it was. */
let looking = false;

function raw(): string | null {
  if (looking) return lastRaw;
  try {
    return localStorage.getItem(KEY);
  } catch {
    return lastRaw;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const textOrNull = (v: unknown) => (typeof v === 'string' ? v : null);

/**
 * The flow as stored, field by field: a field of another type, from another version or a cut-short write, reads as
 * nothing begun for that field. Fields this version doesn't know are kept, for the versions that wrote them.
 */
export function flowOf(stored: string | null): PlanFlow {
  let parsed: unknown = null;
  try {
    parsed = stored ? JSON.parse(stored) : null;
  } catch {
    // Unreadable: nothing begun.
  }
  const f: Record<string, unknown> = { ...EMPTY, ...(isObject(parsed) ? parsed : {}) };
  return {
    ...f,
    begun: typeof f.begun === 'boolean' ? f.begun : EMPTY.begun,
    step: typeof f.step === 'number' && Number.isFinite(f.step) ? f.step : EMPTY.step,
    stepKey: isStep(f.stepKey) ? f.stepKey : null,
    done: Array.isArray(f.done) ? f.done.filter(isStep) : [],
    seen: Array.isArray(f.seen) ? f.seen.filter(isStep) : [],
    note: typeof f.note === 'string' ? f.note : EMPTY.note,
    changes: Array.isArray(f.changes) ? f.changes.filter((c): c is Change => isObject(c) && typeof c.key === 'string' && typeof c.text === 'string') : [],
    restart: typeof f.restart === 'boolean' ? f.restart : EMPTY.restart,
    begunOn: textOrNull(f.begunOn),
    inbox: Array.isArray(f.inbox) && f.inbox.every((id) => typeof id === 'string') ? (f.inbox as string[]) : null,
    for: textOrNull(f.for),
    at: textOrNull(f.at),
  };
}

export function readFlow(): PlanFlow {
  const now = raw();
  if (now !== lastRaw) {
    lastRaw = now;
    last = flowOf(now);
  }
  return last;
}

export function writeFlow(patch: Partial<PlanFlow>): void {
  const next = JSON.stringify({ ...readFlow(), ...patch });
  try {
    if (!looking) localStorage.setItem(KEY, next);
  } catch {
    // Storage can be blocked; the flow still works for this session.
  }
  lastRaw = next;
  last = JSON.parse(next) as PlanFlow;
  for (const notify of listeners) notify();
}

/**
 * Planning starts over at its first step. A released app's Finish resets only the fields it knows, so this clears the
 * rest too.
 */
export function beginFlow(patch: Partial<PlanFlow> = {}): void {
  writeFlow({ begun: true, step: 0, stepKey: null, done: [], seen: [], inbox: null, for: null, at: now(), ...patch });
}

/** The step to show, of those on offer: its key, unless a released app has moved the step since. */
export function stepOf(flow: PlanFlow, steps: readonly StepKey[]): StepKey {
  if (flow.stepKey && OLD_NUMBER[flow.stepKey] === flow.step && steps.includes(flow.stepKey)) return flow.stepKey;
  const n = Math.trunc(Number(flow.step)) || 0;
  return n <= 0 ? steps[0]! : n === 1 ? 'practices' : n === 2 ? 'projects' : 'finish';
}

export function goToStep(key: StepKey): void {
  const { seen } = readFlow();
  writeFlow({ stepKey: key, step: OLD_NUMBER[key], seen: seen.includes(key) ? seen : [...seen, key], at: now() });
}

export function markDone(key: StepKey): void {
  const { done } = readFlow();
  if (!done.includes(key)) writeFlow({ done: [...done, key], at: now() });
}

/**
 * Notes a change for Finish's "What changed", with what takes it back. Going on, as a slider does, keeps the first
 * reverse, so its Undo goes back to before it began.
 */
export function logChange(key: string, text: string, reverse?: PlanChange, goingOn = false, step?: Change['step']): void {
  const { changes } = readFlow();
  const before = changes.find((c) => c.key === key) ?? null;
  const entry: Change = goingOn && before?.reverse ? { ...before, text } : reverse ? { key, text, reverse, ...(step ? { step } : {}), prev: before } : { key, text };
  writeFlow({ changes: [...changes.filter((c) => c.key !== key), entry] });
}

/** Takes a change's line off once its Undo has run, putting back the line it replaced. */
export function unlogChange(key: string): void {
  const { changes } = readFlow();
  const entry = changes.find((c) => c.key === key);
  writeFlow({ changes: [...changes.filter((c) => c.key !== key), ...(entry?.prev ? [entry.prev] : [])] });
}

/** Leaves a change's line with no Undo, once that was refused: what it changed has been changed since. */
export function keepChange(key: string): void {
  writeFlow({ changes: readFlow().changes.map((c) => (c.key === key ? { key, text: c.text } : c)) });
}

/** The note, as you leave the field, when it's shared. */
export const settleNote = () => writeFlow({ at: now() });

// Space of any kind, including U+0085, which trim() leaves.
const AROUND = /^[\s\p{White_Space}]+|[\s\p{White_Space}]+$/gu;

/** The note as it's saved and shared: without the space around it, or null when it holds nothing else. */
export const savedNote = (note: string): string | null => note.replace(AROUND, '') || null;

/** What's shared of planning with your other devices, or null until it knows the stretch it's for. */
export function progressOf(flow: PlanFlow): PlanProgress | null {
  if (!flow.begun || !flow.for || !flow.stepKey || !flow.at) return null;
  return { for: flow.for, step: flow.stepKey, done: flow.done, seen: flow.seen, begun_on: flow.begunOn, note: savedNote(flow.note), at: flow.at };
}


/**
 * This device's planning with another device's progress brought in: the newer of the two. Planning whose stretch is
 * planned is over, and progress from before the stretch under way began is left behind. It writes nothing.
 */
export function withProgress(flow: PlanFlow, settings: CadenceSettings & { plan_progress?: PlanProgress | null }, on: LocalDate): PlanFlow {
  const last = settings.plan_stretch.last_planned;
  const planned = (start: LocalDate | null) => !!start && !!last && last >= start;
  const own = flow.begun && planned(flow.for) ? EMPTY : flow;
  const p = settings.plan_progress;
  // Another device's, as synced: progress of another shape is left behind rather than read.
  if (typeof p?.for !== 'string' || typeof p.at !== 'string' || !isStep(p.step)) return own;
  if (planned(p.for) || p.for < (currentStretch(settings, on)?.start ?? '')) return own;
  if (own.begun && (own.at ?? '') >= p.at) return own;
  return {
    ...own,
    begun: true,
    for: p.for,
    stepKey: p.step,
    step: OLD_NUMBER[p.step],
    done: Array.isArray(p.done) ? p.done.filter(isStep) : [],
    seen: Array.isArray(p.seen) ? p.seen.filter(isStep) : [],
    begunOn: typeof p.begun_on === 'string' ? p.begun_on : own.begunOn,
    note: typeof p.note === 'string' ? p.note : own.note,
    at: p.at,
    // Another stretch's changes and Inbox aren't this one's.
    ...(own.for !== p.for ? { changes: [], inbox: null, restart: false } : {}),
  };
}

/** Takes up withProgress's view on this device, so planning goes on from it here. */
export function adoptProgress(settings: CadenceSettings & { plan_progress?: PlanProgress | null }, on: LocalDate): void {
  const flow = readFlow();
  const view = withProgress(flow, settings, on);
  if (view !== flow) writeFlow(view);
}

/** Back to nothing begun, once a plan is finished. */
export const resetFlow = () => writeFlow(EMPTY);

/**
 * From its first step, for a look round, with what was noted and changed before still there to see. Nobody is told: it's
 * called as planning is first drawn, and only planning is to know.
 */
export function lookRound({ note, changes }: PlanFlow): void {
  looking = true;
  last = { ...EMPTY, note, changes };
  lastRaw = JSON.stringify(last);
}

/** Over: planning is where it was. */
export function looked(): void {
  if (!looking) return;
  looking = false;
  for (const notify of listeners) notify();
}

/** They've begun to plan in it: it goes on from the step they're at, with what was kept, here or on another device. */
export function goOn(settings: CadenceSettings & { plan_progress?: PlanProgress | null }, on: LocalDate): void {
  if (!looking) return;
  const at = readFlow();
  looked();
  adoptProgress(settings, on);
  if (!readFlow().begun) beginFlow();
  const was = readFlow();
  const both = (key: 'seen' | 'done') => [...new Set([...was[key], ...at[key]])];
  writeFlow({ begunOn: was.begunOn ?? on, for: at.for, seen: both('seen'), done: both('done') });
  if (at.stepKey) goToStep(at.stepKey);
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};

export function usePlanFlow(): PlanFlow {
  return useSyncExternalStore(subscribe, readFlow);
}
