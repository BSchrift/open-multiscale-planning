// Everything done, newest first, a page at a time as the end comes near: under day headings in Done's All, or flat with
// each row's date in Search. A page's finishes are found through the indexes (core/done.ts); words typed go through
// Search's list (core/search.ts). Each circle unmarks its finish, whose row stays until the list is left.

import { useEffect, useId, useRef, useState } from 'react';
import { addDays, formatDate, formatWeekday, localDate } from '../../../core/dates';
import { finishesFound, loadDonePage } from '../../../core/done';
import type { DoneFinish } from '../../../core/done';
import { searchList } from '../../../core/search';
import { tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import type { LocalDate } from '../../../core/types';
import { useApp, useQuery, useToday } from '../../app/store';
import { Button, nothingTagged } from '../../components/ds';
import { TagPills } from '../../components/ds/TagPill';
import { TaskRow } from '../../components/TaskRow';
import { useOpenTask } from '../../components/task/TaskName';
import { FinishMark, useFinishMarks } from './finishMarks';
import type { FinishDay } from './finishMarks';
import './done.css';

/** Search's matches are shown this many at a time. */
const FOUND = 30;

/** 'Today', 'Yesterday', 'Mon Dec 21', or 'Mon Dec 22, 2025' in another year. */
export function dayHeading(date: LocalDate, today: LocalDate): string {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  return `${formatWeekday(date)} ${formatDate(date)}${date.slice(0, 4) === today.slice(0, 4) ? '' : `, ${date.slice(0, 4)}`}`;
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
  const { db, clock, layout } = useApp();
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
        const hits = (list.find(typed, known).find((g) => g.kind === 'done')?.hits ?? []).filter((h) => h.state === 'done').sort((a, b) => (b.day ?? '').localeCompare(a.day ?? ''));
        const upTo = FOUND * pages;
        const found = await finishesFound(sql, clock, filter ? hits : hits.slice(0, upTo), filter);
        for (const f of found.slice(0, upTo)) {
          const date = localDate(f.at, f.zone);
          if (days.at(-1)?.date === date) days.at(-1)!.finished.push(f);
          else days.push({ date, finished: [f] });
        }
        return { days, pages, more: (filter ? found : hits).length > upTo };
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
      const line = !done ? 'Not done' : flat ? [dayHeading(day.date, today), where].filter(Boolean).join(' · ') : where;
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

  const Heading = layout === 'phone' ? 'h3' : 'h2';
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
              <Heading id={`${id}-${day.date}`} className="subhead">
                {dayHeading(day.date, today)}
              </Heading>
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
