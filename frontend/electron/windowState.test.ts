import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { opening, readWindowState, writeWindowState } from './windowState';

const USUAL = { width: 1360, height: 900 };
const LEAST = { width: 900, height: 600 };
const LAPTOP = { x: 0, y: 25, width: 1470, height: 891 };
const SECOND = { x: 1470, y: 0, width: 2560, height: 1415 };

describe('where the window opens', () => {
  it('takes the usual size on a first launch', () => {
    expect(opening(null, USUAL, LEAST, [LAPTOP])).toEqual({ ...USUAL, fullScreen: false });
  });

  it('goes back to where it was, on a second display too, and to full screen', () => {
    const bounds = { x: 1700, y: 200, width: 1200, height: 800 };
    expect(opening({ bounds, fullScreen: false }, USUAL, LEAST, [LAPTOP, SECOND])).toEqual({ ...bounds, fullScreen: false });
    expect(opening({ bounds, fullScreen: true }, USUAL, LEAST, [LAPTOP, SECOND])).toEqual({ ...bounds, fullScreen: true });
  });

  it('keeps its size but not its place once that display is gone', () => {
    const bounds = { x: 1700, y: 200, width: 1200, height: 800 };
    expect(opening({ bounds, fullScreen: false }, USUAL, LEAST, [LAPTOP])).toEqual({ width: 1200, height: 800, fullScreen: false });
  });

  it('is placed afresh when too little of its top is on a display to drag it by', () => {
    for (const at of [{ x: 1400, y: 200 }, { x: -1150, y: 200 }, { x: 100, y: 910 }, { x: 100, y: -300 }]) {
      expect(opening({ bounds: { ...at, width: 1200, height: 800 }, fullScreen: false }, USUAL, LEAST, [LAPTOP])).not.toHaveProperty('x');
    }
  });

  it('is never larger than its display nor smaller than the window may be', () => {
    expect(opening({ bounds: { x: 1500, y: 20, width: 2500, height: 1400 }, fullScreen: false }, USUAL, LEAST, [LAPTOP])).toEqual({ width: 1470, height: 891, fullScreen: false });
    expect(opening({ bounds: { x: 10, y: 30, width: 300, height: 200 }, fullScreen: false }, USUAL, LEAST, [LAPTOP])).toEqual({ x: 10, y: 30, ...LEAST, fullScreen: false });
  });
});

describe('the kept state', () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'window-state-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads back what was kept, and nothing from a file that is missing or damaged', () => {
    const file = join(dir, 'window.json');
    expect(readWindowState(file)).toBeNull();
    const state = { bounds: { x: 1, y: 2, width: 1000, height: 700 }, fullScreen: true };
    writeWindowState(file, state);
    expect(readWindowState(file)).toEqual(state);
    for (const bad of ['', '{', '[]', '{"bounds":{"x":1}}', '{"bounds":{"x":1,"y":2,"width":"9","height":3},"fullScreen":true}', '{"bounds":{"x":1,"y":2,"width":9,"height":3}}']) {
      writeFileSync(file, bad);
      expect(readWindowState(file), bad).toBeNull();
    }
  });
});
