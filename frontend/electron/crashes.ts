// The Mac app's crashes, kept until telemetry has sent them (docs/performance.md, Crashes). Electron's own crash reporter
// writes a dump of the process that crashed, and uploads nothing. A dump holds pieces of the app's memory, which can hold
// what someone wrote, so it's kept where Time Machine doesn't look, in a folder only this person's account opens, read for
// the few numbers below and deleted. With Settings > Diagnostics off, none is made.

import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CrashReport } from '../src/core/crashes';

/** The most kept, and for how long. */
const KEPT = 10;
const KEPT_MS = 30 * 24 * 60 * 60_000;
/** More than any dump of ours, which are around a megabyte. */
const MAX_DUMP_BYTES = 64 << 20;

// The dump's format is Microsoft's minidump, as Crashpad writes one on a Mac: a list of streams, each with a number.
const MODULES = 4;
const EXCEPTION = 6;
const SYSTEM = 7;
const CRASHPAD = 0x43500001;
/** Where the running instruction's address is in a thread's registers, by the processor: arm64's pc, and x86-64's rip. */
const PC: Record<number, number> = { 12: 264, 9: 248 };

/** What a dump says of the crash. Throws on one that isn't a dump, and leaves out what it can't read. */
export function readDump(dump: Buffer): Omit<CrashReport, 'id' | 'kind'> {
  if (dump.toString('latin1', 0, 4) !== 'MDMP') throw new Error('Not a dump');
  const count = dump.readUInt32LE(8);
  const directory = dump.readUInt32LE(12);
  const streams = new Map<number, number>();
  for (let i = 0; i < Math.min(count, 100); i++) streams.set(dump.readUInt32LE(directory + i * 12), dump.readUInt32LE(directory + i * 12 + 8));
  /** A part that's missing or cut short says nothing, and the rest still does. */
  const part = <T>(stream: number, read: (at: number) => T): T | undefined => {
    const at = streams.get(stream);
    try {
      return at === undefined ? undefined : read(at);
    } catch {
      return undefined;
    }
  };
  const modules =
    part(MODULES, (at) =>
      Array.from({ length: Math.min(dump.readUInt32LE(at), 5000) }, (_, i) => {
        const module = at + 4 + i * 108;
        const name = dump.readUInt32LE(module + 20);
        return {
          base: Number(dump.readBigUInt64LE(module)),
          size: dump.readUInt32LE(module + 8),
          // The file alone: its folder can have the person's name in it.
          name: dump.toString('utf16le', name + 4, name + 4 + dump.readUInt32LE(name)).split('/').at(-1)!,
        };
      }),
    ) ?? [];
  const system = part(SYSTEM, (at) => ({ processor: dump.readUInt16LE(at), os: [8, 12, 16].map((n) => dump.readUInt32LE(at + n)) }));
  const exception = part(EXCEPTION, (at) => ({ type: dump.readUInt32LE(at + 8), code: dump.readUInt32LE(at + 12), registers: dump.readUInt32LE(at + 164) }));
  const offset = PC[system?.processor ?? -1];
  const pc = exception && offset !== undefined && exception.registers + offset + 8 <= dump.length ? Number(dump.readBigUInt64LE(exception.registers + offset)) : undefined;
  const place = pc === undefined ? undefined : modules.find(({ base, size }) => pc >= base && pc < base + size);
  // What the app told Crashpad of itself as it started, in pairs of strings.
  const said = new Map(
    part(CRASHPAD, (at) => {
      const pairs = dump.readUInt32LE(at + 40);
      const string = (where: number) => dump.toString('utf8', where + 4, where + 4 + dump.readUInt32LE(where));
      return Array.from({ length: Math.min(dump.readUInt32LE(pairs), 100) }, (_, i): [string, string] => [
        string(dump.readUInt32LE(pairs + 4 + i * 8)),
        string(dump.readUInt32LE(pairs + 8 + i * 8)),
      ]);
    }),
  );
  const version = said.get('_version');
  const build = said.get('build');
  const made = dump.readUInt32LE(20);
  return {
    ...(modules[0] ? { process: processOf(modules[0].name) } : {}),
    ...(exception ? { exception: exception.type, code: exception.code } : {}),
    ...(version ? { version } : {}),
    ...(build ? { build } : {}),
    ...(system ? { os: system.os.join('.') } : {}),
    ...(made ? { day: new Date(made * 1000).toISOString().slice(0, 10) } : {}),
    // One place: the rest of the stack takes the app's symbols to read.
    ...(place ? { stack: [{ binary: place.name.replaceAll(' ', '-').replace(/[()]/g, ''), offset: pc! - place.base }] } : {}),
  };
}

/** Electron runs each kind of process as a helper app of its own, named for it. */
function processOf(executable: string): NonNullable<CrashReport['process']> {
  if (!/ Helper/.test(executable)) return 'main';
  return /\(Renderer\)/.test(executable) ? 'renderer' : /\(GPU\)/.test(executable) ? 'gpu' : 'utility';
}

/**
 * The crashes kept. `dumps` is Crashpad's own folder, `file` where those read wait, and `start` starts the crash reporter.
 * That can't be stopped again before the app quits, but with its folder gone it makes no dump, and with it back it does.
 */
export function crashKeeper(deps: { dumps: string; file: string; now(): number; start(): void }) {
  const { dumps, file, now } = deps;
  interface Kept {
    on: boolean;
    reports: (CrashReport & { at: number })[];
  }
  const read = (): Kept => {
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept>;
      return { on: kept.on === true, reports: Array.isArray(kept.reports) ? kept.reports.filter((r) => typeof r?.id === 'string' && typeof r.at === 'number') : [] };
    } catch {
      // Not until the page says so, which it does as it opens.
      return { on: false, reports: [] };
    }
  };
  const write = (kept: Kept) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(kept), { mode: 0o600 });
  };
  const waitingDumps = () =>
    // Not new, where one is still being written.
    ['pending', 'completed'].flatMap((folder) => {
      try {
        return readdirSync(join(dumps, folder)).flatMap((name) => (name.endsWith('.dmp') ? [join(dumps, folder, name)] : []));
      } catch {
        return [];
      }
    });
  const drop = () => rmSync(dumps, { recursive: true, force: true });
  let started = false;
  const begin = () => {
    // Crashpad makes its folders only as it starts.
    for (const folder of ['', 'new', 'pending', 'completed', 'attachments']) mkdirSync(join(dumps, folder), { recursive: true, mode: 0o700 });
    chmodSync(dumps, 0o700);
    if (!started) deps.start();
    started = true;
  };

  return {
    /** As the app opens, before the page has said anything: as it last said. */
    open(): void {
      if (read().on) begin();
      else drop();
    },
    waiting(): CrashReport[] {
      const kept = read();
      if (!kept.on) return [];
      for (const path of waitingDumps()) {
        let report: Omit<CrashReport, 'id' | 'kind'> = {};
        try {
          const dump = readFileSync(path);
          if (dump.length <= MAX_DUMP_BYTES) report = readDump(dump);
        } catch {
          // One that can't be read still says there was a crash.
        }
        rmSync(path, { force: true });
        kept.reports.push({ id: randomBytes(6).toString('hex'), kind: 'crash', ...report, at: now() });
      }
      kept.reports = kept.reports.filter(({ at }) => now() - at < KEPT_MS).slice(-KEPT);
      write(kept);
      return kept.reports.map(({ at: _, ...report }) => report);
    },
    sent(ids: readonly string[]): void {
      const kept = read();
      write({ ...kept, reports: kept.reports.filter(({ id }) => !ids.includes(id)) });
    },
    keep(on: boolean): void {
      const kept = read();
      if (on) begin();
      else drop();
      if (kept.on !== on || (!on && kept.reports.length > 0)) write({ on, reports: on ? kept.reports : [] });
    },
  };
}
