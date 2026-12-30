// Property-based fuzz tests: thin wrappers over fast-check, and the inputs this app's code takes, so each test file
// draws on the same awkward text, days, clocks and URLs rather than inventing its own. README.md, "Fuzz tests", says
// how to write one and how to replay a failure.
//
// Runs are deterministic: every run uses the same seed unless FUZZ_SEED says otherwise, so a property that passes in
// PR CI passes on every rerun, and one that fails names the seed and path that replay it.

import { protocol } from '@multiscale/config';
import fc from 'fast-check';
import { RECORD_TYPES, type RecordChange } from '../core/types';

export { fc };

/** Runs per property when neither the call nor FUZZ_RUNS says otherwise. */
const DEFAULT_RUNS = 100;
/** The seed every run uses unless FUZZ_SEED says otherwise. Any fixed number would do. */
const DEFAULT_SEED = 20261212;

export interface FuzzOptions<Ts> {
  /** Runs in PR CI, for a property too slow for the default 100, such as one on a database. FUZZ_RUNS scales it. */
  runs?: number;
  /** Inputs always tried first, such as a failure found before, kept as a regression example. */
  examples?: Ts[];
}

type Arbitraries<Ts extends unknown[]> = { [K in keyof Ts]: fc.Arbitrary<Ts[K]> };

const envInt = (name: string): number | undefined => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new Error(`${name} must be a whole number, not ${raw}`);
  return n;
};

/**
 * How many times a property with this `runs` option runs. FUZZ_RUNS sets the default's count and scales an explicit
 * one alike, so a longer run, such as the nightly's FUZZ_RUNS=5000, reaches the slow properties too. Not exported: a
 * property passing `runs: fuzzRuns(40)` was scaled twice, so the nightly ran it 100,000 times and never finished.
 */
function fuzzRuns(runs = DEFAULT_RUNS): number {
  const scale = (envInt('FUZZ_RUNS') ?? DEFAULT_RUNS) / DEFAULT_RUNS;
  return Math.max(1, Math.round(runs * scale));
}

function parameters<Ts>(options: FuzzOptions<Ts>): fc.Parameters<Ts> {
  const path = process.env.FUZZ_PATH || undefined;
  return {
    numRuns: fuzzRuns(options.runs),
    seed: envInt('FUZZ_SEED') ?? DEFAULT_SEED,
    ...(path ? { path } : {}),
    ...(options.examples ? { examples: options.examples } : {}),
  };
}

// fast-check's own message names the seed and path in its own words; the first line here is the one to paste.
function report<Ts>(details: fc.RunDetails<Ts>): void {
  if (!details.failed) return;
  const replay = `FUZZ_SEED=${details.seed} FUZZ_PATH=${details.counterexamplePath ?? ''}`;
  throw new Error(`Property failed. Replay it with ${replay}\n${fc.defaultReportMessage(details) ?? ''}`, {
    cause: details.errorInstance,
  });
}

// The overloads check the types; inside, one arbitrary stands for any number of them.
// Only false fails, so a predicate may return whatever `expect` returns.
function split(args: unknown[]) {
  const options = typeof args.at(-1) === 'function' ? {} : (args.pop() as FuzzOptions<[unknown]>);
  const predicate = args.pop() as (...values: unknown[]) => unknown;
  return {
    arbitraries: args as [fc.Arbitrary<unknown>],
    check: ((...values) => predicate(...values) !== false) as (value: unknown) => boolean,
    checkAsync: (async (...values) => (await predicate(...values)) !== false) as (value: unknown) => Promise<boolean>,
    options,
  };
}

/**
 * Checks that `predicate` holds for every input the arbitraries draw: it fails by returning false or throwing, so
 * `expect` works inside it. An options object may follow the predicate.
 *
 *   fuzz(anyText(), (text) => { expect(() => parseTitle(text)).not.toThrow(); });
 *   fuzz(validDay, zone, (day, tz) => ..., { runs: 30 });
 */
export function fuzz<Ts extends [unknown, ...unknown[]]>(
  ...args: [...arbitraries: Arbitraries<Ts>, predicate: (...values: Ts) => boolean | void]
): void;
export function fuzz<Ts extends [unknown, ...unknown[]]>(
  ...args: [...arbitraries: Arbitraries<Ts>, predicate: (...values: Ts) => boolean | void, options: FuzzOptions<Ts>]
): void;
export function fuzz(...args: unknown[]): void {
  const { arbitraries, check, options } = split(args);
  report(fc.check(fc.property(...arbitraries, check), parameters(options)));
}

/** As `fuzz`, for a predicate that returns a promise. */
export function fuzzAsync<Ts extends [unknown, ...unknown[]]>(
  ...args: [...arbitraries: Arbitraries<Ts>, predicate: (...values: Ts) => Promise<boolean | void>]
): Promise<void>;
export function fuzzAsync<Ts extends [unknown, ...unknown[]]>(
  ...args: [
    ...arbitraries: Arbitraries<Ts>,
    predicate: (...values: Ts) => Promise<boolean | void>,
    options: FuzzOptions<Ts>,
  ]
): Promise<void>;
export async function fuzzAsync(...args: unknown[]): Promise<void> {
  const { arbitraries, checkAsync, options } = split(args);
  report(await fc.check(fc.asyncProperty(...arbitraries, checkAsync), parameters(options)));
}

// Text. Each unit is one grapheme or one of the characters that break text handling: lone surrogates, NUL and other
// controls, every line break, a no-break space, right-to-left text and marks, combining marks, joined emoji, and CJK
// with no spaces to split on.
const AWKWARD = [
  '\uD800',
  '\uDBFF',
  '\uDC00',
  '\uDFFF',
  '\0',
  '\x07',
  '\x1b',
  '\x7f',
  '\t',
  '\r',
  '\n',
  '\r\n',
  '\u2028',
  '\u2029',
  '\u00A0',
  '\u200B',
  '\uFEFF',
  '\u200F',
  '\u202E',
  'שלום',
  'مرحبا',
  'e\u0301',
  '\u0301',
  '\u0345\u0345\u0345',
  '👍',
  '👩\u200D👩\u200D👧\u200D👦',
  '🏳\uFE0F\u200D🌈',
  '漢字仮名交じり文',
  '中文没有空格分词',
] as const;

const textUnit = fc.oneof(
  { weight: 4, arbitrary: fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 1 }) },
  { weight: 2, arbitrary: fc.string({ unit: 'grapheme', minLength: 1, maxLength: 1 }) },
  { weight: 2, arbitrary: fc.constantFrom(...AWKWARD) },
);

/**
 * Any text, awkward characters included. Lengths are in UTF-16 units, as `string.length` counts them, so a unit cut
 * at `maxLength` can leave half a surrogate pair, which is one more awkward input.
 */
export function anyText({ minLength = 0, maxLength = 40 }: { minLength?: number; maxLength?: number } = {}) {
  return fc.string({ unit: textUnit, minLength, maxLength }).map((s) => s.slice(0, maxLength));
}

/**
 * One fixed string of exactly `length` UTF-16 units, repeating `unit`, for the single longest input a property
 * checks. It's an example, not an arbitrary, so the suite builds one long string rather than one per run.
 */
export function longText(length: number, unit = 'a #\u00A0e\u0301👩\u200D👩\u200D👧\r\n\uD800 漢字') {
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
}

/** A title someone might type or paste: mostly short, sometimes blank, sometimes past the protocol's longest. */
export const title = fc.oneof(
  { weight: 8, arbitrary: anyText({ maxLength: 80 }) },
  { weight: 1, arbitrary: fc.constantFrom('', ' ', '\n', '\t\u00A0 \u2028', '#', '＃') },
  {
    weight: 1,
    arbitrary: anyText({
      minLength: protocol.records.maxTitleChars - 5,
      maxLength: protocol.records.maxTitleChars + 5,
    }),
  },
);

const hashTag = fc
  .tuple(fc.constantFrom('#', '＃', '##', '#＃'), anyText({ maxLength: protocol.records.maxTagChars + 6 }))
  .map(([mark, name]) => mark + name);

/** Text with tags in it, written with # or the full-width ＃, among words and separators. */
export const tagText = fc
  .tuple(
    fc.array(fc.oneof(anyText({ maxLength: 12 }), hashTag), { maxLength: 6 }),
    fc.constantFrom(' ', '', '\n', ', '),
  )
  .map(([parts, separator]) => parts.join(separator));

// Days and times. The days around each listed zone's clock changes and the ends of years catch the off-by-ones.
const EDGE_DAYS = [
  '1970-01-01',
  '2024-02-29',
  '2026-03-08',
  '2026-03-29',
  '2026-04-05',
  '2026-09-06',
  '2026-09-27',
  '2026-10-04',
  '2026-10-25',
  '2026-11-01',
  '2026-12-28',
  '2026-12-31',
  '2027-01-01',
  '2099-12-31',
] as const;

const pad = (n: number, width: number) => String(n).padStart(width, '0');

const dateIn = (from: string, to: string) =>
  fc.date({ min: new Date(from), max: new Date(to), noInvalidDate: true });

/** A real calendar day, 'YYYY-MM-DD', leaning on clock changes and year ends. */
export const validDay = fc.oneof(
  dateIn('1970-01-01T00:00:00Z', '2100-12-31T00:00:00Z').map((d) => d.toISOString().slice(0, 10)),
  fc.constantFrom(...EDGE_DAYS),
);

/** A day string as stored data or a link might hold it: valid days, impossible ones and misshapen ones. */
export const dayString = fc.oneof(
  { weight: 3, arbitrary: validDay },
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 9999 }), fc.integer({ min: 0, max: 13 }), fc.integer({ min: 0, max: 32 }))
      .map(([y, m, d]) => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      '2026-02-30',
      '2026-02-29',
      '2026-04-31',
      '0000-01-01',
      '0099-12-31',
      '10000-01-01',
      '123456-01-01',
      '2026-1-5',
      '2026-01-01T00:00:00Z',
      ' 2026-01-01',
      '2026-01-01\n',
      '２０２６-０１-０１',
      '',
    ),
  },
);

/** Minutes after midnight, 0 to 1440: a time range's end may be the day's end. */
export const minuteOfDay = fc.integer({ min: 0, max: 24 * 60 });

/** Printable ASCII with no space, as record ids, field names and device ids are. */
export const printableId = (maxLength = 24) =>
  fc.string({ unit: fc.integer({ min: 0x21, max: 0x7e }).map((c) => String.fromCharCode(c)), minLength: 1, maxLength });

const MAX_WALL = 9_999_999_999_999;

const clockOf = (wall: number, counter: number, device: string) => `${pad(wall, 13)}-${pad(counter, 6)}-${device}`;

/** A clock in the protocol's format, the widest wall time and counter included. */
export const validClock = fc
  .tuple(
    fc.oneof(fc.integer({ min: 0, max: MAX_WALL }), fc.constant(MAX_WALL)),
    fc.oneof(fc.integer({ min: 0, max: protocol.clock.maxCounter }), fc.constant(protocol.clock.maxCounter)),
    printableId(12),
  )
  .map(([wall, counter, device]) => clockOf(wall, counter, device));

/** A clock as stored data or a server might hold it: valid ones and near misses. */
export const clockString = fc.oneof(
  { weight: 2, arbitrary: validClock },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      '999999999999-000000-d',
      '10000000000000-000000-d',
      '1700000000000-00000-d',
      '1700000000000-1000000-d',
      '1700000000000-000000-',
      '1700000000000-000000-a b',
      '1700000000000-000000-é',
      '1700000000000-000000-d\n',
      '1700000000000000000d',
      '-1700000000000-000000-d',
      '',
    ),
  },
  { weight: 1, arbitrary: anyText({ maxLength: 30 }) },
);

/** An instant as the app stores it, 'YYYY-MM-DDTHH:mm:ssZ', leaning on clock changes and year ends. */
export const validInstant = fc.oneof(
  dateIn('1970-01-01T00:00:00Z', '2100-12-31T23:59:59Z').map((d) => d.toISOString().slice(0, 19) + 'Z'),
  fc
    .tuple(fc.constantFrom(...EDGE_DAYS), fc.integer({ min: 0, max: 24 * 3600 - 1 }))
    .map(([day, s]) => `${day}T${pad(Math.floor(s / 3600), 2)}:${pad(Math.floor(s / 60) % 60, 2)}:${pad(s % 60, 2)}Z`),
);

/** An instant as stored data or a server might send it: valid ones, other ISO forms and impossible times. */
export const instant = fc.oneof(
  { weight: 3, arbitrary: validInstant },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      '2026-03-08T10:00:00.123Z',
      '2026-03-08T10:00:00.999999Z',
      '2026-12-31T24:00:00Z',
      '2026-12-31T23:59:60Z',
      '2026-03-08T10:00:00+05:45',
      '2026-03-08T10:00Z',
      '2026-03-08 10:00:00Z',
      '2026-03-08T10:00:00',
      '2026-02-30T10:00:00Z',
      '+275760-09-13T00:00:00Z',
      '',
    ),
  },
);

/** Time zones whose rules catch mistakes: half-hour and 45-minute offsets, southern clock changes, a skipped day. */
export const zone = fc.constantFrom(
  'UTC',
  'America/Los_Angeles',
  'Europe/London',
  'America/Santiago',
  'Australia/Lord_Howe',
  'Asia/Kathmandu',
  'Pacific/Apia',
);

const URL_SCHEMES = [
  'https', 'HTTPS', 'HtTp', 'http', 'javascript', 'JavaScript', 'java\tscript', 'data', 'DATA', 'file', 'mailto',
  'ftp', 'multiscale', 'blob', '',
] as const;
const URL_HOSTS = [
  'example.com', 'localhost', '127.0.0.1', '[::1]', 'xn--n3h.example', '例え.jp', 'example.com.', '',
] as const;
const URL_PATHS = [
  '', '/', '/a%2Fb', '/%2e%2e%2f', '/%', '/%G0', '/%E0%A4%A', '/a b', '/<script>', '?q=1&x=%00', '#frag', ',alert(1)',
] as const;

/** Something a person or another app might hand over as a link: real ones, other schemes, and misshapen ones. */
export const urlish = fc.oneof(
  { weight: 1, arbitrary: fc.webUrl({ withQueryParameters: true, withFragments: true }) },
  {
    weight: 3,
    arbitrary: fc
      .tuple(
        fc.constantFrom('', ' ', '\t', '\n', '\u00A0', '\uFEFF', '\x00'),
        fc.constantFrom(...URL_SCHEMES),
        fc.constantFrom('://', ':', ':/', ':\\\\', '//', ':///'),
        fc.constantFrom('', 'user:pass@', 'example.com@', '@', '%40@'),
        fc.constantFrom(...URL_HOSTS),
        fc.constantFrom(...URL_PATHS),
      )
      .map((parts) => parts.join('')),
  },
  { weight: 1, arbitrary: anyText({ maxLength: 60 }) },
);

// JSON. Keys lean on names an object's prototype has, so code that copies parsed JSON into an object shows whether it
// can be made to change Object.prototype.
export const PROTOTYPE_KEYS = [
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
] as const;

const jsonTree = (key: fc.Arbitrary<string>, leaf: fc.Arbitrary<unknown>, maxDepth: number): fc.Arbitrary<unknown> =>
  fc.letrec<{ value: unknown }>((tie) => ({
    value: fc.oneof(
      { maxDepth, depthSize: 'small' },
      leaf,
      fc.array(tie('value'), { maxLength: 4 }),
      fc.dictionary(key, tie('value'), { maxKeys: 4, noNullPrototype: true }),
    ),
  })).value;

const jsonText = anyText({ maxLength: 20 });

/** Any JSON value, as JSON.parse returns it, with prototype names among its keys. */
export const jsonValue = jsonTree(
  fc.oneof(jsonText, fc.constantFrom(...PROTOTYPE_KEYS)),
  fc.oneof(
    fc.constant(null),
    fc.boolean(),
    fc.integer(),
    // JSON has no -0: it comes back as 0.
    fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => (n === 0 ? 0 : n)),
    jsonText,
  ),
  4,
);

// A RecordChange the Go server takes (backend/internal/sync/validate.go). Fields it checks by name get values of their
// own shape; the rest take any value whose numbers DynamoDB stores, under 25 levels.
const CHECKED_FIELDS = new Set([
  'id',
  'notes',
  'title',
  'body',
  'tags',
  'tag_colours',
  'link_offers_answered',
  'start_with',
  'deadline',
  'between_from',
  'between_to',
]);
// No clock past the server's time: a fixed day, so runs repeat.
const LATEST_WALL = Date.UTC(2026, 0, 1);

const storableNumber = fc.oneof(
  fc.integer(),
  fc
    .double({ noNaN: true, noDefaultInfinity: true, min: -1e125, max: 1e125 })
    .filter((n) => n === 0 || Math.abs(n) >= 1e-130)
    .map((n) => (n === 0 ? 0 : n)),
);

const serverValue = jsonTree(
  fc.oneof(anyText({ minLength: 1, maxLength: 20 }), fc.constantFrom(...PROTOTYPE_KEYS)),
  fc.oneof(fc.constant(null), fc.boolean(), storableNumber, jsonText),
  4,
);

const serverClock = fc
  .tuple(
    fc.integer({ min: 0, max: LATEST_WALL }),
    fc.integer({ min: 0, max: protocol.clock.maxCounter }),
    printableId(12),
  )
  .map(([wall, counter, device]) => clockOf(wall, counter, device));

const field = <T>(value: fc.Arbitrary<T>) =>
  fc.record({
    v: fc.oneof({ weight: 5, arbitrary: value }, { weight: 1, arbitrary: fc.constant(null) }),
    c: serverClock,
  });

const shortText = (minLength: number, maxLength: number) => anyText({ minLength, maxLength });

const checkedFields = fc.record(
  {
    notes: field(shortText(0, 200)),
    title: field(shortText(0, 200)),
    body: field(shortText(0, 200)),
    tags: field(fc.array(shortText(1, protocol.records.maxTagChars), { maxLength: 5 })),
    tag_colours: field(
      fc.dictionary(shortText(1, protocol.records.maxTagChars), shortText(1, protocol.records.maxTagColourChars), {
        maxKeys: 4,
        noNullPrototype: true,
      }),
    ),
    link_offers_answered: field(fc.array(printableId(protocol.records.maxLinkOfferChars), { maxLength: 4 })),
    start_with: field(shortText(0, 200)),
    deadline: field(fc.boolean()),
    between_from: field(minuteOfDay),
    between_to: field(minuteOfDay),
  },
  { requiredKeys: [] },
);

const fieldName = fc
  .oneof(fc.constantFrom('day', 'start', 'status', 'project_id', 'deleted_at', ...PROTOTYPE_KEYS), printableId(24))
  .filter((name) => !CHECKED_FIELDS.has(name));

/** A record change the Go server would take, for any record type, a type it doesn't know yet included. */
export const serverChange: fc.Arbitrary<RecordChange> = fc
  .tuple(
    fc.oneof(fc.constantFrom(...RECORD_TYPES), fc.stringMatching(/^[a-z_]{1,64}$/)),
    printableId(40),
    fc.dictionary(fieldName, field(serverValue), { maxKeys: 5, noNullPrototype: true }),
    checkedFields,
  )
  .map(([type, id, fields, checked]) => ({ type, id, fields: { ...fields, ...checked } }));
