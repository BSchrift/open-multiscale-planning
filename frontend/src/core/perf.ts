// How long the flows people use most take, as User Timing measures: each KPI in docs/performance.md is a measure of
// the same name, from its start event to its stop event. Always on, behind no flag: a start costs a map write, and only
// the last MEASURE_LIMIT measures are kept, so memory stays flat. The browser and Mac app tests read them with
// performance.getEntriesByType('measure'), the iPhone's from its check page, and the browser's DevTools and Safari's
// Web Inspector show them on their timelines.

/** Past this many, every measure is cleared: whoever reads them reads more often. */
export const MEASURE_LIMIT = 500;

/**
 * The iPhone's test page sets KEEP, and then the app also keeps each measure in KEPT, where the page reads them after
 * the session (PerfUITests.swift): XCUITest can't read the app's page itself. Each launch adds to what the launches
 * before it kept, until the test page clears it.
 */
export const KEEP = 'multiscale.perf.keep';
export const KEPT = 'multiscale.perf.kept';

const started = new Map<string, number>();
let measured = 0;
let lastDown = 0;
let keeping: [string, number][] | null | undefined;

function keep(name: string, value: number) {
  try {
    if (keeping === undefined) keeping = localStorage.getItem(KEEP) === '1' ? (JSON.parse(localStorage.getItem(KEPT) ?? '[]') as [string, number][]) : null;
    if (!keeping) return;
    keeping.push([name, Math.round(value * 10) / 10]);
    localStorage.setItem(KEPT, JSON.stringify(keeping));
  } catch {
    keeping = null;
  }
}

/** Remembers when the last pointer went down, so a click can be timed from its pointerdown. */
export function watchPointers(target: Pick<EventTarget, 'addEventListener'>): void {
  target.addEventListener('pointerdown', (event) => (lastDown = event.timeStamp), { capture: true, passive: true });
}
if (typeof window !== 'undefined') watchPointers(window);

/**
 * When the input behind an event began, on the performance timeline: a pointer's click from its pointerdown, and a key
 * or a keyboard's click (detail 0) from the event itself. Its own timestamp, so time spent waiting to run counts.
 */
export function inputTime(event: { type: string; timeStamp: number; detail?: number }): number {
  return event.type === 'click' && (event.detail ?? 0) > 0 && lastDown > 0 && lastDown <= event.timeStamp ? lastDown : event.timeStamp;
}

/** When the input being handled began, for an action that isn't handed its event. Now, outside one. */
export function inputNow(): number {
  const event = globalThis.event;
  return event ? inputTime(event) : performance.now();
}

function record(name: string, start: number, detail?: Record<string, unknown>) {
  // At the limit, what the page still holds decides, since a reader may have cleared them since: a test clears after
  // each action, and clearing under it would lose the action's first measures.
  if (++measured > MEASURE_LIMIT) {
    measured = performance.getEntriesByType('measure').length + 1;
    if (measured > MEASURE_LIMIT) {
      performance.clearMeasures();
      measured = 1;
    }
  }
  const end = performance.now();
  // From before this page's own start, such as the Control Center tap that launched the app: the timeline can't hold
  // it, so it's only kept for the iPhone's runner, apart from those with the app already running.
  if (start < 0) return keep(`${name}:launch`, end - start);
  performance.measure(name, { start, end, ...(detail ? { detail } : {}) });
  keep(name, end - start);
}

/** After the next frame is painted: the frame's callback runs before paint, and a message after it runs once it's done. */
function afterPaint(then: () => void) {
  const frame = globalThis.requestAnimationFrame ?? ((cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0));
  frame(() => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      then();
    };
    channel.port2.postMessage(null);
  });
}

export const perf = {
  /** Starts a KPI, at an event's timeStamp when there is one. A second start before its stop replaces the first. */
  start(name: string, at = performance.now()): void {
    started.set(name, at);
  },
  /** The start waiting for its stop, if any. */
  pending(name: string): number | undefined {
    return started.get(name);
  },
  cancel(name: string): void {
    started.delete(name);
  },
  /** Ends a KPI now. Nothing happens without a start, so a stop can sit wherever the result shows. */
  stop(name: string, detail?: Record<string, unknown>): void {
    const start = started.get(name);
    if (start === undefined) return;
    started.delete(name);
    record(name, start, detail);
  },
  /**
   * Ends a KPI once the next frame is painted, so the person can see the result. Its start is taken now, so keys typed
   * faster than frames are each measured.
   */
  stopAfterPaint(name: string, detail?: Record<string, unknown>): void {
    const start = started.get(name);
    if (start === undefined) return;
    started.delete(name);
    afterPaint(() => record(name, start, detail));
  },
  /** A measure whose start the caller kept, such as a push's first change. */
  measure(name: string, start: number, detail?: Record<string, unknown>): void {
    record(name, start, detail);
  },
  /** A mark once per page load, after the next frame: today:interactive, which the start KPIs end at. */
  markAfterPaint(name: string): void {
    if (started.has(`mark:${name}`) || performance.getEntriesByName(name, 'mark').length > 0) return;
    started.set(`mark:${name}`, 0);
    afterPaint(() => {
      const mark = performance.mark(name);
      // From the page's own start, its web view's navigation, as the browser runner times a start.
      keep(name, mark.startTime);
    });
  },
  /** For tests. */
  reset(): void {
    started.clear();
    measured = 0;
    keeping = undefined;
  },
};
