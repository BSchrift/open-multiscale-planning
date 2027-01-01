/** A dump laid out as Crashpad writes one on a Mac, with only what's read of it, and some of the app's memory. */
export function dumpOf(options: { executable?: string; pc?: bigint; processor?: number; memory?: string; streams?: number[] } = {}): Buffer {
  const { executable = '/Applications/Multiscale.app/Contents/Frameworks/Multiscale Helper (Renderer).app/Contents/MacOS/Multiscale Helper (Renderer)', pc = 0x2_0000_1c20n, processor = 12, memory = 'Paint the fence' } = options;
  const parts: Buffer[] = [];
  let size = 32 + 12 * 4;
  const put = (part: Buffer) => {
    parts.push(part);
    size += part.length;
    return size - part.length;
  };
  const u32 = (...values: number[]) => Buffer.concat(values.map((v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; }));
  const u64 = (value: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(value); return b; };
  const wide = (text: string) => put(Buffer.concat([u32(text.length * 2), Buffer.from(text, 'utf16le')]));
  const narrow = (text: string) => put(Buffer.concat([u32(Buffer.byteLength(text)), Buffer.from(text)]));
  put(Buffer.from(memory));
  const names = [wide(executable), wide('/Users/someone/Applications/Multiscale.app/Contents/Frameworks/Electron Framework.framework/Electron Framework')];
  const module = (base: bigint, name: number) => Buffer.concat([u64(base), u32(0x10000, 0, 0, name), Buffer.alloc(84)]);
  const modules = put(Buffer.concat([u32(2), module(0x1_0000_0000n, names[0]!), module(0x2_0000_0000n, names[1]!)]));
  const registers = Buffer.alloc(300);
  registers.writeBigUInt64LE(pc, processor === 12 ? 264 : 248);
  const thread = put(registers);
  const exception = put(Buffer.concat([u32(7, 0, 1, 2), Buffer.alloc(144), u32(300, thread)]));
  const head = Buffer.alloc(56);
  head.writeUInt16LE(processor);
  [15, 5, 0].forEach((n, i) => head.writeUInt32LE(n, 8 + i * 4));
  const system = put(head);
  const pairs = [['_version', '0.1.1798000000'], ['build', '1798000000']].map(([key, value]) => [narrow(key!), narrow(value!)]);
  const said = put(u32(pairs.length, ...pairs.flat()));
  const crashpad = put(Buffer.concat([Buffer.alloc(40), u32(said)]));
  const streams = ([[4, modules], [6, exception], [7, system], [0x43500001, crashpad]] as const).filter(([n]) => !options.streams || options.streams.includes(n));
  return Buffer.concat([Buffer.from('MDMP'), u32(0xa793, streams.length, 32, 0, Date.parse('2027-01-01T12:00:00Z') / 1000, 0, 0), ...[0, 1, 2, 3].map((i) => (streams[i] ? u32(streams[i][0], 0, streams[i][1]) : Buffer.alloc(12))), ...parts]);
}
