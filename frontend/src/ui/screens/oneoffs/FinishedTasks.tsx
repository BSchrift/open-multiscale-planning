// Every finish of a one off, newest first in months, ten at a time with more on request, and searchable by each word's
// start in its title, description or tags (core/search.ts), so a very long history stays usable. Unticking a row keeps it here until the list closes, so a slip can be re-ticked. With tags
// chosen in the tag filter, only the finishes of tasks with them, each row showing its other tags.

import { useId, useState } from 'react';
import { formatMonthLong, localDate } from '../../../core/dates';
import { doneWords } from '../../../core/dayWords';
import { finishedCount, finishedTasks } from '../../../core/queries';
import type { FinishedRow } from '../../../core/queries';
import { matcher } from '../../../core/search';
import { matchesFilter, tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import { retickOneOff, untickOneOff } from '../../../core/tasks';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { Became } from '../../components/task/Became';
import { useOpenTask } from '../../components/task/TaskName';
import { Said, TaskRow } from '../../components/TaskRow';
import { Button } from '../../components/ds/Button';
import { Empty } from '../../components/ds/Layout';
import { FoldHeader } from '../../components/ds/Parts';
import { nothingTagged } from '../../components/ds';
import { TagPills } from '../../components/ds/TagPill';

const PAGE = 10;
const MORE = 20;

function monthName(date: string, thisYear: string): string {
  return date.slice(0, 4) === thisYear ? formatMonthLong(date) : `${formatMonthLong(date)} ${date.slice(0, 4)}`;
}

export function FinishedTasks(props: { filter: TagFilter | null; colourOf(tag: string): TagColour }) {
  const { filter } = props;
  const { clock } = useApp();
  const on = useToday();
  const openTask = useOpenTask();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [undone, setUndone] = useState<ReadonlyMap<string, FinishedRow>>(new Map());
  const all = useQuery(async (sql) => ({ any: await finishedCount(sql), here: await finishedCount(sql, { tags: filter }) }), [filter]).data;
  const m = matcher(search);
  const finds = (row: FinishedRow) => m.test([row.title, row.notes], row.tags);
  const { data } = useQuery(
    async (sql) => {
      if (!open) return { rows: [], count: 0 };
      // Searched, every finish is read and matched here, then shown as many at a time as without.
      if (!m.empty) {
        const found = (await finishedTasks(sql, { limit: -1, tags: filter })).filter(finds);
        return { rows: found.slice(0, shown), count: found.length };
      }
      const rows: FinishedRow[] = [];
      for (let offset = 0; offset < shown; offset += PAGE) rows.push(...(await finishedTasks(sql, { offset, tags: filter })));
      return { rows, count: await finishedCount(sql, { tags: filter }) };
    },
    [open, search, shown, filter],
  );
  const toggle = useMutation(async (w, row: FinishedRow, reopen: boolean) => {
    await (reopen ? untickOneOff : retickOneOff)(w, row.id, clock);
    return true;
  });

  if (!all?.any && !open) return null;
  const zone = clock.zone();
  const q = search.trim();
  const kept = [...undone.values()].filter((r) => finds(r) && matchesFilter(r.tags, filter) && !data?.rows.some((x) => x.id === r.id));
  const rows = [...(data?.rows ?? []), ...kept].sort((a, b) => b.done_at.localeCompare(a.done_at));
  const count = (data?.count ?? 0) + kept.length;
  const more = (data?.count ?? 0) - (data?.rows.length ?? 0);
  const thisYear = on.slice(0, 4);

  const close = () => {
    setOpen(false);
    setSearch('');
    setShown(PAGE);
    setUndone(new Map());
  };
  const flip = async (row: FinishedRow) => {
    const reopen = !undone.has(row.id);
    if (!(await toggle.run(row, reopen))) return;
    const next = new Map(undone);
    if (reopen) next.set(row.id, row);
    else next.delete(row.id);
    setUndone(next);
  };

  let lastMonth = '';
  return (
    <div className="stack8 oofinished">
      <h2 className="foldheading">
        <FoldHeader label="Done tasks" count={all?.here ?? 0} open={open} controls={id} onToggle={() => (open ? close() : setOpen(true))} />
      </h2>
      {open && (
        <section id={id} className="card stack8" aria-label="Done tasks">
          <input
            className="field"
            type="search"
            aria-label="Search done tasks"
            placeholder="Search done tasks"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setShown(PAGE);
            }}
          />
          {/* A search's count, or the one line that nothing matches; without one the fold's own count says it. */}
          <div className="small quiet" role="status">
            {data && q && (count ? `${count} matching` : `No matches for “${q}”.`)}
          </div>
          {rows.map((row) => {
            const day = localDate(row.done_at, zone);
            const month = monthName(day, thisYear);
            const heading = month !== lastMonth;
            lastMonth = month;
            const checked = !undone.has(row.id);
            const tags = tagsShown(row.tags, filter);
            return (
              <div key={row.id}>
                {heading && <h3>{month}</h3>}
                <TaskRow
                  title={row.title}
                  kind="one_off"
                  checked={checked}
                  quietTick
                  line={checked ? <Said {...doneWords(day, on)} /> : 'Not done'}
                  pills={tags.length > 0 && <TagPills tags={tags} colourOf={props.colourOf} size="meta" />}
                  onOpen={() => openTask(row.task_id)}
                  onToggle={() => void flip(row)}
                >
                  {checked && row.became_type && row.became_id && <Became became={{ type: row.became_type, id: row.became_id }} />}
                </TaskRow>
              </div>
            );
          })}
          {data && !q && count === 0 && <Empty>{filter ? nothingTagged('Done tasks', filter) : 'No done tasks.'}</Empty>}
          {more > 0 && (
            <div>
              <Button size="compact" type="button" onClick={() => setShown(shown + MORE)}>
                {more > MORE ? `Show ${MORE} more of ${more}` : `Show ${more} more`}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
