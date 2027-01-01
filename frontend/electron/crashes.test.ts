import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crashKeeper, readDump } from './crashes';
import { dumpOf } from './crashes-testing';

describe('a dump', () => {
  it('says which process crashed, in what, where, and what the app was', () => {
    expect(readDump(dumpOf())).toEqual({
      process: 'renderer', exception: 1, code: 2, version: '0.1.1798000000', build: '1798000000', os: '15.5.0', day: '2027-01-01',
      stack: [{ binary: 'Electron-Framework', offset: 0x1c20 }],
    });
    for (const [name, process] of [['Multiscale', 'main'], ['Multiscale Helper', 'utility'], ['Multiscale Helper (GPU)', 'gpu'], ['Multiscale Staging Helper (Renderer)', 'renderer']]) {
      expect(readDump(dumpOf({ executable: `/Applications/${name}` })).process).toBe(process);
    }
    expect(readDump(dumpOf({ processor: 9 })).stack).toEqual([{ binary: 'Electron-Framework', offset: 0x1c20 }]);
  });

  it('leaves out what it lacks, and never names a folder or the memory in it', () => {
    expect(readDump(dumpOf({ streams: [4] }))).toEqual({ process: 'renderer', day: '2027-01-01' });
    expect(readDump(dumpOf({ pc: 0x9_0000_0000n }))).not.toHaveProperty('stack');
    expect(readDump(dumpOf({ processor: 5 }))).not.toHaveProperty('stack');
    expect(JSON.stringify(readDump(dumpOf()))).not.toMatch(/someone|Paint/);
  });

  it('cut short anywhere, says less or is refused, and never hangs', () => {
    const whole = dumpOf();
    for (let end = 0; end < whole.length; end += 7) {
      try {
        expect(JSON.stringify(readDump(whole.subarray(0, end)))).not.toContain('Paint');
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
      }
    }
  });
});

describe('the crashes kept', () => {
  let home: string;
  let at: number;
  const start = vi.fn();
  const keeper = () => crashKeeper({ dumps: join(home, 'Crashes'), file: join(home, 'data', 'crashes.json'), now: () => at, start });
  const crash = (name: string, dump = dumpOf()) => writeFileSync(join(home, 'Crashes', 'pending', `${name}.dmp`), dump, { mode: 0o600 });
  const dumps = () => (existsSync(join(home, 'Crashes')) ? readdirSync(join(home, 'Crashes'), { recursive: true }).filter((f) => String(f).endsWith('.dmp')) : 'no folder');
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'crashes-'));
    at = Date.parse('2027-01-01T12:00:00Z');
    start.mockClear();
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('are read once the page asks, their dumps deleted, and wait until they are sent', () => {
    const first = keeper();
    first.open();
    first.keep(true);
    crash('one');
    const [report, ...more] = first.waiting();
    expect(more).toEqual([]);
    expect(report).toMatchObject({ kind: 'crash', process: 'renderer', id: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect(dumps()).toEqual([]);
    // The app quits before they're sent.
    const second = keeper();
    second.open();
    expect(second.waiting()).toEqual([report]);
    second.sent(['another']);
    expect(second.waiting()).toEqual([report]);
    second.sent([report!.id]);
    expect(second.waiting()).toEqual([]);
  });

  it('are in a folder and a file that only this account opens', () => {
    const k = keeper();
    k.keep(true);
    crash('one');
    k.waiting();
    expect(statSync(join(home, 'Crashes')).mode & 0o777).toBe(0o700);
    expect(statSync(join(home, 'data', 'crashes.json')).mode & 0o777).toBe(0o600);
  });

  it("that can't be read are deleted all the same, and say only that there was one", () => {
    const k = keeper();
    k.keep(true);
    crash('torn', Buffer.from('Paint the fence'));
    crash('empty', Buffer.alloc(0));
    expect(k.waiting()).toEqual([1, 2].map(() => ({ id: expect.any(String), kind: 'crash' })));
    expect(dumps()).toEqual([]);
  });

  it('are none until the page asks for them, and none once turned off, with no folder for a dump', () => {
    const k = keeper();
    k.open();
    expect(start).not.toHaveBeenCalled();
    expect(dumps()).toBe('no folder');
    k.keep(true);
    expect(start).toHaveBeenCalledOnce();
    crash('read');
    expect(k.waiting()).toHaveLength(1);
    crash('unread');
    k.keep(false);
    expect(dumps()).toBe('no folder');
    expect(k.waiting()).toEqual([]);
    expect(readFileSync(join(home, 'data', 'crashes.json'), 'utf8')).toBe('{"on":false,"reports":[]}');
    // Off at the next start too, where a dump left by anything goes.
    mkdirSync(join(home, 'Crashes', 'pending'), { recursive: true });
    crash('left');
    const next = keeper();
    next.open();
    expect(dumps()).toBe('no folder');
    // Turned on again, the reporter that runs already has its folders back.
    k.keep(true);
    expect(start).toHaveBeenCalledOnce();
    expect(dumps()).toEqual([]);
    expect(k.waiting()).toEqual([]);
  });

  it('are the last ten, for thirty days', () => {
    const k = keeper();
    k.keep(true);
    for (let i = 0; i < 12; i++) crash(String(i));
    expect(k.waiting()).toHaveLength(10);
    at += 30 * 24 * 60 * 60_000;
    expect(k.waiting()).toEqual([]);
  });
});
