// Her head, from the front, with everything that moves on it given: where she looks, how open each eye is, how each ear is
// turned, and what her mouth is doing. Units as in ../Face.tsx: hundredths of the head's width, from between the eyes.

import type { ReactNode } from 'react';
import { fill, shape, stroke } from './brush';
import type { Point } from './brush';

export interface HeadPose {
  /** Which way she looks, each -1 to 1, right and down. */
  look?: readonly [number, number];
  /** How far her whole face is turned that way. */
  turn?: readonly [number, number];
  /** How open her eyes are, 1 to 0, together or each. */
  open?: number | readonly [number, number];
  /** Pupils: 0.5 a slit, 1 as usual, 1.35 wide. */
  pupil?: number;
  /** Each ear, in degrees: out to the side is positive, forward negative. */
  ears?: readonly [number, number];
  /** A yawn, 0 to 1. */
  yawn?: number;
  /** Her tongue, 0 to 1. */
  tongue?: number;
}

const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** An eye's opening, for the viewer's right one: nearly round, with its inner corner a little lower and its outer one raised. The upper lid lies just over the top of the iris. */
const UPPER: readonly Point[] = [[-9.6, 3.2], [-8.3, -2.2], [-3.7, -6.5], [2.8, -7.1], [7.8, -4.5], [9.7, 0]];
const LOWER: readonly Point[] = [[9.7, 0], [8, 5.6], [2.7, 8.9], [-3.8, 8.6], [-8.4, 5.8], [-9.6, 3.2]];
/** Where the lids meet when they're shut. */
const SHUT: readonly Point[] = [[-9.6, 3.2], [-6.9, 5.4], [-2.6, 6.7], [2.9, 6.2], [7.2, 3.8], [9.7, 0]];

function Eye({ side, x, y, look, open, pupil, lid, id }: { side: 1 | -1; x: number; y: number; look: readonly [number, number]; open: number; pupil: number; lid: string; id: string }): ReactNode {
  const upper = UPPER.map(([px, py], i): Point => [mix(SHUT[i]![0], px, open), mix(SHUT[i]![1], py, open)]);
  const [px, py] = [look[0] * 2.3 * side, look[1] * 1.8 - 0.2];
  return (
    <g transform={`translate(${x} ${y}) scale(${side} 1)`}>
      {/* Pale skin from the inner corner round under the eye: the same on both, so they match whatever fur is beside them. */}
      {fill(shape([[-11.3, 4.4], [-10, 0.4], [-6, -1], [0, 0], [8, -2], [11.5, 1], [9.6, 7.4], [2.8, 11.2], [-4.6, 10.8], [-9.6, 8]]), 'fur')}
      {open < 0.98 && fill(shape([...UPPER.map(([a, b]): Point => [a * 1.05, b * 1.07]), ...[...SHUT].reverse().slice(1, -1)]), lid)}
      {open > 0.04 && (
        <>
          <clipPath id={id}>
            <path d={shape([...upper, ...LOWER.slice(1, -1)])} />
          </clipPath>
          <g clipPath={`url(#${id})`}>
            <rect x="-12" y="-11" width="24" height="22" fill="var(--m-iris)" />
            <ellipse cx={px * 0.5} cy={py * 0.5} rx="6.9" ry="6.8" fill="var(--m-iris-2)" />
            <ellipse cx={px} cy={py} rx={4.5 * pupil} ry={6.1 * (0.85 + pupil * 0.15)} fill="var(--m-ink)" />
            <circle cx={px - 2.9 * side} cy={py - 2.7} r="1.9" fill="#fff" />
          </g>
          {fill(stroke(LOWER.map(([a, b], i): Point => [a, b, i % 5 ? 1 : 0.8]), 1.25), 'ink')}
        </>
      )}
      {fill(stroke(upper.map(([a, b], i): Point => [a, b, i % 5 ? 1 : 0.6]), 2, true), 'ink')}
    </g>
  );
}

const HEAD: Point[] = [[-16, -49], [0, -51], [16, -48.5], [39, -36], [50.5, -14], [50.5, 6], [43.5, 20], [30, 32.6], [16.4, 42.8], [0, 46], [-16.4, 42.8], [-30, 32.6], [-43.5, 20], [-50.5, 6], [-50.5, -14], [-39, -36]];

export function Head({ look = [0, 0], turn = [look[0] * 0.6, look[1] * 0.6], open = 1, pupil = 1, ears = [0, 0], yawn = 0, tongue = 0, weight = 1.6, id }: HeadPose & { weight?: number; /** One of its own for each head on the page. */ id: string }): ReactNode {
  const [ol, or] = typeof open === 'number' ? [open, open] : open;
  const [tx, ty] = [turn[0] * 4, turn[1] * 4];
  // A yawn squeezes the eyes shut and pushes the chin down.
  const drop = yawn * 17;
  const head = HEAD.map(([x, y]): Point => [x * (1 - yawn * 0.03), y > 30 ? y + drop * Math.min(1, (y - 30) / 14) : y]);
  const at = `translate(${tx} ${ty})`;
  return (
    <g>
      <g transform={`rotate(${-ears[0]} -32 -26)`}>
        {fill(shape([[-49, -10], [-56, -28], [-62, -48], [-63, -60], [-57, -66], [-47, -63], [-29, -55], [-13, -46], [-20, -24]]), 'tabby')}
        {fill(shape([[-48, -16], [-54.6, -32], [-59.6, -48], [-59.8, -58], [-54, -61.6], [-46, -58.6], [-32, -51], [-22, -43], [-32, -28]]), 'pink')}
        {fill(shape([[-48, -16], [-54, -30], [-59, -46], [-59.4, -55], [-52, -46], [-46, -34], [-41, -23]]), 'sand')}
        {fill(stroke([[-38, -25], [-41, -35], [-39, -46]], 3), 'fur')}
        {fill(stroke([[-12, -46], [-29, -55], [-47, -63, 0.8], [-57, -66], [-63, -60], [-62, -48, 0.9], [-56, -28, 0.8], [-50, -10, 0.4]], 3.2 * weight), 'line')}
      </g>
      <g transform={`rotate(${ears[1]} 32 -26)`}>
        {fill(shape([[49, -10], [57, -30], [60, -52], [57, -68], [50, -72], [41, -67], [27, -57], [14, -43], [20, -24]]), 'tabby')}
        {fill(shape([[48, -16], [55, -32], [57.4, -52], [54.4, -65], [49, -67.6], [41, -62], [29, -52], [21, -43], [32, -28]]), 'pink')}
        {fill(stroke([[38, -25], [42, -36], [41, -48]], 3), 'fur')}
        {fill(stroke([[11, -46], [27, -57], [41, -67, 0.8], [50, -72], [57, -68], [60, -52, 0.9], [57, -30, 0.8], [50, -10, 0.4]], 3.4 * weight), 'line')}
      </g>
      {fill(shape(head), 'fur')}
      {/* The cap: sand over one eye and tabby over the other, both stopping short of it. */}
      {fill(shape([[-49.5, -20], [-47, -28], [-39, -36.5], [-22, -46], [-10, -49], [-9, -36], [-11, -24], [-13, -14], [-18, -15], [-25, -17], [-33, -15.6], [-40, -17]]), 'sand')}
      {fill(shape([[-49.5, -21], [-46, -29], [-38, -37.5], [-22, -47], [-19, -38], [-26, -33], [-30, -26], [-38, -25]]), 'tabby')}
      {fill(shape([[4, -50], [17, -48.6], [39.6, -36.6], [51, -15], [51, -3], [44, -1.6], [35, -1], [22, 1], [12, 1], [9, -4], [3, -20]]), 'tabby')}
      {fill(shape([[-15, -49], [0, -51], [13, -49.4], [10, -41], [4, -36], [4, -27], [-1, -32], [-4, -29], [-8, -32], [-10, -27], [-14, -38]]), 'orange')}
      <g transform={at}>
        {fill(shape([[-8, 5], [-15, 11.4], [-27, 13], [-33.6, 17.6], [-31, 24], [-26, 29], [-19, 34.6], [-9, 36], [1, 33], [11, 34], [19, 30.6], [25, 25.6], [27.6, 18.6], [21, 12.4], [12, 7.4], [2, 2]]), 'ginger')}
        {fill(shape([[-8, -4], [0, -10], [8, -10], [7, 4], [5, 13], [1, 18], [-4, 16], [-7.6, 7]]), 'sand')}
        {fill(shape([[2, -16], [10, -12], [10.6, -2], [10.4, 7], [7.6, 14.6], [5, 9], [3, 0]]), 'tabby')}
      </g>
      {fill(shape([[-3, -33], [2, -27], [3, -20], [4, -12], [1, -5], [-4, 4], [-8, -3], [-12, -11], [-10, -20], [-9, -28]]), 'fur')}
      {fill(stroke([[-13, -29, 0.3], [-15.5, -21], [-13, -12]], 5.4), 'orange')}
      {fill(shape([[-26, -45], [-17, -46], [-11, -39], [-12, -33], [-10, -25], [-15, -29], [-17, -34], [-21, -35]]), 'ink')}
      {fill(shape([[9, -47.6], [16, -46], [15, -39], [12.4, -34], [14, -27], [11.4, -20], [11, -11], [7, -15], [3.6, -24], [6, -31], [5, -39]]), 'ink')}
      {fill(shape([[14.6, -42], [22, -40.6], [22.4, -33], [23.6, -27], [19, -18], [14.6, -22], [12, -29], [13, -36]]), 'ink')}
      {fill(stroke([[38, -5, 0.2], [43, -5.6], [48, -3, 0.4]], 4.4), 'ink')}
      {fill(stroke([[-16, -49], [0, -51], [16, -48.5]], 2.2 * weight), 'line')}
      {fill(stroke([[-53.4, -20, 0.5], [-51.4, -12, 0.8], ...head.slice(5, 14).reverse().map(([x, y]): Point => [x, y, 0.9]), [51.4, -12, 0.8], [53.6, -20, 0.5]], 3.3 * weight), 'line')}
      <g transform={at}>
        <Eye side={-1} x={-22} y={-0.4} look={look} open={ol} pupil={pupil} lid="sand" id={`${id}l`} />
        <Eye side={1} x={22} y={-0.4} look={look} open={or} pupil={pupil} lid="tabby" id={`${id}r`} />
        {yawn > 0.03 && (
          <>
            {fill(shape([[-9 - yawn * 5, 34], [0.6, 32], [10 + yawn * 5, 34], [9 + yawn * 4, 38 + drop * 0.9], [0.6, 40 + drop * 1.15], [-8 - yawn * 4, 38 + drop * 0.9]]), 'ink')}
            {fill(shape([[-6, 36 + drop * 0.75], [0.6, 34 + drop * 0.45], [7, 36 + drop * 0.75], [5, 39 + drop], [0.6, 39.6 + drop * 1.05], [-4, 39 + drop]]), 'pink')}
            {fill(shape([[-7 - yawn * 2, 34.4], [-4.4 - yawn * 2, 34.4], [-5.6 - yawn * 2, 34.4 + yawn * 7]]), 'fur')}
            {fill(shape([[8 + yawn * 2, 34.4], [5.4 + yawn * 2, 34.4], [6.8 + yawn * 2, 34.4 + yawn * 7]]), 'fur')}
          </>
        )}
        {tongue > 0.03 && fill(shape([[-3.6, 36], [4.8, 36], [5, 38 + tongue * 7], [0.6, 39 + tongue * 10], [-3.8, 38 + tongue * 7]]), 'pink')}
        {fill(shape([[-7, 24], [0, 22.5], [8, 24], [6, 29], [1, 32], [-5, 29]]), 'nose')}
        {fill(stroke([[0.7, 31, 0.6], [0.8, 34.5, 0.8], [-3.6, 38 - yawn * 3], [-10 - yawn * 4, 36.6 - yawn * 2]], 2.2), 'ink')}
        {fill(stroke([[0.8, 34.5, 0.8], [5.4, 38 - yawn * 3], [11.5 + yawn * 4, 36 - yawn * 2]], 2.2), 'ink')}
        {fill(shape([[18.6, 35], [23, 32], [24.6, 33.4], [21, 36.8]]), 'ginger')}
        <path d="M-24 20h0M-17 24.6h0M-27.6 25h0M-20 29h0M18 21h0M22.6 25h0" stroke="var(--m-rust)" strokeWidth="1.9" strokeLinecap="round" opacity="0.6" />
        {fill(stroke([[-31, 22, 0.3], [-49, 17], [-74, 21, 0.1]], 2.6), 'whisker')}
        {fill(stroke([[-30, 27, 0.3], [-48, 27], [-69, 36, 0.1]], 2.6), 'whisker')}
        {fill(stroke([[31, 22, 0.3], [49, 17], [74, 21, 0.1]], 2.6), 'whisker')}
        {fill(stroke([[30, 27, 0.3], [48, 27], [69, 36, 0.1]], 2.6), 'whisker')}
      </g>
    </g>
  );
}
