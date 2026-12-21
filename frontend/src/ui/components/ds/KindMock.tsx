// Mock only (kind marks, round 1): four ways to tell a project from a practice, switched by ?kinds=a|b|c|d. Without the
// parameter every screen draws as main does. Never merged: the chosen option is built properly once the owner picks.
//   a  KindMark, the audit's short bar in the kind's edge pattern, on every project's and practice's row, and the word
//      Practice in a practice's meta line.
//   b  A kind icon leading every row: a flag for a project, a loop for a practice.
//   c  Grouped: a goal's rows under Projects and Practices headings, each heading with its KindMark and its own Add.
//   d  Progress by kind: a ring for a practice's week against its target, a bar for a project's way to its end.
// Where a project or practice stands alone (Search, a page's or popup's header), a, b and c say its kind in words after
// their mark; d says it in words only.

import type { ReactNode } from 'react';
import { Icon } from './Icon';

export type KindOption = '' | 'a' | 'b' | 'c' | 'd';
type Kind = 'project' | 'practice';

const asked = typeof location === 'undefined' ? '' : new URLSearchParams(location.search).get('kinds') ?? '';
export const kindOption: KindOption = (['a', 'b', 'c', 'd'] as const).find((k) => k === asked) ?? '';

const WORD: Record<Kind, string> = { project: 'Project', practice: 'Practice' };

/** The audit's KindMark (PR #765): a short bar in the kind's edge pattern, solid for a project, double for a practice. */
export function KindMark(props: { kind: Kind }) {
  return <span className={`kindmark k-${props.kind}`} aria-hidden="true" />;
}

/** Option b's mark: the kind's icon in its colour. */
export function KindIcon(props: { kind: Kind }) {
  return (
    <span className={`kindicon k-${props.kind}`} aria-hidden="true">
      <Icon name={props.kind} size={20} />
    </span>
  );
}

/** What leads a row of this kind in a list that mixes kinds: a's mark, b's icon, or nothing for c and d. */
export function KindLead(props: { kind: Kind }) {
  if (kindOption === 'a') return <KindMark kind={props.kind} />;
  if (kindOption === 'b') return <KindIcon kind={props.kind} />;
  return null;
}

/** The word a row's name gains where nothing on the row says its kind in words. */
export function kindSaid(kind: Kind): string {
  return kindOption ? `, ${WORD[kind].toLowerCase()}` : '';
}

/** A lone project or practice's kind line, as a page's or popup's header shows it: its mark, then "Project · Home". */
export function KindLine(props: { kind: Kind; goal?: string | null; className?: string }) {
  const lead = kindOption === 'a' || kindOption === 'c' ? <KindMark kind={props.kind} /> : kindOption === 'b' ? <KindIcon kind={props.kind} /> : null;
  return (
    <span className={`kindline ${props.className ?? 'small quiet'}`}>
      {lead}
      <span>
        {WORD[props.kind]}
        {props.goal ? ` · ${props.goal}` : ''}
      </span>
    </span>
  );
}

/** Option c's group: a heading with the kind's mark and word and how many, its rows, then its own Add. */
export function KindGroup(props: { kind: Kind; count: number; children: ReactNode; add?: ReactNode }) {
  const word = props.kind === 'project' ? 'Projects' : 'Practices';
  return (
    <section className="kindgroup" aria-label={word}>
      <h3 className="kindhead">
        <span className="kindslot">
          <KindMark kind={props.kind} />
        </span>
        <span>{word}</span>
        <span className="kindcount">{props.count}</span>
      </h3>
      {props.children}
      {props.add}
    </section>
  );
}

/** Minutes from formatMinutes' words, "2h 45m". Mock only, for Plan's week line. */
export function minutesOf(words: string): number {
  const h = /(\d+)h/.exec(words);
  const m = /(\d+)m/.exec(words);
  return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
}

/** Option d's practice meter: a ring that fills with this week's time against its target and starts again each week. */
export function WeekRing(props: { spent: number; target: number }) {
  const share = props.target ? Math.min(1, props.spent / props.target) : 0;
  const r = 9;
  const round = 2 * Math.PI * r;
  return (
    <span className="weekring" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <circle className="rtrack" cx="12" cy="12" r={r} />
        {share > 0 && <circle className="rfill" cx="12" cy="12" r={r} strokeDasharray={`${share * round} ${round}`} />}
      </svg>
    </span>
  );
}

/** Option d's project meter: a bar of the work done toward its end, with the tick where it's expected to be by now. */
export function EndBar(props: { pct: number; expected?: number }) {
  return (
    <span className="endbar" aria-hidden="true">
      <span className="endfill" style={{ width: `${props.pct}%` }} />
      {props.expected != null && <i style={{ left: `${props.expected}%` }} />}
    </span>
  );
}
