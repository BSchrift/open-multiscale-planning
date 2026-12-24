// Everything done, newest first, a page at a time as the end comes near: under day headings in Done's All, or flat with
// each row's date in Search. A page's finishes are found through the indexes (core/done.ts); words typed go through
// Search's list (core/search.ts). Each circle unmarks its finish, whose row stays until the list is left.

import { useEffect, useId, useRef, useState } from 'react';
import { localDate } from '../../../core/dates';
import { finishesFound, loadDonePage } from '../../../core/done';
import type { DoneFinish } from '../../../core/done';
import { searchList } from '../../../core/search';
import { tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import type { LocalDate } from '../../../core/types';
import { useApp, useQuery, useToday } from '../../app/store';
import { Button, nothingTagged } from '../../components/ds';
import { TagPills } from '../../components/ds/TagPill';
import { pastDay } from '../../components/blocks/describe';
import { Said, TaskRow } from '../../components/TaskRow';
import { useOpenTask } from '../../components/task/TaskName';
import { FinishMark, useFinishMarks } from './finishMarks';
import type { FinishDay } from './finishMarks';
import './done.css';

/** Search's matches are shown this many at a time. */
const FOUND = 30;

/** How many to show for about `about` of them, so the last day shown is whole. */
function wholeDays<T>(list: readonly T[], about: number, dayOf: (x: T) => LocalDate): number {
  let n = Math.min(about, list.length);
  while (n > 0 && n < list.length && dayOf(list[n]!) === dayOf(list[n - 1]!)) n++;
  return n;
}

/** The nearest box around an element that scrolls, or null for the window. */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let up = el.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return null;
}

/** Where a finish is from: 'Kitchen shelves, Shelves up', 'One off', 'Milestone reached, Kitchen shelves'. */
export function finishedWhere(f: DoneFinish): string {
  if (f.type === 'milestone') return ['Milestone reached', f.project].filter(Boolean).join(', ');
  return f.kind === 'one_off' ? 'One off' : [f.project, f.milestone].filter(Boolean).join(', ');
}

export function DoneList(props: { typed?: string; known?: readonly string[]; filter: TagFilter | null; colourOf(tag: string): TagColour; flat?: boolean }) {
  const { filter, known, flat } = props;
  const typed = (props.typed ?? '').trim();
  const { db, clock } = useApp();
  const today = useToday();
  const openTask = useOpenTask();
  const id = useId();
  const [pages, setPages] = useState(1);
  const showing = `${typed} ${filter?.match} ${filter?.tags.join(' ')}`;
  const [seen, setSeen] = useState(showing);
  if (seen !== showing) {
    setSeen(showing);
    setPages(1);
  }
  const marks = useFinishMarks(showing);

  // shortcut: a change reads every page shown again; keep the pages not changed once people scroll back years.
  const read = useQuery(
    async (sql) => {
      const days: FinishDay[] = [];
      if (typed) {
        const list = searchList(db);
        await list.ready();
        const hits = (list.find(typed, known).find((g) => g.kind === 'done')?.hits ?? []).filter((h) => h.state === 'done' && h.day).sort((a, b) => (b.day ?? '').localeCompare(a.day ?? ''));
        const upTo = wholeDays(hits, FOUND * pages, (h) => localDate(h.day!, clock.zone()));
        const found = await finishesFound(sql, clock, filter ? hits : hits.slice(0, upTo), filter);
        const some = filter ? wholeDays(found, FOUND * pages, (f) => localDate(f.at, f.zone)) : found.length;
        for (const f of found.slice(0, some)) {
          const date = localDate(f.at, f.zone);
          if (days.at(-1)?.date === date) days.at(-1)!.finished.push(f);
          else days.push({ date, finished: [f] });
        }
        return { days, pages, more: filter ? found.length > some : hits.length > upTo };
      }
      let next: LocalDate | null = today;
      for (let n = 0; n < pages && next; n++) {
        const page = await loadDonePage(sql, clock, next, filter);
        days.push(...page.days);
        next = page.next;
      }
      return { days, pages, more: !!next };
    },
    [typed, known, filter, pages, today],
  ).data;

  // The next page is read as the end comes within a screen or so; Show more does it too, by hand.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el || !read?.more || !('IntersectionObserver' in window)) return;
    const watch = new IntersectionObserver((seenNow) => seenNow.some((e) => e.isIntersecting) && setPages(read.pages + 1), { root: scroller(el), rootMargin: '600px 0px' });
    watch.observe(el);
    return () => watch.disconnect();
  }, [read]);

  if (!read) return null;
  // A day whose only finishes were unmarked here keeps its place.
  const dates = new Map(read.days.map((d) => [d.date, d]));
  for (const k of marks.kept) if (!dates.has(k.date)) dates.set(k.date, { date: k.date, finished: [] });
  const days = [...dates.values()].sort((a, b) => b.date.localeCompare(a.date));

  const row = (day: FinishDay) =>
    marks.rows(day, -1).map((r) => {
      const { finish: f, done } = r;
      const flip = (on: boolean) => void marks.flip(day, f, on);
      const where = [finishedWhere(f), f.deleted && 'deleted'].filter(Boolean).join(', ');
      const line = !done ? 'Not done' : flat ? [pastDay(day.date, today), where].filter(Boolean).join(' · ') : where;
      const tags = tagsShown(f.tags, filter);
      return (
        <li key={f.id}>
          {f.type === 'milestone' ? (
            <div className="taskline dlrow k-project">
              <FinishMark row={r} onFlip={flip} />
              <div className="dlrt">
                <span className="dlname">{f.title}</span>
                <span className="dlmeta">{line}</span>
              </div>
            </div>
          ) : (
            <TaskRow
              title={f.title}
              kind={f.kind}
              checked={done}
              locked={f.deleted}
              line={line}
              pills={tags.length > 0 && <TagPills tags={tags} colourOf={props.colourOf} size="meta" />}
              onOpen={f.deleted || !f.task_id ? undefined : () => openTask(f.task_id!)}
              onToggle={flip}
            />
          )}
        </li>
      );
    });

  const none = typed ? `No matches for “${typed}”` : filter ? nothingTagged('Done', filter) : 'Nothing done yet';
  return (
    <div className={flat ? 'doneall flat' : 'doneall'}>
      {!days.length && <p className={flat ? 'srnone' : 'card doneempty'}>{none}</p>}
      {flat
        ? days.length > 0 && (
            <ul className="dllist" aria-label="Done">
              {days.flatMap(row)}
            </ul>
          )
        : days.map((day) => (
            <div key={day.date} className="stack8">
              <h2 className="subhead">
                <span id={`${id}-${day.date}`}>{pastDay(day.date, today)}</span>
                {day.finished.length > 0 && (
                  <span className="donecount">
                    <Said shown={` · ${day.finished.length}`} said={`, ${day.finished.length} done`} />
                  </span>
                )}
              </h2>
              <ul className="card dllist" aria-labelledby={`${id}-${day.date}`}>
                {row(day)}
              </ul>
            </div>
          ))}
      {read.more && (
        <div ref={end}>
          <Button size="compact" type="button" onClick={() => setPages(read.pages + 1)}>
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}
