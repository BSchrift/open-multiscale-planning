// Drawings of the stretch: its months, a slim bar a project, and a project's own timeline. The current plan's card draws
// named ones (NamedBars.tsx). Each says nothing to a screen reader: what it's on has its words.

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate, formatMonth } from '../../../../core/dates';
import type { Stretch } from '../../../../core/plan';
import type { LocalDate } from '../../../../core/types';
import { TimelineDiamond } from '../../../components/MilestoneDiamond';
import { axisPercent } from '../../../components/TimelineBar';
import type { StretchRow, WeekAim } from '../model';
import { lookOf, monthsNamed, spanOf, todayAt } from './model';

interface Scale {
  st: Stretch;
  /** Today. */
  on: LocalDate;
}

/** The stretch's first and last days, the months between and Today, over a timeline. */
export function Months(props: Scale & { large?: boolean }) {
  const { st, on, large } = props;
  const { ref, width, font } = useBox();
  // Near an end, Today's word would run into that day's, so its line goes without.
  const clear = (day: LocalDate, away: number) => textWidth(formatDate(day), font) + textWidth('Today', font) / 2 + 6 < away;
  const at = (todayAt(st, on) / 100) * width;
  const today = !width || (clear(st.start, at) && clear(st.end, width - at));
  return (
    <span ref={ref} className="pcmonths" aria-hidden="true">
      <span>{formatDate(st.start)}</span>
      {/* At the accessibility text sizes only the ends fit. */}
      {!large &&
        monthsNamed(st, on).map(({ month, left }) => (
          <span key={month} style={{ left: `${left}%` }}>
            {formatMonth(month)}
          </span>
        ))}
      {!large && today && <b style={{ left: `${todayAt(st, on)}%` }}>Today</b>}
      <span className="end">{formatDate(st.end)}</span>
    </span>
  );
}

/** Today's line over the bars. */
function Chart(props: Scale & { className: string; children: ReactNode }) {
  return (
    <span className={`pcchart ${props.className}`} aria-hidden="true">
      {props.children}
      <i className="pctoday" style={{ left: `${todayAt(props.st, props.on)}%` }} />
    </span>
  );
}

/** A project's bar: outlined over its dates and filled as far as its work is done, with a pause's gaps in what's left. */
function Bar(props: { row: StretchRow; st: Stretch }) {
  const { row, st } = props;
  const s = spanOf(row, st);
  const cls = ['pcbar', lookOf(row), s.before && 'before', s.after && 'after'].filter(Boolean).join(' ');
  return (
    <span className={cls} style={{ left: `${s.left}%`, width: `${s.width}%` }}>
      {row.st.pill === 'Paused' && <em style={{ left: `${(s.fill + 100) / 2}%` }} />}
      <i style={{ width: `${s.fill}%` }} />
    </span>
  );
}

/** A project's own timeline, in an opened view: its bar, its milestones and its end. */
export function ProjectTrack({ row, st, on }: Scale & { row: StretchRow }) {
  return (
    <Chart st={st} on={on} className="track">
      <span className="pcline">
        <Bar row={row} st={st} />
      </span>
      {row.marks.map((m) => (
        <TimelineDiamond key={m.key} percent={axisPercent(st, m.date)} state={m.state} />
      ))}
    </Chart>
  );
}

/** A slim bar a project, goal by goal, for the largest text sizes, where a name has no room on its bar. */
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

/** An aim's week on desktop: done solid, planned striped, the aim as a tick. Its words are beside it and in the row's name. */
export function AimBar(props: { aim: WeekAim }) {
  const { aim, done, ahead } = props.aim;
  const pct = (n: number) => `${(n / Math.max(aim, done + ahead, 1)) * 100}%`;
  return (
    <span className="staim" aria-hidden="true">
      <span className="stdone" style={{ width: pct(done) }} />
      <span className="stplanned" style={{ left: pct(done), width: pct(ahead) }} />
      <span className="stmtick" style={{ left: pct(aim) }} />
    </span>
  );
}

/** An element's width and text style as drawn, kept as either changes, and as they were while its page is out of sight. */
export function useBox() {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState({ width: 0, font: '' });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      if (!el.clientWidth) return;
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
export function textWidth(text: string, font: string): number {
  canvas ??= document.createElement('canvas').getContext('2d');
  if (!canvas) return text.length * 6;
  canvas.font = font;
  // The app's digits are all one width, a 0's, which a canvas can't be told.
  return canvas.measureText(text.replace(/\d/g, '0')).width;
}
