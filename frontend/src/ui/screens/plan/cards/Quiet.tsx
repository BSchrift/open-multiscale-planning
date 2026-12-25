// PROTOTYPE: Plan as cards, version 3. Named bars, as quiet as they can be: a project a row, its name whole in its bar or
// beside it, one soft tint for what's on track, and a small sign only where something's wrong. A name with no room
// anywhere is cut, and one control unfolds the cut ones in place.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Stretch } from '../../../../core/plan';
import type { LocalDate } from '../../../../core/types';
import { ms, still } from '../../../app/motion';
import { useStickyState } from '../../../app/store';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';
import type { StretchRow } from '../model';
import { plural } from '../Timeline';
import { Months, textWidth, useBox } from './Bars';
import { futureText, lookOf, spanOf, todayAt } from './model';
import type { GoalCard } from './model';

type Look = 'is-late' | 'is-behind' | 'is-empty' | 'is-paused' | '';

/** One small sign for each thing that isn't simply going on: in a row before its name, and in the counts as their key. */
function Sign({ look }: { look: Look }) {
  if (look === 'is-late') return <Icon name="warning" size={16} className="pcsign is-late" />;
  if (look === 'is-behind') return <Icon name="clock" size={16} className="pcsign is-behind" />;
  if (look === 'is-empty') {
    return (
      <svg className="pcsign is-empty" viewBox="0 0 12 12" aria-hidden="true">
        <rect x="0.75" y="2.25" width="10.5" height="7.5" rx="2" />
      </svg>
    );
  }
  return look ? <i className="pcsign is-paused" /> : null;
}

const COUNTED: { look: Look; words: string }[] = [
  { look: 'is-late', words: 'late' },
  { look: 'is-behind', words: 'behind' },
  { look: 'is-empty', words: 'no tasks' },
];

/** "3 late", "3 behind", "1 no tasks". Overdue and past its end date are both late here: the view says which. */
const counted = (rows: readonly StretchRow[]) =>
  COUNTED.flatMap(({ look, words }) => {
    const n = rows.filter((r) => lookOf(r) === look).length;
    return n ? [{ look, text: `${n} ${words}` }] : [];
  });

/** What a name has either side of it in its bar, between it and a bar it's beside, and what a sign takes before it. */
const PAD = 6;
const BESIDE = 6;
const SIGN = 16;

type Place = 'in' | 'after' | 'before';

interface Named {
  row: StretchRow;
  look: Look;
  left: number;
  right: number;
  place: Place;
  /** Where the name starts, and its room. */
  at: number;
  room: number;
  /** All it needs on one line. */
  needs: number;
  cut: boolean;
  /** Unfolded, it would take more than two lines there, so it goes under its bar, across the row. */
  under: boolean;
}

/** How many lines words take in a width, or more than any if one of them doesn't fit. */
function linesIn(text: string, font: string, width: number): number {
  let [lines, used] = [1, 0];
  const space = textWidth(' ', font);
  for (const word of text.split(' ')) {
    const w = textWidth(word, font);
    if (w > width) return Infinity;
    if (used > 0 && used + space + w > width) {
      lines += 1;
      used = w;
    } else used += (used > 0 ? space : 0) + w;
  }
  return lines;
}

/**
 * A name goes in its bar, starting where the bar does, where all of it fits. Otherwise it's clear beside the bar: after
 * its end, or before its start where only that has room for it. With room nowhere it's cut where the most of it shows.
 */
function placeNames(rows: readonly StretchRow[], st: Stretch, on: LocalDate, width: number, font: string): Named[] {
  if (!width) return [];
  return rows.map((row) => {
    const s = spanOf(row, st, on);
    const [left, right] = [(s.left / 100) * width, ((s.left + s.width) / 100) * width];
    const look = lookOf(row) as Look;
    const sign = look === 'is-empty' || !look ? 0 : SIGN;
    const { title } = row.plan.project;
    const needs = Math.ceil(textWidth(title, font)) + 2 + sign;
    const rooms: { place: Place; at: number; room: number }[] = [
      { place: 'in', at: left + PAD, room: right - left - 2 * PAD },
      { place: 'after', at: right + BESIDE, room: width - right - BESIDE },
      { place: 'before', at: 0, room: left - BESIDE },
    ];
    const whole = rooms.find((r) => r.room >= needs);
    const spot = whole ?? rooms.toSorted((a, b) => b.room - a.room)[0]!;
    // Beside its start, a whole name ends where its bar begins.
    const at = whole && spot.place === 'before' ? left - BESIDE - needs : spot.at;
    return { row, look, left, right, place: spot.place, at, room: whole ? needs : spot.room, needs, cut: !whole, under: !whole && linesIn(title, font, spot.room - sign) > 2 };
  });
}

/** By start, then end, so the bars step down the card one way. */
const byStart = (rows: readonly StretchRow[]) =>
  rows.toSorted((a, b) => {
    const [p, q] = [a.plan.project, b.plan.project];
    return p.start < q.start ? -1 : p.start > q.start ? 1 : p.end < q.end ? -1 : 1;
  });

/** Past this many, a row each is no longer a summary: what's on track gives up its names. */
const MOST_NAMED = 18;

/**
 * The plan card's drawing and its foot. The card's own button lies over all of it but the control, and on a computer the
 * names that are cut, which show whole as they're pointed at or reached.
 */
export function QuietPlan(props: { rows: readonly StretchRow[]; st: Stretch; on: LocalDate; phone: boolean; onOpen(): void }) {
  const { st, on, phone } = props;
  const { ref, width, font } = useBox();
  const id = useId();
  const [full, setFull] = useStickyState('planFullNames', false);
  // As names fold, they stay whole until their rows have closed.
  const [whole, setWhole] = useState(full);
  const from = useRef<Map<string, number> | null>(null);
  const many = props.rows.length > MOST_NAMED;
  const plain = many ? props.rows.filter((r) => !counted([r]).length) : [];
  const names = placeNames(byStart(many ? props.rows.filter((r) => counted([r]).length) : props.rows), st, on, width, font);
  const cut = names.filter((n) => n.cut).length;
  const now = (todayAt(st, on) / 100) * width;
  const cutNames = () => [...(ref.current?.querySelectorAll<HTMLElement>('[data-cut]') ?? [])];
  const heights = () => new Map(cutNames().map((el) => [el.dataset.cut!, el.getBoundingClientRect().height]));

  const ease = (to: (el: HTMLElement) => number, was: (el: HTMLElement) => number) => {
    const easing = getComputedStyle(document.documentElement).getPropertyValue('--ease');
    return Promise.allSettled(cutNames().map((el) => el.animate?.([{ height: `${was(el)}px` }, { height: `${to(el)}px` }], { duration: ms('--dur-slow'), easing, fill: 'both' }).finished));
  };
  const toggle = () => {
    from.current = heights();
    setFull(!full);
    if (!full) return setWhole(true);
    if (still()) return setWhole(false);
    const line = parseFloat(getComputedStyle(ref.current!).lineHeight);
    void ease(() => line, (el) => el.getBoundingClientRect().height).then(() => setWhole(false));
  };
  useLayoutEffect(() => {
    const was = from.current;
    from.current = null;
    if (!whole) return cutNames().forEach((el) => el.getAnimations?.().forEach((a) => a.cancel()));
    if (!was || still()) return;
    void ease((el) => el.getBoundingClientRect().height, (el) => was.get(el.dataset.cut!) ?? 0).then(() => cutNames().forEach((el) => el.getAnimations?.().forEach((a) => a.cancel())));
  }, [whole]);

  const name = (n: Named) => {
    const { project } = n.row.plan;
    const under = n.cut && whole && n.under;
    const signed = n.look && n.look !== 'is-empty';
    const cls = ['pcqname', signed && 'signed', n.cut && (whole ? 'whole' : 'cut'), under && 'under'].filter(Boolean).join(' ');
    const words = (
      <>
        <Sign look={n.look === 'is-empty' ? '' : n.look} />
        {project.title}
      </>
    );
    const style = under ? {} : { marginLeft: n.at, width: n.room };
    if (!n.cut) return <span className={cls} style={style} aria-hidden="true">{words}</span>;
    if (phone || whole) {
      return (
        <span className={cls} style={style} data-cut={project.id} aria-hidden="true">
          {words}
        </span>
      );
    }
    // Shown whole, it's kept inside the card: it goes back by what would run past the end.
    const back = Math.min(0, width - n.at - n.needs - PAD);
    return (
      <button type="button" className={cls} style={{ ...style, ['--back' as string]: `${back}px` }} data-cut={project.id} aria-label={`${project.title}, ${n.row.st.pill}`} onClick={props.onOpen}>
        {words}
      </button>
    );
  };

  return (
    <>
      <div className="pcquiet">
        <Months st={st} on={on} />
        <span ref={ref} id={id} className="pcqrows">
          {names.map((n) => {
            const [a, b] = n.place === 'in' ? [n.left, n.right] : [Math.min(n.left, n.at), Math.max(n.right, n.at + n.room)];
            const s = spanOf(n.row, st, on);
            return (
              <span key={n.row.plan.project.id} className={`pcqrow ${n.place}${n.cut && whole && n.under ? ' under' : ''}`}>
                {/* Behind the bars and the names, so it shows between the rows and where a row has neither. */}
                <i className={`pcqnow${now > a - 2 && now < b + 2 ? ' behind' : ''}`} style={{ left: now }} />
                <span className={`pcqbar ${n.look}${s.before ? ' before' : ''}${s.after ? ' after' : ''}`} style={{ left: n.left, width: n.right - n.left }}>
                  <i style={{ width: `${s.fill}%` }} />
                </span>
                {name(n)}
              </span>
            );
          })}
        </span>
        {plain.length > 0 && <Plain rows={byStart(plain)} st={st} on={on} />}
      </div>
      <div className="pcqfoot">
        <Counted rows={props.rows} signs />
        {cut > 0 && (
          <Button variant="quiet" type="button" className="pcqfull" iconEnd={full ? 'chevron-up' : 'chevron-down'} aria-expanded={full} aria-controls={id} onClick={toggle}>
            Full names
          </Button>
        )}
      </div>
    </>
  );
}

/** Past a card's worth of names: the ones going on as they should, slim and unnamed, under how many they are. */
function Plain(props: { rows: readonly StretchRow[]; st: Stretch; on: LocalDate }) {
  const states = ['On track', 'Not started', 'Paused'].flatMap((pill) => {
    const n = props.rows.filter((r) => r.st.pill === pill).length;
    return n ? [`${n} ${pill.toLowerCase()}`] : [];
  });
  return (
    <span className="pcqplain" aria-hidden="true">
      <span>{states.join(', ')}</span>
      {props.rows.map((row) => {
        const s = spanOf(row, props.st, props.on);
        return (
          <span key={row.plan.project.id} className="pcqslim">
            <span className={`pcqbar ${lookOf(row)}`} style={{ left: `${s.left}%`, width: `${s.width}%` }}>
              <i style={{ width: `${s.fill}%` }} />
            </span>
          </span>
        );
      })}
    </span>
  );
}

function Counted(props: { rows: readonly StretchRow[]; signs?: boolean; children?: ReactNode }) {
  return (
    <span className="pcqcounts small" aria-hidden="true">
      {counted(props.rows).map(({ look, text }) => (
        <span key={look} className={look === 'is-late' ? 'latetext' : 'pcwarn'}>
          {props.signs && <Sign look={look} />}
          {text}
        </span>
      ))}
    </span>
  );
}

/** A goal's tile, in words alone: its name, what's wrong, or how many projects where nothing is, and what's ahead. */
export function QuietTile(props: { card: GoalCard; idle: string }) {
  const { card, idle } = props;
  return (
    <>
      <span className="pcname strong" data-name>
        {card.title}
      </span>
      <span className="pcqwords small quiet">
        {counted(card.now).length > 0 ? <Counted rows={card.now} /> : card.now.length > 0 && <span>{plural(card.now.length, 'project')}</span>}
        {idle && <span>{idle}</span>}
        {card.future.length > 0 && <span>{futureText(card.future.length)}</span>}
      </span>
    </>
  );
}
