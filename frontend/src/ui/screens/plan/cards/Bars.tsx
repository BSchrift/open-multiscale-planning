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
import { lookOf, monthsNamed, pack, spanOf, todayAt } from './model';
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

/** A project's bar: outlined over its dates, filled as far as its work is done. */
function Bar(props: { row: StretchRow; st: Stretch }) {
  const s = spanOf(props.row, props.st);
  const cls = ['pcbar', lookOf(props.row), s.before && 'before', s.after && 'after'].filter(Boolean).join(' ');
  return (
    <span className={cls} data-bar={props.row.plan.project.id} style={{ left: `${s.left}%`, width: `${s.width}%` }}>
      <i style={{ width: `${s.fill}%` }} />
    </span>
  );
}

/** A project's own timeline, in an opened view: its bar, its milestones and end, and this week. */
export function ProjectTrack(props: Scale & { row: StretchRow; week: LocalDate }) {
  const { st, on, row } = props;
  const week = weekColumn(st, props.week);
  return (
    <Chart st={st} on={on} className="track">
      {week && <i className="pcweek" style={{ left: `${week.left}%`, width: `${week.width}%` }} />}
      <span className="pcline">
        <Bar row={row} st={st} />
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
                <Bar row={row} st={props.st} />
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
            const s = spanOf(row, st);
            return { row, from: s.left, to: s.left + s.width };
          });
          return (
            <span key={card.key} className="pclane">
              <span className="pclanename">{card.title}</span>
              <Chart st={st} on={on} className="thin">
                {pack(bars.toSorted((a, b) => a.from - b.from), 1).map((line) => (
                  <span key={line[0]!.row.plan.project.id} className="pcline">
                    {line.map(({ row }) => (
                      <Bar key={row.plan.project.id} row={row} st={st} />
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
  return canvas.measureText(text).width;
}

/** What a name has either side of it on its bar, in px. */
const NAME_PAD = 6;

/**
 * Option 3: bars that carry their names, on as few lines as they fit. A name longer than its bar runs on past the end,
 * or starts before it where the stretch ends too soon, and nothing else is put in its way.
 */
export function NamedBars(props: Scale & { rows: readonly StretchRow[] }) {
  const { st, on } = props;
  const { ref, width, font } = useBox();
  const bars = width
    ? props.rows.map((row) => {
        const s = spanOf(row, st);
        const [left, right] = [(s.left / 100) * width, ((s.left + s.width) / 100) * width];
        const name = Math.min(width, textWidth(row.plan.project.title, font) + 2 * NAME_PAD + 1);
        const at = Math.min(left, width - name);
        return { row, at, from: at, to: Math.max(right, at + name) };
      })
    : [];
  return (
    <span ref={ref} className="pcnamed">
      <Chart st={st} on={on} className="named">
        {pack(bars.toSorted((a, b) => a.from - b.from || b.to - a.to), 4).map((line) => (
          <span key={line[0]!.row.plan.project.id} className="pcline">
            {line.map(({ row, at }) => (
              <span key={row.plan.project.id}>
                <Bar row={row} st={st} />
                <span className="pconbar" style={{ left: at }}>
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
      <span key={row.plan.project.id} className={`pcbar ${lookOf(row)}`}>
        <i style={{ width: `${row.st.pct}%` }} />
      </span>
    ))}
  </span>
);
