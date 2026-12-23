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

/** The key's words, in its one order, each with its diamonds: Overdue and Project end are solid in the plan, hollow when not. */
const KEY: readonly [string, readonly DiamondState[]][] = [
  ['In this plan', [{ on: true }]],
  ['Not in this plan', [{}]],
  ['Done', [{ met: true }]],
  ['Overdue', [{ on: true, late: true }, { late: true }]],
  ['Project end', [{ on: true, done: true }, { done: true }]],
];

/** Which of the key's diamonds one drawn is: an overdue Project end is both. */
function keyMarks({ on, met, late, done }: DiamondState): DiamondState[] {
  if (done) return [{ on, done }, ...(late ? [{ on, late }] : [])];
  return met ? [{ met }] : [{ on, late }];
}

/**
 * The one key for every timeline (Plan, planning's Projects step, Goals): the diamonds diamondFor and doneDiamond
 * return, then the today line, in one order and one set of words, listing only the marks drawn, as they're drawn. Hidden
 * from screen readers: each row's name says its marks in words.
 */
export function TimelineKey(props: { marks: Iterable<DiamondState>; today?: boolean }) {
  const drawn = new Set([...props.marks].flatMap(keyMarks).map(diamondClass));
  return (
    <div className="timekey small" aria-hidden="true">
      {KEY.map(([word, states]) => {
        const marks = states.filter((s) => drawn.has(diamondClass(s)));
        return (
          marks.length > 0 && (
            <span key={word}>
              {marks.map((s) => (
                <MilestoneDiamond key={diamondClass(s)} state={s} />
              ))}
              {word}
            </span>
          )
        );
      })}
      {props.today && (
        <span>
          <i />
          Today
        </span>
      )}
    </div>
  );
}
