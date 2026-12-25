// Every finish of a one off, newest first in months, ten at a time with more on request, and searchable by each word's
// start in its title, description or tags (core/search.ts), so a very long history stays usable. Unticking a row keeps it here until the list closes, so a slip can be re-ticked. With tags
// chosen in the tag filter, only the finishes of tasks with them, each row showing its other tags.

import { useId, useRef, useState } from 'react';
import { formatDate, localDate, today } from '../../../core/dates';
import { finishedCount, finishedTasks } from '../../../core/queries';
import type { FinishedRow } from '../../../core/queries';
import { matcher } from '../../../core/search';
import { matchesFilter, tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import { retickOneOff, untickOneOff } from '../../../core/tasks';
import { useApp, useMutation, useQuery } from '../../app/store';
import { Became } from '../../components/task/Became';
import { useOpenTask } from '../../components/task/TaskName';
import { TaskRow } from '../../components/TaskRow';
import { Button } from '../../components/ds/Button';
import { Fold } from '../../components/ds/Fold';
import { TagPills } from '../../components/ds/TagPill';

const PAGE = 10;
const MORE = 20;

function monthName(date: string, thisYear: string): string {
  const name = new Date(`${date.slice(0, 7)}-01T00:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  return date.slice(0, 4) === thisYear ? name : `${name} ${date.slice(0, 4)}`;
}

export function FinishedTasks(props: { filter: TagFilter | null; colourOf(tag: string): TagColour }) {
  const { filter } = props;
  const { clock, layout } = useApp();
  const openTask = useOpenTask();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [undone, setUndone] = useState<ReadonlyMap<string, FinishedRow>>(new Map());
  const any = useQuery((sql) => finishedCount(sql), []).data ?? 0;
  const m = matcher(search);
  const finds = (row: FinishedRow) => m.test([row.title, row.notes], row.tags);
  const { data: read } = useQuery(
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
  // While it shuts, what it last showed stays, rather than the nothing read for it closed.
  const last = useRef(read);
  if (open) last.current = read;
  const data = last.current;
  const toggle = useMutation(async (w, row: FinishedRow, reopen: boolean) => {
    await (reopen ? untickOneOff : retickOneOff)(w, row.id, clock);
    return true;
  });

  if (!any && !open) return null;
  const zone = clock.zone();
  const q = search.trim();
  const kept = [...undone.values()].filter((r) => finds(r) && matchesFilter(r.tags, filter) && !data?.rows.some((x) => x.id === r.id));
  const rows = [...(data?.rows ?? []), ...kept].sort((a, b) => b.done_at.localeCompare(a.done_at));
  const count = (data?.count ?? 0) + kept.length;
  const more = (data?.count ?? 0) - (data?.rows.length ?? 0);
  const thisYear = today(clock).slice(0, 4);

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
      <div>
        <button className={layout === 'phone' ? 'link' : 'link small'} type="button" aria-expanded={open} aria-controls={id} onClick={() => (open ? close() : setOpen(true))}>
          Done tasks
        </button>
      </div>
      <Fold open={open} id={id}>
        <section className="card stack8" aria-label="Done tasks">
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
          <div className="small quiet" role="status">
            {data && `${count} ${q ? 'matching' : 'done'}`}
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
                  line={checked ? `Done ${formatDate(day)}` : 'Not done'}
                  pills={tags.length > 0 && <TagPills tags={tags} colourOf={props.colourOf} size="meta" />}
                  onOpen={() => openTask(row.task_id)}
                  onToggle={() => void flip(row)}
                >
                  {checked && row.became_type && row.became_id && <Became became={{ type: row.became_type, id: row.became_id }} />}
                </TaskRow>
              </div>
            );
          })}
          {data && count === 0 && <p className="small quiet">No done tasks match.</p>}
          {more > 0 && (
            <div>
              <Button size="compact" type="button" onClick={() => setShown(shown + MORE)}>
                {`Show ${Math.min(MORE, more)} more, ${more} older`}
              </Button>
            </div>
          )}
        </section>
      </Fold>
    </div>
  );
}
