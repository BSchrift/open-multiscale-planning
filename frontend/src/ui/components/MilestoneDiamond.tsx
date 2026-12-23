// A milestone always shows as one: a diamond, solid when in the plan and hollow when not. The one set of them, and the
// one key every project timeline shows under it.

export interface DiamondState {
  /** Solid: in the plan. */
  on?: boolean;
  met?: boolean;
  /** Red: overdue. */
  late?: boolean;
  /** Ringed: the project's implicit Done. */
  done?: boolean;
}

export function diamondClass(state: DiamondState = {}): string {
  return (['on', 'met', 'late', 'done'] as const).filter((k) => state[k]).join(' ');
}

/** The inline marker, for lists and headings. */
export function MilestoneDiamond(props: { state?: DiamondState }) {
  return <span className={`msdia ${diamondClass(props.state)}`.trim()} aria-hidden="true" />;
}

/** A diamond at a position on a timeline track. */
export function TimelineDiamond(props: { state?: DiamondState; percent: number }) {
  return <i className={`gdia ${diamondClass(props.state)}`.trim()} style={{ left: `${props.percent}%` }} />;
}

type KeyMark = 'on' | 'off' | 'met' | 'late' | 'end' | 'today';

/** The key's marks, in its one order and words. */
const KEY: readonly [KeyMark, string][] = [
  ['on', 'In this plan'],
  ['off', 'Not in this plan'],
  ['met', 'Done'],
  ['late', 'Overdue'],
  ['end', 'Project end'],
  ['today', 'Today'],
];
const KEY_STATE: Record<Exclude<KeyMark, 'today'>, DiamondState> = { on: { on: true }, off: {}, met: { met: true }, late: { on: true, late: true }, end: { done: true } };

/** Which of the key's marks a diamond is: an overdue Project end is both. */
function keyMarks(state: DiamondState): KeyMark[] {
  if (state.done) return state.late ? ['end', 'late'] : ['end'];
  if (state.met) return ['met'];
  if (state.late) return ['late'];
  return [state.on ? 'on' : 'off'];
}

/**
 * The one key for every timeline (Plan, planning's Projects step, Goals): the diamonds diamondFor and doneDiamond
 * return, then the today line, in one order and one set of words, listing only the marks drawn. Hidden from screen
 * readers: each row's name says its marks in words.
 */
export function TimelineKey(props: { marks: Iterable<DiamondState>; today?: boolean }) {
  const drawn = new Set<KeyMark>(props.today ? ['today'] : []);
  for (const m of props.marks) for (const k of keyMarks(m)) drawn.add(k);
  return (
    <div className="timekey small" aria-hidden="true">
      {KEY.filter(([k]) => drawn.has(k)).map(([k, word]) => (
        <span key={k}>
          {k === 'today' ? <i /> : <MilestoneDiamond state={KEY_STATE[k]} />}
          {word}
        </span>
      ))}
    </div>
  );
}
