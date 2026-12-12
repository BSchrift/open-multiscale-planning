// One offs: things to do that don't belong to a project. One-time ones soonest first with undated last, then the
// repeating ones in their own group, then everything finished. One-time ones ticked today wait behind Show completed
// until the day changes. The tag filter's slot after the title shows only the one offs with the chosen tags, and
// Finished tasks only the finished ones with them.

import { useId, useState } from 'react';
import { isRepeating } from '../../../core/schedule';
import type { OneOffRow as Row } from '../../../core/schedule';
import { applyPlanChange } from '../../../core/plan';
import { cachedTagList } from '../../../core/queries';
import { getSettings } from '../../../core/records';
import { colourOf, hereCounts, matchesFilter, tagsOf, tagsShown } from '../../../core/tags';
import type { PlanChange } from '../../../core/plan';
import { placedMessage, placeSetTimes } from '../../../core/setTimes';
import type { Fields, Task } from '../../../core/types';
import type { ScreenProps } from '../../app/registry';
import { useShowCompleted } from '../../app/showCompleted';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { OneOffForm, OneOffRow, useOneOffTick } from '../../components/oneoff';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { ShowCompleted } from '../../components/ShowCompleted';
import { FinishedTasks } from './FinishedTasks';
import { oneOffList } from './rows';
import './oneoffs.css';
import { Button, nothingTagged, TagFilter, useTagFilter } from '../../components/ds';
import { TagPills } from '../../components/ds/TagPill';

export default function OneOffsScreen({ layout }: ScreenProps) {
  const day = useToday();
  const data = useQuery(
    async (sql, clock) => {
      const [rows, tags, settings] = await Promise.all([oneOffList(sql, clock), cachedTagList(sql), getSettings(sql)]);
      return { rows, known: tags.map((t) => t.tag), settings };
    },
    [day],
  ).data;
  const all = data?.rows ?? [];
  const known = data?.known ?? [];
  const { filter, setFilter, notice } = useTagFilter(data?.known);
  const statusId = useId();
  const ticks = useOneOffTick();
  const showCompleted = useShowCompleted();
  const { clock } = useApp();
  const toast = useToast();
  // A one off at a time of day lands then as it's added, which its toast says, with Undo.
  const create = useMutation(async (w, fields: Fields<'task'>) => {
    const id = await w.create('task', fields);
    return placeSetTimes(w, clock, { ...fields, id } as Task);
  });
  const undo = useMutation((w, reverse: PlanChange) => applyPlanChange(w, reverse));
  const [adding, setAdding] = useState(false);
  const repeatingId = useId();
  const phone = layout === 'phone';

  const save = async (fields: Fields<'task'>) => {
    const done = await create.run(fields);
    if (done === undefined) return false;
    if (done.placed.length) toast.show(placedMessage(done.placed, clock), { undo: () => undo.run(done) });
    setAdding(false);
    return true;
  };
  const tagColour = (tag: string) => (data ? colourOf(tag, data.settings) : colourOf(tag, {}));
  const rows = all.filter((r) => matchesFilter(tagsOf(r.task.tags), filter));
  const pills = (row: Row) => {
    const shown = tagsShown(tagsOf(row.task.tags), filter);
    return shown.length > 0 && <TagPills tags={shown} colourOf={tagColour} size="meta" />;
  };
  const list = (group: Row[]) => group.map((row) => <OneOffRow key={row.task.id} row={row} pills={pills(row)} onToggle={(r, box) => void ticks.toggle(r, box)} />);
  const once = rows.filter((r) => !isRepeating(r.task));
  const repeating = rows.filter((r) => isRepeating(r.task));

  const title = (
    <h1 className="mhead" aria-describedby={known.length > 0 || filter ? statusId : undefined}>
      One offs
    </h1>
  );
  const slot = (
    <TagFilter
      filter={filter}
      onChange={setFilter}
      known={known}
      here={hereCounts(all.map((r) => tagsOf(r.task.tags)))}
      shown={rows.length}
      total={all.length}
      colourOf={tagColour}
      phone={phone}
      statusId={statusId}
      notice={notice}
    />
  );

  return (
    <div className={phone ? 'stack oneoffs' : 'wrap stack32 oneoffs'}>
      <section className="stack8">
        {phone ? (
          <>
            {title}
            {slot}
          </>
        ) : (
          <div className="tagtitle">
            {title}
            {slot}
          </div>
        )}
        {phone ? (
          <p className="small quiet">Not part of a project or goal.</p>
        ) : (
          <p className="quiet">
            Things to do that don't belong to a project. Give one a date or a date range and it shows up in that plan and week, or on that day.
          </p>
        )}
        {phone ? (
          <div>
            <Button type="button" onClick={() => setAdding(true)}>
              Add one off
            </Button>
          </div>
        ) : (
          <OneOffForm onSave={save} />
        )}
        {filter && all.length > 0 && rows.length === 0 ? (
          <p className="quiet">{nothingTagged('One offs', filter)}</p>
        ) : (
          <div className="card">
            {list(once.filter((r) => showCompleted || !r.checked))}
            <ShowCompleted count={once.filter((r) => r.checked).length} list="One offs" />
          </div>
        )}
        {repeating.length > 0 && (
          <section className="oogroup" aria-labelledby={repeatingId}>
            <h2 id={repeatingId}>Repeating</h2>
            <div className="card">{list(repeating)}</div>
          </section>
        )}
        <div className="sr" role="status">
          {ticks.said}
        </div>
        <FinishedTasks filter={filter} colourOf={tagColour} />
      </section>
      {adding && (
        <Sheet label="Add a one off" tall onClose={() => setAdding(false)}>
          <OneOffForm onSave={save} onCancel={() => setAdding(false)} />
        </Sheet>
      )}
    </div>
  );
}
