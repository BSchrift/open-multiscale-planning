// All: everything done, newest first under day headings, each with how many were done that day. A page is read at a time
// as the end comes near, or by Show more, and what's typed is found through Search's list (core/done.ts).

import { useEffect, useId, useRef, useState } from 'react';
import { DonePages, findDone } from '../../../core/done';
import type { DoneFinish, FinishDay, SeenFinish } from '../../../core/done';
import { getSettings } from '../../../core/records';
import { tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import type { Settings } from '../../../core/types';
import { useApp, useQuery, useToday } from '../../app/store';
import { pastDay } from '../../components/blocks/describe';
import { Button, nothingTagged } from '../../components/ds';
import { TagPills } from '../../components/ds/TagPill';
import { Said, TaskRow } from '../../components/TaskRow';
import { useOpenTask } from '../../components/task/TaskName';
import { FinishMark, finishRows, useFinishMark, useSeenFinishes } from './finishMarks';

/** A search's matches come about this many at a time, as pages do. */
const FOUND = 30;
/** The next page is read as the end comes this near. */
const NEAR = '600px 0px';

export interface DoneListData {
  /** What was asked for, the search and the filter: while another loads, this one's rows stay. */
  showing: string;
  days: FinishDay[];
  unmarked: SeenFinish[];
  pages: number;
  more: boolean;
  settings: Partial<Settings>;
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

/** What All lists, and `more` to read further back; nothing while it's not the view shown (`on`). */
export function useDoneList(props: { on: boolean; typed: string; known: readonly string[]; filter: TagFilter | null }): { data: DoneListData | undefined; more(): void } {
  const { on, known, filter } = props;
  const typed = props.typed.trim();
  const { db, clock } = useApp();
  const today = useToday();
  const [kept] = useState(() => new DonePages(clock));
  // Before the read below, so its pages hear a change before it reads them again.
  useEffect(() => db.subscribe((change) => kept.changed(change)), [db, kept]);
  const showing = JSON.stringify([on, typed, filter]);
  const [pages, setPages] = useState({ showing, count: 1 });
  const count = pages.showing === showing ? pages.count : 1;
  const seen = useSeenFinishes(showing);
  const { data } = useQuery(
    async (sql): Promise<DoneListData | undefined> => {
      if (!on) return undefined;
      const settings = await getSettings(sql);
      const { days, more } = typed ? await findDone(sql, clock, { typed, known, filter, about: FOUND * count }) : await kept.read(sql, today, filter, count);
      return { showing, days, unmarked: await seen.unmarked(sql, days), pages: count, more, settings };
    },
    // The tags known are read again after each change to a tag, and only a # looks at them.
    [on, typed, typed.includes('#') ? known : null, filter, count, today, seen.key],
  );
  return { data: on ? data : undefined, more: () => data?.showing === showing && setPages({ showing, count: data.pages + 1 }) };
}

export function DoneList(props: { data: DoneListData; typed: string; filter: TagFilter | null; colourOf(tag: string): TagColour; onMore(): void }) {
  const { data, filter, onMore } = props;
  const typed = props.typed.trim();
  const today = useToday();
  const openTask = useOpenTask();
  const mark = useFinishMark();
  const id = useId();

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const watch = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && onMore(), { root: scroller(el), rootMargin: NEAR });
    watch.observe(el);
    return () => watch.disconnect();
    // Watched afresh once each page is in, since an end still in view says nothing new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // A day with nothing left done but what was unmarked here keeps its place.
  const byDate = new Map(data.days.map((d) => [d.date, d]));
  for (const { date } of data.unmarked) if (!byDate.has(date)) byDate.set(date, { date, finished: [] });
  const days = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  const shown = data.days.reduce((n, d) => n + d.finished.length, 0);

  return (
    <div className="doneall">
      {/* Mounted from the start, as a live region that arrives already filled can go unread. */}
      <span className="sr" role="status">
        {typed && (shown ? `${data.more ? 'First ' : ''}${shown} matching` : 'No matches')}
      </span>
      {!days.length && <p className="card doneempty">{typed ? `No matches for “${typed}”` : filter ? nothingTagged('Done', filter) : 'Nothing done yet'}</p>}
      {days.map((day) => (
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
            {finishRows(day, data.unmarked)
              .reverse()
              .map((row) => {
                const { finish: f, done } = row;
                const line = done ? [finishedWhere(f), f.deleted && 'deleted'].filter(Boolean).join(', ') : 'Not done';
                const tags = tagsShown(f.tags, filter);
                return (
                  <li key={f.id}>
                    {f.type === 'milestone' ? (
                      <div className="taskline dlrow k-project">
                        <FinishMark row={row} onMark={mark} />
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
                        onOpen={f.deleted ? undefined : () => openTask(f.task_id!)}
                        onToggle={(on, box) => void mark(f, on, box)}
                      />
                    )}
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
      {data.more && (
        <div ref={end}>
          <Button size="compact" type="button" onClick={onMore}>
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}
