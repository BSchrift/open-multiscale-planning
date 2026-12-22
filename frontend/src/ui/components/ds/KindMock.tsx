// Mock only (kind marks, round 2): ways to tell a project from a practice, switched by ?kinds=a|b|c|cs|d. Without the
// parameter every screen draws as main does. Never merged: the chosen option is built properly once the owner picks.
//   a   KindMark, the audit's short bar in the kind's edge pattern, on every project's and practice's row, and the word
//       Practice in a practice's meta line.
//   b   A kind icon leading every row: a flag for a project, a loop for a practice.
//   c   Grouped: a list holding more than one kind splits into Projects then Practices, each heading with its KindMark,
//       word, count and Add, and every row keeps its own KindMark too.
//   cs  c's groups with no mark on the rows: each group's heading sticks while its rows scroll under it.
//   d   Progress by kind: a ring for a practice's week against its target, a bar for a project's way to its end.
// Where a project or practice stands alone (Search, a page's or popup's header), a, b and c say its kind in words after
// their mark; d says it in words only.

import type { ReactNode } from 'react';
import { KIND_WORD } from '../blocks/describe';
import { Icon } from './Icon';

export type KindOption = '' | 'a' | 'b' | 'c' | 'cs' | 'd';
export type Kind = 'project' | 'practice' | 'oneoff' | 'inbox';

const asked = typeof location === 'undefined' ? '' : new URLSearchParams(location.search).get('kinds') ?? '';
export const kindOption: KindOption = (['a', 'b', 'c', 'cs', 'd'] as const).find((k) => k === asked) ?? '';
/** Lists that hold more than one kind split into a group per kind. */
export const grouped = kindOption === 'c' || kindOption === 'cs';
/** Every project's, practice's, one off's and Inbox item's row leads with its KindMark. */
export const rowMarks = kindOption === 'a' || kindOption === 'c';
// Scopes the mock's fixes to shared parts, such as a list's selected row, to the options.
if (kindOption && typeof document !== 'undefined') document.documentElement.dataset.kinds = kindOption;

const WORD: Record<Kind, string> = { project: KIND_WORD.project, practice: KIND_WORD.practice, oneoff: KIND_WORD.one_off, inbox: KIND_WORD.inbox };
const PLURAL: Record<Kind, string> = { project: 'Projects', practice: 'Practices', oneoff: 'One offs', inbox: 'Inbox' };

/** The audit's KindMark (PR #765): a short bar in the kind's edge pattern, solid project, double practice, dotted one off. */
export function KindMark(props: { kind: Kind }) {
  return <span className={`kindmark k-${props.kind}`} aria-hidden="true" />;
}

/** A mark in a slot one line tall, so it stays beside the first line of whatever wraps after it. */
export function KindSlot(props: { kind: Kind }) {
  return (
    <span className="kindslot">
      <KindMark kind={props.kind} />
    </span>
  );
}

/** Option b's mark: the kind's icon in its colour. */
export function KindIcon(props: { kind: 'project' | 'practice' }) {
  return (
    <span className={`kindicon k-${props.kind}`} aria-hidden="true">
      <Icon name={props.kind} size={20} />
    </span>
  );
}

/** What leads a row of this kind: the mark where rows carry it (a, c), b's icon, or nothing. */
export function KindLead(props: { kind: 'project' | 'practice' }) {
  if (rowMarks) return <KindSlot kind={props.kind} />;
  if (kindOption === 'b')
    return (
      <span className="kindslot">
        <KindIcon kind={props.kind} />
      </span>
    );
  return null;
}

/** The word a row's name gains, straight after its title, where nothing on the row says its kind in words. */
export function kindSaid(kind: Kind): string {
  return kindOption ? `, ${WORD[kind].toLowerCase()}` : '';
}

/** A lone project or practice's kind line, as a page's or popup's header shows it: its mark, then "Project · Home". */
export function KindLine(props: { kind: 'project' | 'practice'; goal?: string | null; className?: string }) {
  const lead = kindOption === 'b' ? <KindIcon kind={props.kind} /> : kindOption && kindOption !== 'd' ? <KindMark kind={props.kind} /> : null;
  return (
    <span className={`kindline ${props.className ?? 'small quiet'}`}>
      {lead && <span className="kindslot">{lead}</span>}
      <span>
        {WORD[props.kind]}
        {props.goal ? ` · ${props.goal}` : ''}
      </span>
    </span>
  );
}

/** A kind's group heading: its mark hung in the rows' mark column, the word, then how many. */
export function KindHead(props: { kind: Kind; count?: number; level?: 2 | 3 | 4; className?: string; id?: string }) {
  const H = `h${props.level ?? 3}` as 'h3';
  return (
    <H className={`kindhead ${props.className ?? ''}`} {...(props.id ? { id: props.id } : {})}>
      <KindSlot kind={props.kind} />
      <span>
        {PLURAL[props.kind]}
        {props.count != null && (
          <>
            {' '}
            <span className="kindcount">{props.count}</span>
          </>
        )}
      </span>
    </H>
  );
}

/** Option c's group: its heading with its Add beside it, the Add's form, then its rows. */
export function KindGroup(props: { kind: Kind; count: number; children: ReactNode; add?: ReactNode; form?: ReactNode; level?: 3 | 4 }) {
  return (
    <section className={`kindgroup${kindOption === 'cs' ? ' sticks' : ''}`}>
      <div className="kindheadrow">
        <KindHead kind={props.kind} count={props.count} {...(props.level ? { level: props.level } : {})} />
        {props.add}
      </div>
      {props.form}
      {props.children}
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
