// The icon's committed pictures are what the one drawing makes, and the iPhone's asset names each of its three versions.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { draw, picture, PICTURES } from './app-icon';

const root = join(import.meta.dirname, '..');
/** A PNG's rows, unpacked, so the check doesn't hang on how a Node release packs them. */
function rows(png: Buffer): Buffer {
  const data: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  return inflateSync(Buffer.concat(data));
}

describe('the app icon', () => {
  it.each(PICTURES)('$path is what app-icon.ts draws', (p) => {
    const [committed, drawn] = [readFileSync(join(root, p.path)), picture(p)];
    // The header, for its size and whether it has an alpha channel, then the pixels.
    expect(committed.subarray(0, 33).equals(drawn.subarray(0, 33))).toBe(true);
    expect(rows(committed).equals(rows(drawn))).toBe(true);
  });

  it('has a light, a dark and a tinted version on the iPhone', () => {
    const asset = JSON.parse(readFileSync(join(root, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json'), 'utf8')) as {
      images: { filename: string; appearances?: { value: string }[] }[];
    };
    expect(asset.images.map((i) => [i.appearances?.[0]?.value ?? 'any', i.filename])).toEqual([
      ['any', 'AppIcon-512@2x.png'],
      ['dark', 'AppIcon-dark.png'],
      ['tinted', 'AppIcon-tinted.png'],
    ]);
  });

  it('leaves the dark version’s ground to iOS, and draws the tinted one in greys', () => {
    expect([...draw('dark', 64).subarray(0, 4)]).toEqual([0, 0, 0, 0]);
    const tinted = draw('tinted', 64);
    for (let i = 0; i < tinted.length; i += 4) expect([tinted[i], tinted[i + 3]]).toEqual([tinted[i + 1], 255]);
  });
});
