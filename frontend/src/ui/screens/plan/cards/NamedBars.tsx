// The current plan's projects on its card, as quiet as they can be: a project a row, its name starting where its bar does
// and running on past the end where it's longer, one soft tint for what's on track, and a small sign only where something's
// wrong. Only a name longer than the card is wide is cut, and Full names unfolds the cut ones in place.

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Stretch } from '../../../../core/plan';
import type { LocalDate } from '../../../../core/types';
import { ms, still } from '../../../app/motion';
import { useStickyState } from '../../../app/store';
import { Button } from '../../../components/ds/Button';
import { Icon } from '../../../components/ds/Icon';
import type { StretchRow } from '../model';
import { Months, textWidth, useBox } from './Bars';
import { fine, lookOf, spanOf, todayAt, wordClass, wrong } from './model';
import type { Look } from './model';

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
  return signed(look) ? <i className="pcsign is-paused" /> : null;
}

/** Whether a name has a sign before it. No tasks has only its outline, and none open nothing. */
const signed = (look: Look) => !!look && look !== 'is-empty' && look !== 'is-idle';

/** What a name has before it in its bar, between it and a bar it's before, and what a sign takes before it. */
const PAD = 6;
const BESIDE = 6;
const SIGN = 16;

interface Named {
  row: StretchRow;
  look: Look;
  left: number;
  right: number;
  /** Where the name starts, and its room. */
  at: number;
  room: number;
  cut: boolean;
  /** The ends of its bar the name runs over, which are left open for it. */
  overStart: boolean;
  overEnd: boolean;
}

/**
 * A name starts where its bar does and runs on over the card, since nothing else is on its row. One that would pass the
 * card's edge goes before its bar where all of it fits there, and otherwise slides back just enough to be whole. Only one
 * longer than the card is wide is cut.
 */
function placeNames(rows: readonly StretchRow[], st: Stretch, width: number, font: string): Named[] {
  if (!width) return [];
  return rows.map((row) => {
    const s = spanOf(row, st);
    const [left, right] = [(s.left / 100) * width, ((s.left + s.width) / 100) * width];
    const look = lookOf(row);
    const needs = Math.ceil(textWidth(row.plan.project.title, font)) + 2 + (signed(look) ? SIGN : 0);
    const before = left - BESIDE - needs;
    const at = left + PAD + needs <= width ? left + PAD : before >= 0 ? before : Math.max(0, width - needs);
    const room = Math.min(needs, width);
    return { row, look, left, right, at, room, cut: needs > width, overStart: at < left && at + room > left, overEnd: at < right && at + room > right - PAD / 2 };
  });
}

/** By start, then end, so the bars step down the card one way. */
const byStart = (rows: readonly StretchRow[]) =>
  rows.toSorted((a, b) => {
    const [p, q] = [a.plan.project, b.plan.project];
    return p.start < q.start ? -1 : p.start > q.start ? 1 : p.end < q.end ? -1 : 1;
  });

/** Past this many, a row each is no longer a summary: the ones nothing is wrong with give up their names. */
const MOST_NAMED = 18;

/**
 * The card's own button lies over all of this but Full names and the bars: each, with its name, is a button that opens its
 * project. On a computer a name that's cut is that button itself, and shows whole as it's pointed at or reached. The slim
 * ones, with no name to press, are the card's.
 */
export function NamedBars(props: { rows: readonly StretchRow[]; st: Stretch; on: LocalDate; phone: boolean; onProject(id: string): void }) {
  const { rows, st, on, phone } = props;
  const { ref, width, font } = useBox();
  const id = useId();
  const [full, setFull] = useStickyState('planFullNames', false);
  // As names fold, they stay whole until their rows have closed.
  const [whole, setWhole] = useState(full);
  const was = useRef<Map<string, number> | null>(null);
  const bad = rows.filter((r) => wrong([r]).length);
  const slim = rows.length > MOST_NAMED ? byStart(rows.filter((r) => !bad.includes(r))) : [];
  const names = placeNames(byStart(slim.length ? bad : rows), st, width, font);
  const now = (todayAt(st, on) / 100) * width;

  const cutNames = () => [...(ref.current?.querySelectorAll<HTMLElement>('[data-cut]') ?? [])];
  const heightOf = (el: HTMLElement) => el.getBoundingClientRect().height;
  const ease = (from: (el: HTMLElement) => number, to: (el: HTMLElement) => number) => {
    const easing = getComputedStyle(document.documentElement).getPropertyValue('--ease');
    return Promise.allSettled(cutNames().map((el) => el.animate?.([{ height: `${from(el)}px` }, { height: `${to(el)}px` }], { duration: ms('--dur-slow'), easing, fill: 'both' }).finished));
  };
  const settle = () => cutNames().forEach((el) => el.getAnimations?.().forEach((a) => a.cancel()));
  const toggle = () => {
    was.current = new Map(cutNames().map((el) => [el.dataset.cut!, heightOf(el)]));
    setFull(!full);
    if (!full || still()) return setWhole(!full);
    const line = parseFloat(getComputedStyle(ref.current!).lineHeight);
    void ease(heightOf, () => line).then(() => setWhole(false));
  };
  useLayoutEffect(() => {
    const from = was.current;
    was.current = null;
    if (!whole) return settle();
    if (from && !still()) void ease((el) => from.get(el.dataset.cut!) ?? 0, heightOf).then(settle);
  }, [whole]);

  const opens = ({ row }: Named) => {
    const { id, title } = row.plan.project;
    return { type: 'button' as const, 'data-bar': id, 'aria-label': `${title}, ${row.st.pill}`, onClick: () => props.onProject(id) };
  };
  const name = (n: Named) => {
    const { project } = n.row.plan;
    const cls = ['pcqname', signed(n.look) && 'signed', n.cut && (whole ? 'whole' : 'cut')].filter(Boolean).join(' ');
    const look = {
      className: cls,
      style: { marginLeft: n.at, width: n.room },
      ...(n.cut ? { 'data-cut': project.id } : {}),
      children: (
        <>
          <Sign look={n.look === 'is-empty' ? '' : n.look} />
          {project.title}
        </>
      ),
    };
    return n.cut && !whole && !phone ? <button {...opens(n)} {...look} /> : <span aria-hidden="true" {...look} />;
  };

  return (
    <>
      <div className="pcquiet">
        <Months st={st} on={on} />
        <span ref={ref} id={id} className="pcqrows">
          {names.map((n) => {
            const [from, to] = [Math.min(n.left, n.at), Math.max(n.right, n.at + n.room)];
            const s = spanOf(n.row, st);
            return (
              <span key={n.row.plan.project.id} className="pcqrow">
                {/* Behind the bars and the names, so it shows between the rows and where a row has neither. */}
                <i className={`pcqnow${now > from - 2 && now < to + 2 ? ' behind' : ''}`} style={{ left: now }} />
                <span className={['pcqbar', n.look, s.before && 'before', s.after && 'after', n.overStart && 'overstart', n.overEnd && !s.after && 'overend'].filter(Boolean).join(' ')} style={{ left: n.left, width: n.right - n.left }}>
                  <span>
                    <i style={{ width: `${s.fill}%` }} />
                  </span>
                </span>
                {name(n)}
                {!(n.cut && !whole && !phone) && <button {...opens(n)} className="pcqopen" style={{ left: from, width: to - from }} />}
              </span>
            );
          })}
        </span>
        {/* Past a card's worth of names: the ones going on as they should, slim and unnamed, under how many they are. */}
        {slim.length > 0 && (
          <span className="pcqplain" aria-hidden="true">
            <span>{fine(slim).join(', ')}</span>
            {/* One paused and over before the stretch is counted, with no dates in it to draw. */}
            {slim.filter((row) => row.plan.project.end >= st.start).map((row) => {
              const s = spanOf(row, st);
              return (
                <span key={row.plan.project.id} className="pcqslim">
                  <span className={`pcqbar ${lookOf(row)}`} style={{ left: `${s.left}%`, width: `${s.width}%` }} />
                </span>
              );
            })}
          </span>
        )}
      </div>
      <div className="pcqfoot">
        <span className="pccounts small" aria-hidden="true">
          {wrong(rows).map(({ look, text }) => (
            <span key={look} className={wordClass(look)}>
              <Sign look={look} />
              {text}
            </span>
          ))}
        </span>
        {names.some((n) => n.cut) && (
          <Button variant="quiet" type="button" className="pcqfull" iconEnd={full ? 'chevron-up' : 'chevron-down'} aria-pressed={full} aria-controls={id} onClick={toggle}>
            Full names
          </Button>
        )}
      </div>
    </>
  );
}
