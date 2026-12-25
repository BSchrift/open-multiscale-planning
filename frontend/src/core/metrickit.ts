// MetricKit's reports on the iPhone, as the native plugin hands them over (ios/App/App/EnergyPlugin.swift), turned into telemetry's
// app.energy.daily and app.energy.exception attributes. The plugin reads MetricKit's typed measurements, so every
// number arrives in seconds or bytes whatever the phone's region; this side names them and finds the frame to blame.

import type { Attributes } from './telemetry';

/** One day of the app's use as MetricKit totals it: seconds and bytes. */
export interface MetricDay {
  /** The day it covers, as yyyy-mm-dd. */
  day: string;
  cpuSeconds?: number;
  gpuSeconds?: number;
  cellularBytes?: number;
  wifiBytes?: number;
  foregroundSeconds?: number;
  backgroundSeconds?: number;
  hangSeconds?: number;
}

/** A frame of MetricKit's call stack tree (MXCallStackTree's JSON). */
interface Frame {
  binaryName?: string;
  offsetIntoBinaryTextSegment?: number;
  sampleCount?: number;
  subFrames?: Frame[];
}

/** iOS stopping the app for using too much CPU in the background, or writing too much to disk. */
export interface MetricException {
  kind: 'cpu' | 'disk';
  cpuSeconds?: number;
  diskBytes?: number;
  callStackTree?: { callStacks?: { threadAttributed?: boolean; callStackRootFrames?: Frame[] }[] };
}

export interface MetricReports {
  daily: MetricDay[];
  exceptions: MetricException[];
}

export const round = (value: number) => Math.round(value * 100) / 100;

export function dailyAttributes(day: MetricDay): Attributes {
  const numbers: [string, number | undefined][] = [
    ['energy.cpu_seconds', day.cpuSeconds],
    ['energy.gpu_seconds', day.gpuSeconds],
    ['energy.cellular_bytes', day.cellularBytes],
    ['energy.wifi_bytes', day.wifiBytes],
    ['energy.foreground_seconds', day.foregroundSeconds],
    ['energy.background_seconds', day.backgroundSeconds],
    ['energy.hang_seconds', day.hangSeconds],
  ];
  // The plugin's JSON is checked as it's read: a number of the wrong type is left out, as is one too large to round.
  const finite = numbers.filter((entry): entry is [string, number] => Number.isFinite(entry[1])).map(([key, value]) => [key, round(value)] as const);
  return {
    ...(typeof day.day === 'string' ? { 'energy.day': day.day } : {}),
    ...Object.fromEntries(finite.filter(([, value]) => Number.isFinite(value))),
  };
}

/** The binaries our own code is built into: the app, the widgets and the share sheet, each named as its Xcode target. */
const OURS = /^(App|CaptureWidget|ShareExtension)(\.debug\.dylib)?$/;

/**
 * The function of ours that did the most work, as its binary and offset, such as CaptureWidget+0x28a3c, which the
 * build's symbols turn into a name; the binary says whether it was the app or its widgets. MetricKit roots an exception's
 * stacks at what started the work, most often the Swift runtime's start of a task, which says nothing, so this looks
 * below it, counting for each of our functions the samples no other of ours below it accounts for. Where none of ours
 * was sampled, the system function most of the work was in. Never the rest of the stack, or any names in it.
 */
export function topFrame(tree: MetricException['callStackTree']): string | undefined {
  // Read as untyped JSON: a report of another shape gives no frame rather than stopping telemetry.
  const framesOf = (frames: unknown): Frame[] => (Array.isArray(frames) ? frames.filter((frame) => !!frame && typeof frame === 'object') : []);
  const count = (f: Frame) => (typeof f.sampleCount === 'number' ? f.sampleCount : 0);
  const place = ({ binaryName, offsetIntoBinaryTextSegment: offset }: Frame) =>
    typeof binaryName === 'string' && binaryName && Number.isSafeInteger(offset) && offset! >= 0 ? `${binaryName}+0x${offset!.toString(16)}` : undefined;
  const stacks: unknown = tree?.callStacks;
  const roots = Array.isArray(stacks) ? stacks.flatMap((stack) => framesOf(stack?.callStackRootFrames)) : [];

  const ours = { name: '', own: -Infinity };
  // The samples under these frames that functions of ours account for.
  const visit = (frames: Frame[]): number =>
    frames.reduce((sum, frame) => {
      const below = visit(framesOf(frame.subFrames));
      const name = place(frame);
      if (!name || !OURS.test(frame.binaryName!)) return sum + below;
      const own = count(frame) - below;
      if (own > ours.own) Object.assign(ours, { name, own });
      return sum + Math.max(count(frame), below);
    }, 0);
  visit(roots);
  if (ours.name) return ours.name;

  let deepest: string | undefined;
  for (let frames = roots; frames.length > 0; ) {
    const most = frames.reduce((best, frame) => (count(frame) > count(best) ? frame : best));
    deepest = place(most) ?? deepest;
    frames = framesOf(most.subFrames);
  }
  return deepest;
}

export function exceptionAttributes(exception: MetricException): Attributes {
  const frame = topFrame(exception.callStackTree);
  const cpu = Number.isFinite(exception.cpuSeconds) ? round(exception.cpuSeconds!) : NaN;
  const disk = Number.isFinite(exception.diskBytes) ? Math.round(exception.diskBytes!) : NaN;
  return {
    // Always there, so the event still groups by kind.
    'energy.exception.kind': typeof exception.kind === 'string' ? exception.kind : 'unknown',
    ...(Number.isFinite(cpu) ? { 'energy.exception.cpu_seconds': cpu } : {}),
    ...(Number.isFinite(disk) ? { 'energy.exception.disk_bytes': disk } : {}),
    ...(frame ? { 'code.function': frame } : {}),
  };
}
