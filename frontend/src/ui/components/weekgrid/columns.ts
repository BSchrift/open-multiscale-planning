// Blocks whose times overlap, drawn side by side as a calendar draws them: Week's grid and phone day, Today's calendar,
// and the planning Schedule step share it. Blocks that overlap, directly or through another, make a group, from its
// first start to its last end. Each block takes the leftmost column free at its start, and the group is as many equal
// columns wide as it needed. On a narrow screen, columns narrower than MIN_COLUMN_PX would cut names to a letter or
// two, so a group draws as many as fit and +N more (MoreButton.tsx) lists the rest.

import { useLayoutEffect, useState } from 'react';
import type { CSSProperties } from 'react';

/** The narrowest column a block's name and kind stay readable in: two fit on a 320pt phone's day, not three. */
export const MIN_COLUMN_PX = 96;
/** No block is drawn shorter than a target; one that then meets the next goes beside it (dayLayout). */
export const BLOCK_MIN_PX = 24;
/** The strip +N more takes beside a group on a drawn day, a tap target wide. */
export const MORE_PX = 48;
const GAP = 4;
/** What the columns leave on their right for that strip. */
export const MORE_INSET = `${MORE_PX + GAP}px`;

export interface Columned<T> {
  item: T;
  col: number;
  /** The blocks it overlaps itself, by start. */
  with: T[];
}

export interface OverlapGroup<T> {
  start: number;
  end: number;
  cols: number;
  /** By start, then column: the order they're drawn and read in. */
  items: Columned<T>[];
}

/**
 * `drawnEnd`, where a block's box ends when it's drawn taller than its time (a floor height): blocks whose boxes meet
 * share columns, while `with` still lists only those whose times overlap.
 */
export function overlapGroups<T extends { start: number; end: number }>(list: readonly T[], drawnEnd: (item: T) => number = (item) => item.end): OverlapGroup<T>[] {
  const groups: OverlapGroup<T>[] = [];
  let ends: number[] = [];
  for (const item of [...list].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const end = drawnEnd(item);
    let group = groups[groups.length - 1];
    if (!group || item.start >= group.end) {
      group = { start: item.start, end, cols: 0, items: [] };
      groups.push(group);
      ends = [];
    }
    let col = ends.findIndex((e) => e <= item.start);
    if (col < 0) col = ends.length;
    ends[col] = end;
    group.end = Math.max(group.end, end);
    group.cols = Math.max(group.cols, col + 1);
    group.items.push({ item, col, with: [] });
  }
  for (const { items } of groups) {
    for (const c of items) c.with = items.filter((o) => o !== c && o.item.start < c.item.end && c.item.start < o.item.end).map((o) => o.item);
  }
  return groups;
}

/** A block's height over a day drawn at `hour` pixels an hour, `gap` pixels short of the next, never under a target's. */
export const drawnHeight = (b: { start: number; end: number }, hour: number, gap = 0): number => Math.max(BLOCK_MIN_PX, ((b.end - b.start) * hour) / 60 - gap);

/**
 * A day's blocks as every calendar draws them: grouped by the boxes they're drawn as, so two short ones whose boxes
 * would meet sit side by side as two at the same time do.
 */
export const dayLayout = <T extends { start: number; end: number }>(list: readonly T[], hour: number): OverlapGroup<T>[] => overlapGroups(list, (b) => b.start + (drawnHeight(b, hour) * 60) / hour);

/**
 * How many of a group's columns are drawn in a width: all of them while each gets MIN_COLUMN_PX, and before anything
 * is measured. Otherwise as many as fit beside `aside` pixels kept for +N more, and at least one.
 */
export function shownColumns(cols: number, width: number, aside = 0): number {
  const fit = (w: number) => Math.floor((w + GAP) / (MIN_COLUMN_PX + GAP));
  if (!width || fit(width) >= cols) return cols;
  return Math.max(1, Math.min(cols - 1, fit(aside ? width - aside - GAP : width)));
}

/** The col'th of cols equal columns between the insets, GAP apart, as a block's left and width. */
export function columnStyle(col: number, cols: number, left = '0px', right = '0px'): CSSProperties {
  const span = `(100% - ${left} - ${right} + ${GAP}px)`;
  return { left: `calc(${left} + ${span} * ${col} / ${cols})`, width: `calc(${span} / ${cols} - ${GAP}px)`, right: 'auto' };
}

/**
 * Rows for what waits above the week, each spanning days `from` to `to` (0 is the week's first): each takes the top
 * row free on all its days, so items on different days share a row and the strip is only as many rows tall as its
 * busiest day needs. Items of a `group`, such as one practice's sessions, go first and together, so a group keeps one
 * row across the week; the rest fill in under, in their order.
 */
export function laneRows(spans: readonly { from: number; to: number; group?: string }[]): { rows: number[]; count: number } {
  const taken: Set<number>[] = [];
  const rows: number[] = [];
  const order = [...spans.keys()].sort((a, b) => {
    const [x, y] = [spans[a]!.group, spans[b]!.group];
    return x === y ? 0 : x === undefined ? 1 : y === undefined ? -1 : x.localeCompare(y);
  });
  for (const i of order) {
    const { from, to } = spans[i]!;
    const free = (r: number) => !taken[r] || [...Array(to - from + 1).keys()].every((d) => !taken[r]!.has(from + d));
    let row = 0;
    while (!free(row)) row++;
    taken[row] ??= new Set();
    for (let d = from; d <= to; d++) taken[row]!.add(d);
    rows[i] = row;
  }
  return { rows, count: taken.length };
}

const names = new Intl.ListFormat('en-GB');

/** 'Overlaps Plan the week of Nov 16', or nothing. */
export const overlapsText = (others: readonly { title: string }[]) => (others.length ? `Overlaps ${names.format(others.map((o) => o.title))}` : '');

/** Said after a block's time: ' Overlaps Plan the week of Nov 16.' */
export const overlapNote = (others: readonly { title: string }[]) => (others.length ? ` ${overlapsText(others)}.` : '');

/** An element's width, read before it's painted and again as it resizes; 0 where nothing is laid out, as in tests. */
export function useWidth<E extends HTMLElement>(): [(el: E | null) => void, number] {
  const [el, setEl] = useState<E | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    // A page out of the layout while its tab is hidden measures nothing, so it keeps the width it had, and shows again
    // as it was rather than drawn for no width until the next measure.
    const read = () => {
      const width = el.getBoundingClientRect().width;
      if (width) setWidth(width);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return [setEl, width];
}
