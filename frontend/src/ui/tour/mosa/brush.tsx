// One brush for the whole cat: smooth lines through a few points, thick and thin as a brush leaves them.

/** A point, and how much of the brush is down there: 1 unless said, and a point at each end. */
export type Point = readonly [x: number, y: number, press?: number];

const n = (v: number) => +v.toFixed(2);

/** Bézier segments through the points, each corner rounded by its neighbours. */
function through(points: readonly Point[], closed: boolean): string {
  const at = (i: number) => (closed ? points[(i + points.length) % points.length]! : points[Math.max(0, Math.min(i, points.length - 1))]!);
  return Array.from({ length: closed ? points.length : points.length - 1 }, (_, i) => {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    return `C${n(b[0] + (c[0] - a[0]) / 6)} ${n(b[1] + (c[1] - a[1]) / 6)} ${n(c[0] - (d[0] - b[0]) / 6)} ${n(c[1] - (d[1] - b[1]) / 6)} ${n(c[0])} ${n(c[1])}`;
  }).join('');
}

const from = ([x, y]: Point) => `${n(x)} ${n(y)}`;

/** A filled shape. */
export const shape = (points: readonly Point[]) => `M${from(points[0]!)}${through(points, true)}Z`;

/** A brush stroke, so wide at its widest: down one side of the points and back up the other. Its ends are square, or round. */
export function stroke(points: readonly Point[], width: number, round = false): string {
  const side = (way: 1 | -1) =>
    points.map(([x, y, press], i): Point => {
      const a = points[Math.max(0, i - 1)]!;
      const b = points[Math.min(points.length - 1, i + 1)]!;
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const by = (way * width * (press ?? (i % (points.length - 1) ? 1 : 0.15))) / 2 / long;
      return [x - (b[1] - a[1]) * by, y + (b[0] - a[0]) * by];
    });
  const back = side(-1).reverse();
  const out = side(1);
  const cap = (a: Point, b: Point) => (round ? `A${[0, 0].fill(n(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2)).join(' ')} 0 0 0 ${from(b)}` : `L${from(b)}`);
  return `M${from(out[0]!)}${through(out, false)}${cap(out.at(-1)!, back[0]!)}${through(back, false)}${cap(back.at(-1)!, out[0]!)}Z`;
}

/** Part of a curve, from so far along its length to so far, 0 to 1: a mark across a tail, or the dark end of one. */
export function part(points: readonly Point[], start: number, end: number): Point[] {
  const far = [0];
  for (const [i, [x, y]] of points.slice(1).entries()) far.push(far[i]! + Math.hypot(x - points[i]![0], y - points[i]![1]));
  const at = (t: number): Point => {
    const along = t * far.at(-1)!;
    const i = Math.min(Math.max(far.findIndex((d) => d >= along) - 1, 0), points.length - 2);
    const u = (along - far[i]!) / (far[i + 1]! - far[i]!);
    const [a, b, c, d] = [points[Math.max(0, i - 1)]!, points[i]!, points[i + 1]!, points[Math.min(points.length - 1, i + 2)]!];
    const bend = (k: 0 | 1) => b[k] + (u * (c[k] - a[k] + u * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + u * (3 * (b[k] - c[k]) + d[k] - a[k])))) / 2;
    return [bend(0), bend(1), (b[2] ?? 1) + ((c[2] ?? 1) - (b[2] ?? 1)) * u];
  };
  const steps = Math.max(2, Math.ceil((end - start) * 16));
  return Array.from({ length: steps + 1 }, (_, i) => at(start + ((end - start) * i) / steps));
}

/** A path in one of her colours. */
export const fill = (d: string, colour: string, key?: string) => <path key={key} d={d} fill={`var(--m-${colour})`} />;
