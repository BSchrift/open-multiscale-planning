// A crash or a freeze, as the apps' native code keeps it for telemetry's app.crash (docs/performance.md, Crashes), and what
// the app did before it, from the diagnostic log. Only what went wrong, the versions, and places in code and steps from
// fixed lists: never a message, or anything else a person could have written. The API holds each to the same forms.

import type { LogEntry } from './diagnosticLog';
import type { Attributes } from './telemetry';

/** A place in a binary, and how many of the samples were in it: 1 in a crash. */
export interface Place {
  binary: string;
  offset: number;
  count?: number;
}

/** One as native code keeps it until it's sent. What it couldn't read, it leaves out. */
export interface CrashReport {
  /** Random, so one sent twice counts once. */
  id: string;
  kind: 'crash' | 'hang';
  process?: 'app' | 'main' | 'renderer' | 'gpu' | 'utility';
  /** The Mach exception and the signal, as numbers. */
  exception?: number;
  signal?: number;
  code?: number;
  hangMs?: number;
  /** The app's, as it was then. */
  version?: string;
  build?: string;
  os?: string;
  day?: string;
  /** The thread that crashed, or the main one when it froze. */
  stack?: Place[];
}

/** Only where native code keeps crashes: the iPhone and the Mac. */
export interface Crashes {
  /** Those not sent yet. */
  waiting(): Promise<CrashReport[]>;
  /** The server has these, so they go. */
  sent(ids: string[]): Promise<void>;
  /** Whether to keep any, as Settings > Diagnostics says. Off, those waiting go too. */
  keep(on: boolean): Promise<void>;
}

/** Every screen's name, which is all a screen is called here (AREAS in ui/app/registry.tsx draws each). */
export const SCREENS = [
  'today', 'week', 'inbox', 'process', 'capture', 'search', 'task', 'practice', 'project', 'planning', 'plan', 'oneoffs', 'notes',
  'analytics', 'done', 'settings', 'setup',
] as const;
/** The errors named by their type. Any other is an Error. */
const ERRORS = [
  'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'InvalidStateError', 'AbortError', 'NotFoundError', 'NotReadableError',
  'NotAllowedError', 'NoModificationAllowedError', 'UnknownError', 'NetworkError', 'QuotaExceededError', 'SecurityError', 'DataCloneError',
  'TimeoutError', 'SyncError', 'SQLiteError',
] as const;
const STEPS = 12;
const STACK_PLACES = 30;
/** The most the API keeps of a stack, and of a trail. */
const STACK_CHARS = 1500;
const TRAIL_CHARS = 400;

/** What the app says it did in a run, newest last, and what ran. */
export interface Run {
  bundle?: string;
  build?: string;
  /** start:0,hidden:2,screen.settings:42: steps, each with the seconds into the run. */
  trail: string;
}

const STARTED = 'Started version ';
const BUILD = 'App build ';
const SAID = new Map<unknown, string>([['Shown', 'shown'], ['Hidden', 'hidden'], ['Offline', 'offline'], ['Back online', 'online']]);

function step({ level, source, message }: LogEntry): string | undefined {
  if (source === 'app') return message.startsWith(STARTED) ? 'start' : SAID.get(message);
  if (source === 'sync') return level === 'info' ? 'synced' : 'sync-failed';
  if (source === 'screen') return (SCREENS as readonly string[]).includes(message) ? `screen.${message}` : undefined;
  return level === 'error' ? `error.${ERRORS.find((name) => message.includes(name)) ?? 'Error'}` : undefined;
}

function runOf(entries: LogEntry[]): Run | undefined {
  const started = entries[0];
  if (!started?.message.startsWith(STARTED)) return undefined;
  const from = Date.parse(started.at);
  const steps: [string, number][] = [];
  for (const entry of entries) {
    const word = step(entry);
    if (!word) continue;
    const at = Math.min(Math.max(0, Math.floor((Date.parse(entry.last ?? entry.at) - from) / 1000)), 999_999_999);
    // The same again and again, such as syncs in the background, is one step, at its last.
    if (steps.at(-1)?.[0] === word) steps.pop();
    steps.push([word, Number.isFinite(at) ? at : 0]);
  }
  const shown = (steps.length > STEPS ? [steps[0]!, ...steps.slice(1 - STEPS)] : steps).map(([word, at]) => `${word}:${at}`);
  while (shown.join().length > TRAIL_CHARS) shown.splice(1, 1);
  const bundle = /^[\w.+-]{1,80}$/.exec(started.message.slice(STARTED.length))?.[0];
  const build = entries.find((e) => e.source === 'app' && e.message.startsWith(BUILD))?.message.slice(BUILD.length);
  return {
    ...(bundle ? { bundle } : {}),
    ...(build && /^\d{1,20}$/.test(build) ? { build } : {}),
    trail: shown.join(),
  };
}

const starts = (entries: LogEntry[]) => entries.flatMap((e, i) => (e.source === 'app' && e.message.startsWith(STARTED) ? [i] : []));

/** The run this page is in. */
export function thisRun(entries: LogEntry[]): Run | undefined {
  const at = starts(entries).at(-1);
  return at === undefined ? undefined : runOf(entries.slice(at));
}

/** The run before this one, which is the one that ended when something crashed. */
export function lastRun(entries: LogEntry[]): Run | undefined {
  const [from, to] = starts(entries).slice(-2);
  return from === undefined || to === undefined ? undefined : runOf(entries.slice(from, to));
}

/** Mach's exceptions and the signals, by number. */
const EXCEPTIONS = new Map<unknown, string>([[1, 'EXC_BAD_ACCESS'], [2, 'EXC_BAD_INSTRUCTION'], [3, 'EXC_ARITHMETIC'], [4, 'EXC_EMULATION'], [5, 'EXC_SOFTWARE'], [6, 'EXC_BREAKPOINT'], [10, 'EXC_CRASH'], [11, 'EXC_RESOURCE'], [12, 'EXC_GUARD'], [13, 'EXC_CORPSE_NOTIFY']]);
const SIGNALS = new Map<unknown, string>([[4, 'SIGILL'], [5, 'SIGTRAP'], [6, 'SIGABRT'], [8, 'SIGFPE'], [9, 'SIGKILL'], [10, 'SIGBUS'], [11, 'SIGSEGV'], [13, 'SIGPIPE'], [15, 'SIGTERM']]);
/** Our own binary: the iPhone app's. The Mac's is Electron, whose places say nothing of ours. */
const OURS = /^App(\.debug\.dylib)?\+/;
/** Where every thread begins. */
const OUTERMOST = /^(dyld|libdyld\.dylib|libsystem_pthread\.dylib)\+/;

/** Native code's report, checked as it's read: what isn't of its type is left out. */
export function crashAttributes(handed: CrashReport, run: Run | undefined): Attributes {
  const report: Partial<CrashReport> = typeof handed === 'object' && handed ? handed : {};
  // As the API holds every value, so nothing longer or with a space in it leaves the device either.
  const text = (value: unknown) => (typeof value === 'string' && /^[A-Za-z0-9._,/:+-]{1,80}$/.test(value) ? value : undefined);
  const whole = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(Math.round(value)) ? Math.round(value) : undefined);
  const places = (Array.isArray(report.stack) ? (report.stack as (Partial<Record<keyof Place, unknown>> | null)[]) : []).flatMap((place) => {
    const { binary, offset, count } = place ?? {};
    if (typeof binary !== 'string' || !Number.isSafeInteger(offset) || (offset as number) < 0) return [];
    const name = /^[\w.+-]{1,60}$/.test(binary) ? binary : 'unknown';
    return [`${name}+0x${(offset as number).toString(16)}:${Math.min(Math.max(1, whole(count) ?? 1), 999_999_999)}`];
  });
  // The innermost place first, as a crash comes. A freeze comes from where its thread began, so the other way up.
  if (OUTERMOST.test(places[0] ?? '') && !OUTERMOST.test(places.at(-1)!)) places.reverse();
  let stack = '';
  for (const place of places.slice(0, STACK_PLACES)) {
    if (stack.length + 1 + place.length > STACK_CHARS) break;
    stack += `${stack && ','}${place}`;
  }
  // Another build's run is another crash's.
  const before = run && (!run.build || !report.build || run.build === report.build) ? run : undefined;
  const fields: Record<string, string | number | undefined> = {
    'app.crash.id': text(report.id),
    'app.crash.kind': text(report.kind),
    'app.crash.process': text(report.process),
    'app.crash.exception': EXCEPTIONS.get(report.exception),
    'app.crash.signal': SIGNALS.get(report.signal),
    'app.crash.code': whole(report.code),
    'app.crash.hang_ms': whole(report.hangMs),
    'app.crash.version': text(report.version),
    'app.crash.build': text(report.build),
    'app.crash.bundle': before?.bundle,
    // MetricKit says iPhone OS 26.6.2 (23G90).
    'app.crash.os': /\d{1,5}(\.\d{1,5}){1,3}/.exec(typeof report.os === 'string' ? report.os : '')?.[0],
    'app.crash.day': text(report.day),
    'code.function': places.find((place) => OURS.test(place))?.replace(/:\d+$/, ''),
    'app.crash.stack': stack || undefined,
    'app.trail': before?.trail,
  };
  return Object.fromEntries(Object.entries(fields).filter((field): field is [string, string | number] => field[1] !== undefined));
}
