// The app's icon, drawn once for the iPhone and the Mac. After changing the drawing, run
// `node scripts/app-icon.ts` and commit the pictures; app-icon.test.ts checks they're what it draws.
//
//   iPhone       full bleed, which iOS cuts to its own shape. Its dark version leaves the ground to iOS, and its tinted
//                one is greyscale, which iOS colours.
//   Mac          in macOS's rounded tile, on its icon grid. The menu bar's icon is a template of its own (electron/assets).
//                shortcut: one look, since a .icns holds no other; a dark and a tinted Mac icon need Icon Composer's file
//                and Xcode 26, so add them once the release builds with it.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

type Rgb = readonly [number, number, number];
/** A box with rounded corners, in the drawing's own 1024 by 1024. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  /** None cuts through to the ground, which keeps one box apart from the next where their colours are as light as each other. */
  fill?: Rgb;
  /** In the tinted version, which has no colour. */
  grey?: Rgb;
}

const rgb = (hex: number): Rgb => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const SIDE = 1024;
const INK = rgb(0x1e2126);

/** A square on the mark's one corner, its inner corners following the outer one's. */
const square = (inset: number, side: number, radius: number, fill?: Rgb, grey?: Rgb): Box => ({
  x: 192 + inset,
  y: 832 - inset - side,
  width: side,
  height: side,
  radius,
  ...(fill && grey ? { fill, grey } : {}),
});
/**
 * A day in a week in a goal, on the large square of Apple's icon grid. The one place the three kinds' colours stand
 * together (tokens.css, dark, as they sit on ink).
 */
const MARK: readonly Box[] = [
  square(0, 640, 152, rgb(0xb1a3ec), rgb(0x8a8a8a)),
  square(44, 456, 120),
  square(80, 384, 92, rgb(0x72b3e3), rgb(0xbdbdbd)),
  square(124, 236, 64),
  square(160, 164, 40, rgb(0x5cc4be), rgb(0xffffff)),
];

/** macOS's tile inside the 1024 it leaves an icon, and the tile's corners. */
const TILE = { inset: 102, side: 820, radius: 184 };
/** The tinted version's ground, as Apple draws it, top to bottom. */
const TINTED_GROUND = [rgb(0x313131), rgb(0x141414)] as const;

export type Version = 'light' | 'dark' | 'tinted' | 'tile';

/** How much of a pixel at (x, y) a box covers, 0 to 1, by its distance from the box's edge. */
function covers(b: Box, x: number, y: number, unit: number): number {
  const dx = Math.abs(x - b.x - b.width / 2) - b.width / 2 + b.radius;
  const dy = Math.abs(y - b.y - b.height / 2) - b.height / 2 + b.radius;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - b.radius;
  return Math.max(0, Math.min(1, 0.5 - out / unit));
}

/** The icon's pixels, RGBA, at `size` by `size`. */
export function draw(version: Version, size: number): Buffer {
  const unit = SIDE / size;
  const pixels = Buffer.alloc(size * size * 4);
  const scale = version === 'tile' ? TILE.side / SIDE : 1;
  const at = version === 'tile' ? TILE.inset : 0;
  const mark = MARK.map((b) => ({ ...b, x: at + b.x * scale, y: at + b.y * scale, width: b.width * scale, height: b.height * scale, radius: b.radius * scale }));
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const [x, y] = [(i + 0.5) * unit, (j + 0.5) * unit];
      const t = y / SIDE;
      const ground: Rgb = version === 'tinted' ? (TINTED_GROUND[0].map((v, k) => v + (TINTED_GROUND[1][k]! - v) * t) as unknown as Rgb) : INK;
      let color = ground;
      let alpha = version === 'dark' ? 0 : version === 'tile' ? covers({ x: at, y: at, width: TILE.side, height: TILE.side, radius: TILE.radius }, x, y, unit) : 1;
      for (const b of mark) {
        const c = covers(b, x, y, unit);
        if (c === 0) continue;
        const fill = version === 'tinted' ? b.grey : b.fill;
        if (!fill) {
          color = color.map((v, k) => v + (ground[k]! - v) * c) as unknown as Rgb;
          if (version === 'dark') alpha *= 1 - c;
          continue;
        }
        const over = c + alpha * (1 - c);
        color = color.map((v, k) => (fill[k]! * c + v * alpha * (1 - c)) / over) as unknown as Rgb;
        alpha = over;
      }
      const k = (j * size + i) * 4;
      // Nothing there is nothing, whatever the ground's colour.
      if (alpha > 0) pixels.set([...color.map(Math.round), Math.round(alpha * 255)], k);
    }
  }
  return pixels;
}

/** A PNG of RGBA pixels, or of RGB where the App Store refuses an icon with an alpha channel. */
function png(pixels: Buffer, size: number, alpha: boolean): Buffer {
  const channels = alpha ? 4 : 3;
  const rows = Buffer.alloc(size * (size * channels + 1));
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) pixels.copy(rows, j * (size * channels + 1) + 1 + i * channels, (j * size + i) * 4, (j * size + i) * 4 + channels);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, alpha ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('sRGB', Buffer.from([0])), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const IOS = 'ios/App/App/Assets.xcassets/AppIcon.appiconset';
/** Every picture of the icon, under frontend/. */
export const PICTURES: readonly { path: string; version: Version; size: number; alpha: boolean }[] = [
  { path: `${IOS}/AppIcon-512@2x.png`, version: 'light', size: 1024, alpha: false },
  { path: `${IOS}/AppIcon-dark.png`, version: 'dark', size: 1024, alpha: true },
  { path: `${IOS}/AppIcon-tinted.png`, version: 'tinted', size: 1024, alpha: false },
  { path: 'electron/assets/icon.png', version: 'tile', size: 1024, alpha: true },
];

export const picture = (p: (typeof PICTURES)[number]): Buffer => png(draw(p.version, p.size), p.size, p.alpha);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  for (const p of PICTURES) writeFileSync(join(root, p.path), picture(p));
}
