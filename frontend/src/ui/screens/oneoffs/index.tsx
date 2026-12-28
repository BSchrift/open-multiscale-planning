// One offs: things to do that don't belong to a project. One-time ones soonest first with undated last, then the
// repeating ones in their own group, then those set to Later in a closed group of their own, then everything finished.
// A Later one that came back on its day says Back for a week, first among the undated. One-time ones ticked today wait
// behind Show completed until the day changes. The tag filter's slot after the title shows only the one offs with the
// chosen tags, and Finished tasks only the finished ones with them.

import { useEffect, useId, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { backSince, isLater } from '../../../core/later';
import { isRepeating } from '../../../core/schedule';
import type { OneOffRow as Row } from '../../../core/schedule';
import { getSettings } from '../../../core/records';
import { colourOf, hereCounts, matchesFilter, tagsOf, tagsShown } from '../../../core/tags';
import { placedMessage, placeSetTimes } from '../../../core/setTimes';
import type { Fields, Task } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useDrawnMark } from '../../app/drawn';
import { useLater } from '../../app/laterSetting';
import { useDrawn } from '../../app/drawn';
import type { ScreenProps } from '../../app/registry';
import { useShowCompleted } from '../../app/showCompleted';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { OneOffForm, OneOffRow, useOneOffTick } from '../../components/oneoff';
import { LaterDateForm, laterEntries, UNTIL_A_DATE, useLaterActions, useLaterChoices } from '../../components/later/LaterChoices';
import { LaterFold } from '../../components/later/LaterFold';
import { BackLine, LaterRow } from '../../components/later/LaterRow';
import { Menu } from '../../components/Menu';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { ShowCompleted } from '../../components/ShowCompleted';
import { FinishedTasks } from './FinishedTasks';
import { oneOffList } from './rows';
import './oneoffs.css';
import { Button, Fold, nothingTagged, TagFilter, useFilterTags, useTagFilter } from '../../components/ds';
import { TagPills } from '../../components/ds/TagPill';

export default function OneOffsScreen({ layout }: ScreenProps) {
  const day = useToday();
  const data = useQuery(
    async (sql, clock) => {
      const [rows, settings] = await Promise.all([oneOffList(sql, clock), getSettings(sql)]);
      return { rows, settings };
    },
    [day],
  ).data;
  useDrawnMark('oneoffs', !!data);
  const all = data?.rows ?? [];
  useDrawn('nav.oneoffs', !!data);
  const tags = useFilterTags(!!data)?.known;
  const known = tags ?? [];
  const { filter, setFilter, notice } = useTagFilter(tags);
  const statusId = useId();
  const ticks = useOneOffTick();
  const showCompleted = useShowCompleted();
  const { clock } = useApp();
  const toast = useToast();
  // A one off at a time of day lands then as it's added, which its toast says, with Undo.
  const create = useMutation(async (w, fields: Fields<'task'>) => {
    const id = await w.create('task', fields);
    const { placed, writes } = await placeSetTimes(w, clock, { ...fields, id } as Task);
    return { id, placed, rec: await recorded(w.sql, { writes }) };
  });
  const [adding, setAdding] = useState(false);
  const repeatingId = useId();
  const phone = layout === 'phone';

  const save = async (fields: Fields<'task'>) => {
    const done = await create.run(fields);
    if (done === undefined) return false;
    if (done.placed.length) toast.show(placedMessage(done.placed, clock), { step: { name: 'Place', subject: { type: 'task', id: done.id }, ...done.rec } });
    setAdding(false);
    return true;
  };
  const tagColour = (tag: string) => (data ? colourOf(tag, data.settings) : colourOf(tag, {}));
  const rows = all.filter((r) => matchesFilter(tagsOf(r.task.tags), filter));
  const pills = (row: Row) => {
    const shown = tagsShown(tagsOf(row.task.tags), filter);
    return shown.length > 0 && <TagPills tags={shown} colourOf={tagColour} size="meta" />;
  };
  const laterOn = useLater();
  const choices = useLaterChoices();
  const later = useLaterActions();
  const laterId = useId();
  const [laterOpen, setLaterOpen] = useState(false);
  // A right-click's Later on a row, at the pointer; and Until a date…'s field under the row it's for. el is the row.
  const [menu, setMenu] = useState<{ row: Row; at: { x: number; y: number }; el: HTMLElement } | null>(null);
  const [dateFor, setDateFor] = useState<{ row: Row; el: HTMLElement } | null>(null);
  const foldRef = useRef<HTMLElement>(null);
  const bringBacks = useRef(new Map<string, HTMLButtonElement>());
  // After Bring back, focus goes to the next row's Bring back, else the group's heading, else, with the group gone, the
  // task back among the live ones. It waits for the list to show the task back, so it never lands on a row on its way out.
  const [focusAfter, setFocusAfter] = useState<{ id: string; after: string[] } | null>(null);
  const contextMenu = (row: Row) =>
    laterOn && !phone && !isRepeating(row.task) && !row.checked
      ? (event: MouseEvent<HTMLElement>) => {
          event.preventDefault();
          setMenu({ row, at: { x: event.clientX, y: event.clientY }, el: event.currentTarget });
        }
      : undefined;
  const list = (group: Row[]) =>
    group.map((row) => {
      const since = laterOn ? backSince(row.task, day) : null;
      return (
        <OneOffRow
          key={row.task.id}
          row={row}
          pills={pills(row)}
          line={since && !row.checked ? <BackLine since={since} today={day} estimate={row.task.estimate_min} /> : undefined}
          under={dateFor?.row.task.id === row.task.id && <LaterDateForm title={row.task.title} onSave={(until) => toLater(dateFor, until)} onClose={() => setDateFor(null)} />}
          onToggle={(r, box) => void ticks.toggle(r, box)}
          onContextMenu={contextMenu(row)}
        />
      );
    });
  const oneTime = rows.filter((r) => !isRepeating(r.task));
  const repeating = rows.filter((r) => isRepeating(r.task));
  // Those coming back soonest first, then those with no date.
  const laterRows = laterOn ? oneTime.filter((r) => !r.checked && isLater(r.task, day)).sort(bySoonestBack) : [];
  const once = backFirst(
    oneTime.filter((r) => !laterRows.includes(r)),
    (r) => laterOn && !r.checked && !!backSince(r.task, day),
  );
  const laterMinutes = laterRows.reduce((sum, r) => sum + (r.task.estimate_min ?? 0), 0);
  const bringBack = async (row: Row) => {
    const after = laterRows.slice(laterRows.indexOf(row) + 1).map((r) => r.task.id);
    if (await later.bringBack(row.task)) setFocusAfter({ id: row.task.id, after });
  };
  const goingBack = !!focusAfter && laterRows.some((r) => r.task.id === focusAfter.id);
  useEffect(() => {
    if (!focusAfter || goingBack) return;
    setFocusAfter(null);
    const next = focusAfter.after.map((id) => bringBacks.current.get(id)).find((b) => b?.isConnected);
    const back = document.querySelector<HTMLElement>(`.oneoffs [data-task="${CSS.escape(focusAfter.id)}"] .dlname`);
    (next ?? foldRef.current?.querySelector<HTMLElement>('.laterfold') ?? back)?.focus();
  }, [focusAfter, goingBack]);
  // A row set to Later leaves the list: focus goes to the next row's name, or the Later group's heading.
  const toLater = async ({ row, el }: { row: Row; el: HTMLElement }, until: string | null) => {
    const next = el.nextElementSibling?.querySelector<HTMLElement>('.dlname');
    const saved = await later.later(row.task, until);
    if (saved) requestAnimationFrame(() => (next?.isConnected ? next : foldRef.current?.querySelector<HTMLElement>('.laterfold'))?.focus());
    return saved;
  };
  const chooseLater = (id: string) => {
    if (!menu) return;
    setMenu(null);
    if (id === UNTIL_A_DATE) return setDateFor(menu);
    const choice = choices.find((c) => c.id === id);
    if (choice) void toLater(menu, choice.until);
  };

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
        ) : once.length > 0 ? (
          <div className="card tasklist dllist">
            {list(once.filter((r) => showCompleted || !r.checked))}
            <div className="taskfoot">
              <ShowCompleted count={once.filter((r) => r.checked).length} list="One offs" />
            </div>
          </div>
        ) : (
          data && all.length === 0 && <p className={phone ? 'small' : undefined}>No one offs yet.</p>
        )}
        {repeating.length > 0 && (
          <section className="oogroup" aria-labelledby={repeatingId}>
            <h2 id={repeatingId}>Repeating</h2>
            <div className="card tasklist dllist">{list(repeating)}</div>
          </section>
        )}
        {laterRows.length > 0 && (
          <section ref={foldRef} className="oogroup" aria-label="Later">
            <LaterFold count={laterRows.length} minutes={laterMinutes} open={laterOpen} controls={laterId} onToggle={() => setLaterOpen(!laterOpen)} />
            <Fold open={laterOpen} id={laterId} className="card tasklist dllist">
                {laterRows.map((row) => (
                  <LaterRow
                    key={row.task.id}
                    kind="one_off"
                    task={row.task}
                    bringBackRef={(b) => {
                      if (b) bringBacks.current.set(row.task.id, b);
                      else bringBacks.current.delete(row.task.id);
                    }}
                    onToggle={(box) => void ticks.toggle(row, box)}
                    onBringBack={() => void bringBack(row)}
                  />
                ))}
            </Fold>
          </section>
        )}
        <div className="sr" role="status">
          {ticks.said}
        </div>
        <FinishedTasks filter={filter} colourOf={tagColour} />
      </section>
      {menu && (
        <Menu
          label={menu.row.task.title}
          entries={[{ id: 'later', label: 'Later', submenu: laterEntries(choices) }]}
          at={menu.at}
          onChoose={chooseLater}
          onClose={() => {
            menu.el.querySelector<HTMLElement>('.dlname')?.focus();
            setMenu(null);
          }}
        />
      )}
      {adding && (
        <Sheet label="Add a one off" tall onClose={() => setAdding(false)}>
          <OneOffForm onSave={save} onCancel={() => setAdding(false)} />
        </Sheet>
      )}
    </div>
  );
}

/** A list with the rows `first` picks moved up to just before its first undated row, the latest back first. */
function backFirst(rows: Row[], first: (r: Row) => boolean): Row[] {
  const moved = rows.filter(first).sort((a, b) => (b.task.later_until ?? '').localeCompare(a.task.later_until ?? ''));
  const rest = rows.filter((r) => !first(r));
  const at = rest.findIndex((r) => !r.task.next_due && !(r.task.schedule?.type === 'once' && r.task.schedule.from));
  rest.splice(at < 0 ? rest.length : at, 0, ...moved);
  return rest;
}

const bySoonestBack = (a: Row, b: Row) => (a.task.later_until ?? '9999').localeCompare(b.task.later_until ?? '9999');
