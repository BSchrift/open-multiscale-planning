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

const KEY: Record<string, [string, DiamondState]> = {
  on: ['In this plan', { on: true }],
  off: ['Not in this plan', {}],
  end: ['Project end', { on: true, done: true }],
  done: ['Done', { met: true }],
  late: ['Overdue', { late: true }],
};

/** What a project timeline's diamonds and its line for today mean. Hidden from screen readers, whose rows say it in words. */
export function TimelineKey(props: { marks: readonly ('on' | 'off' | 'end' | 'done' | 'late')[]; today?: boolean; className?: string }) {
  return (
    <div className={`timekey small${props.className ? ` ${props.className}` : ''}`} aria-hidden="true">
      {props.marks.map((m) => (
        <span key={m}>
          <MilestoneDiamond state={KEY[m]![1]} />
          {KEY[m]![0]}
        </span>
      ))}
      {props.today && (
        <span>
          <i />
          Today
        </span>
      )}
    </div>
  );
}
