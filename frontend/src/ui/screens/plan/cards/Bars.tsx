// PROTOTYPE: Plan as cards. The three drawings of the stretch: a slim bar a project, a lane a goal, and bars that carry
// their names. Each says nothing to a screen reader: the card it's on has its words.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate, formatMonth } from '../../../../core/dates';
import type { Stretch } from '../../../../core/plan';
import type { LocalDate } from '../../../../core/types';
import { TimelineDiamond } from '../../../components/MilestoneDiamond';
import { axisMonths, axisPercent } from '../../../components/TimelineBar';
import type { StretchRow } from '../model';
import { weekColumn } from '../Timeline';
import { lookOf, monthsNamed, pack, pieceOf, spanOf, todayAt } from './model';
import type { GoalCard } from './model';

interface Scale {
  st: Stretch;
  /** Today. */
  on: LocalDate;
}

/** The stretch's first and last days, the months between and Today, over a timeline. */
export function Months(props: Scale & { room?: number; large?: boolean }) {
  const { st, on, large } = props;
  return (
    <span className="pcmonths" aria-hidden="true">
      <span>{formatDate(st.start)}</span>
      {/* At the accessibility text sizes only the ends fit. */}
      {!large &&
        monthsNamed(st, on, props.room ?? 10).map(({ month, left }) => (
          <span key={month} style={{ left: `${left}%` }}>
            {formatMonth(month)}
          </span>
        ))}
      {!large && <b style={{ left: `${todayAt(st, on)}%` }}>Today</b>}
      <span className="end">{formatDate(st.end)}</span>
    </span>
  );
}

/** The months' lines and today's, behind and over the bars in them. */
function Chart(props: Scale & { className: string; children: ReactNode }) {
  const { st, on } = props;
  return (
    <span className={`pcchart ${props.className}`} aria-hidden="true">
      {axisMonths(st).map((m) => (
        <i key={m} className="gtick" style={{ left: `${axisPercent(st, m)}%` }} />
      ))}
      {props.children}
      <i className="pctoday" style={{ left: `${todayAt(st, on)}%` }} />
    </span>
  );
}

/** What's done of a bar, solid, what's late, hatched, and a pause's gaps in what's left, so none rests on colour. */
const Work = (props: { fill: number; owed: number; paused: boolean }) => (
  <>
    {props.paused && <em style={{ left: `${(props.fill + 100) / 2}%` }} />}
    <i style={{ width: `${props.fill}%` }} />
    {props.owed > props.fill && <b style={{ left: `${props.fill}%`, width: `${props.owed - props.fill}%` }} />}
  </>
);

/** A project's bar: outlined over its dates, filled as far as its work is done, and hatched where work is late. */
function Bar(props: Scale & { row: StretchRow }) {
  const s = spanOf(props.row, props.st, props.on);
  const cls = ['pcbar', lookOf(props.row), s.before && 'before', s.after && 'after'].filter(Boolean).join(' ');
  return (
    <span className={cls} data-bar={props.row.plan.project.id} style={{ left: `${s.left}%`, width: `${s.width}%` }}>
      <Work fill={s.fill} owed={s.owed} paused={props.row.st.pill === 'Paused'} />
    </span>
  );
}

/** A project as a short piece, with no dates: in a peek and on a tile. */
export const Piece = ({ row, later }: { row: StretchRow; later?: boolean }) => (
  <span className={`pcbar ${later ? 'is-later' : lookOf(row)}`} aria-hidden="true">
    {!later && <Work {...pieceOf(row)} paused={row.st.pill === 'Paused'} />}
  </span>
);

/** A project's own timeline, in an opened view: its bar, its milestones and end, and this week. */
export function ProjectTrack(props: Scale & { row: StretchRow; week: LocalDate }) {
  const { st, on, row } = props;
  const week = weekColumn(st, props.week);
  return (
    <Chart st={st} on={on} className="track">
      {week && <i className="pcweek" style={{ left: `${week.left}%`, width: `${week.width}%` }} />}
      <span className="pcline">
        <Bar row={row} st={st} on={on} />
      </span>
      {row.marks.map((m) => (
        <TimelineDiamond key={m.key} percent={axisPercent(st, m.date)} state={m.state} />
      ))}
    </Chart>
  );
}

/** Option 1: a slim bar a project, one under the other, the goals' a little apart in the order of their cards. */
export function ThinBars(props: Scale & { groups: readonly StretchRow[][] }) {
  return (
    <Chart st={props.st} on={props.on} className="thin">
      {props.groups
        .filter((g) => g.length)
        .map((g) => (
          <span key={g[0]!.plan.project.id} className="pcgroup">
            {g.map((row) => (
              <span key={row.plan.project.id} className="pcline">
                <Bar row={row} st={props.st} on={props.on} />
              </span>
            ))}
          </span>
        ))}
    </Chart>
  );
}

/** Option 2: a lane a goal, its name beside it, with its bars on as few lines as they fit. */
export function Lanes(props: Scale & { cards: readonly GoalCard[] }) {
  const { st, on } = props;
  return (
    <span className="pclanes" aria-hidden="true">
      <span />
      <Months st={st} on={on} room={17} />
      {props.cards
        .filter((c) => c.now.length)
        .map((card) => {
          const bars = card.now.map((row) => {
            const s = spanOf(row, st, on);
            return { row, from: s.left, to: s.left + s.width };
          });
          return (
            <span key={card.key} className="pclane">
              <span className="pclanename">{card.title}</span>
              <Chart st={st} on={on} className="thin">
                {pack(bars.toSorted((a, b) => a.from - b.from), 1).map((line) => (
                  <span key={line[0]!.row.plan.project.id} className="pcline">
                    {line.map(({ row }) => (
                      <Bar key={row.plan.project.id} row={row} st={st} on={on} />
                    ))}
                  </span>
                ))}
              </Chart>
            </span>
          );
        })}
    </span>
  );
}

/** An element's width and text style as drawn, kept as either changes. */
function useBox() {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState({ width: 0, font: '' });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const style = getComputedStyle(el);
      const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      setBox((was) => (was.width === el.clientWidth && was.font === font ? was : { width: el.clientWidth, font }));
    };
    read();
    if (typeof ResizeObserver !== 'function') return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    void document.fonts?.ready.then(read);
    return () => watch.disconnect();
  }, []);
  return { ref, ...box };
}

let canvas: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string, font: string): number {
  canvas ??= document.createElement('canvas').getContext('2d');
  if (!canvas) return text.length * 6;
  canvas.font = font;
  // The app's digits are all one width, a 0's, which a canvas can't be told.
  return canvas.measureText(text.replace(/\d/g, '0')).width;
}

/** What a name has either side of it on its bar, between it and a bar it's beside, and either side of today's line, in px. */
const NAME_PAD = 6;
const BESIDE = 5;
const CLEAR = 3;
/** The least of a name worth cutting it to: about seven letters. */
const LEAST = 44;

/**
 * Where a project's name goes: on its bar to one side of today's line, else clear beside the bar, whole in either. With
 * no room for all of it, it's cut on the bar, or beside one too short for that. It never crosses today's line, its bar's
 * end or, as lines are packed by it, another bar.
 */
function placeName(left: number, right: number, name: number, width: number, today: number): { at: number; room: number } {
  const crosses = today > left && today < right;
  const on = (crosses ? [[left, today - CLEAR + NAME_PAD], [today + CLEAR - NAME_PAD, right]] : [[left, right]]).map(([a, b]) => ({ at: a! + NAME_PAD, room: b! - a! - 2 * NAME_PAD }));
  const after = { at: right + BESIDE, room: (today > right ? today - CLEAR : width) - right - BESIDE };
  const from = today < left ? today + CLEAR : 0;
  const before = { at: Math.max(from, left - BESIDE - name), room: left - BESIDE - from };
  const whole = [...on, after, before].find((r) => r.room >= name);
  if (whole) return { at: whole.at, room: name };
  const most = (rooms: { at: number; room: number }[]) => rooms.toSorted((a, b) => b.room - a.room)[0]!;
  const cut = most(on);
  return cut.room >= LEAST ? cut : most([...on, after, before]);
}

/** Option 3: bars that carry their names, on as few lines as they fit. */
export function NamedBars(props: Scale & { rows: readonly StretchRow[] }) {
  const { st, on } = props;
  const { ref, width, font } = useBox();
  const today = (todayAt(st, on) / 100) * width;
  const bars = width
    ? props.rows.map((row) => {
        const s = spanOf(row, st, on);
        const [left, right] = [(s.left / 100) * width, ((s.left + s.width) / 100) * width];
        const { at, room } = placeName(left, right, Math.ceil(textWidth(row.plan.project.title, font)) + 2, width, today);
        return { row, at, room, from: Math.min(left, at), to: Math.max(right, at + room) };
      })
    : [];
  return (
    <span ref={ref} className="pcnamed">
      <Chart st={st} on={on} className="named">
        {pack(bars.toSorted((a, b) => a.from - b.from || b.to - a.to), 8).map((line) => (
          <span key={line[0]!.row.plan.project.id} className="pcline">
            {line.map(({ row, at, room }) => (
              <span key={row.plan.project.id}>
                <Bar row={row} st={st} on={on} />
                <span className="pconbar" style={{ left: at, width: room }}>
                  {row.plan.project.title}
                </span>
              </span>
            ))}
          </span>
        ))}
      </Chart>
    </span>
  );
}

/** Option 3's tile: a short piece a project, each filled as far as its work is done. */
export const Pieces = (props: { rows: readonly StretchRow[] }) => (
  <span className="pcpieces" aria-hidden="true">
    {props.rows.map((row) => (
      <Piece key={row.plan.project.id} row={row} />
    ))}
  </span>
);
