// The numbers behind the performance KPIs (docs/performance.md): each sample set's percentiles, and whether a change made
// one slower: the samples differ (Mann-Whitney, p < 0.01), and its median or its p95 is more than 10% over the other's
// and more than the KPI's floor. The PR check and the nightly ask it twice, of fresh samples, and call a KPI slower only
// when both agree.

export interface Summary {
  n: number;
  p50: number;
  p95: number;
  p99: number;
}

/** The nearest-rank percentile: the smallest sample with at least q of them at or below it. */
export function percentile(samples: readonly number[], q: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)]!;
}

const tenth = (x: number) => Math.round(x * 10) / 10;

export function summarize(samples: readonly number[]): Summary {
  return { n: samples.length, p50: tenth(percentile(samples, 0.5)), p95: tenth(percentile(samples, 0.95)), p99: tenth(percentile(samples, 0.99)) };
}

/**
 * What an action typically takes: the average of the middle 80% of its samples. Chance moves it less than the median,
 * which jumps a whole frame when about half of the samples were drawn in the next one, as Capture's openings on desktop
 * have been since 24 December 2026.
 */
export function typical(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const cut = Math.floor(sorted.length / 10);
  const middle = sorted.slice(cut, sorted.length - cut);
  return tenth(middle.reduce((sum, x) => sum + x, 0) / middle.length);
}

/** The standard normal's distribution function, by Abramowitz and Stegun 7.1.26: within 1.5e-7. */
function normal(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * k - 1.453152027) * k + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** The two-sided p-value of the Mann-Whitney U test, by the normal approximation with ties corrected for. */
export function mannWhitney(a: readonly number[], b: readonly number[]): number {
  const all = [...a.map((v) => ({ v, a: true })), ...b.map((v) => ({ v, a: false }))].sort((x, y) => x.v - y.v);
  const n = all.length;
  let rankA = 0;
  let ties = 0;
  for (let i = 0; i < n; ) {
    let j = i;
    while (j < n && all[j]!.v === all[i]!.v) j++;
    const rank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (all[k]!.a) rankA += rank;
    const t = j - i;
    ties += t * t * t - t;
    i = j;
  }
  const [n1, n2] = [a.length, b.length];
  const u = rankA - (n1 * (n1 + 1)) / 2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (n + 1 - ties / (n * (n - 1))));
  if (sigma === 0) return 1;
  const z = (Math.abs(u - (n1 * n2) / 2) - 0.5) / sigma;
  return Math.min(1, 2 * (1 - normal(Math.max(0, z))));
}

/**
 * The builds in the order one round times them: each round starts one further on, so each build gets every place as often.
 * Going back and forth instead would keep the middle one of three always just after another, whose first samples are the
 * slowest: it typed in Capture on the phone a third slower at p95 than the same build timed last.
 */
export const inTurn = <T>(builds: readonly T[], round: number): T[] => builds.map((_, i) => builds[(i + round) % builds.length]!);

/**
 * Waits for a long setup for as long as it gets on: until left() is 0, or it hasn't gone down for stuckMs. A slow runner
 * takes twice as long as a fast one over the same work, so one limit on the whole of it fails a setup that's only slow.
 */
export async function untilDone(
  what: string,
  left: () => Promise<number>,
  { stuckMs, now = Date.now, wait = () => new Promise<void>((r) => void setTimeout(r, 1000)) }: { stuckMs: number; now?(): number; wait?(): Promise<void> },
): Promise<void> {
  const all = await left();
  for (let [least, since, n] = [all, now(), all]; n > 0; n = await left()) {
    if (n < least) [least, since] = [n, now()];
    if (now() - since >= stuckMs) throw new Error(`${what} got no further in ${stuckMs / 1000} s: ${n} of ${all} left`);
    await wait();
  }
}

export type Verdict = 'slower' | 'faster' | 'unchanged';

/** The percentiles compared, p95 first: the one a change is told by when both moved. */
const COMPARED = { p95: 0.95, p50: 0.5 };
export type At = keyof typeof COMPARED;

/** How after compares with before, by the rule above. at is the percentile that says so, and change its change, as a fraction of before's. */
export function compare(before: readonly number[], after: readonly number[], floorMs: number): { verdict: Verdict; p: number; at: At; change: number } {
  const p = mannWhitney(before, after);
  const over = (x: readonly number[], y: readonly number[]) =>
    (Object.keys(COMPARED) as At[]).find((at) => {
      const [from, to] = [percentile(x, COMPARED[at]), percentile(y, COMPARED[at])];
      return p < 0.01 && to > from * 1.1 && to - from > floorMs;
    });
  const slower = over(before, after);
  const faster = over(after, before);
  const at = slower ?? faster ?? 'p95';
  const [b, a] = [percentile(before, COMPARED[at]), percentile(after, COMPARED[at])];
  return { verdict: slower ? 'slower' : faster ? 'faster' : 'unchanged', p, at, change: b > 0 ? a / b - 1 : 0 };
}
