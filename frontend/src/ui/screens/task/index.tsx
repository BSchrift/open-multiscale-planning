// A task's popup: everything about one task, to read and change, opened by tapping the task wherever it shows, the same
// popup everywhere. A sheet on phone and a centred dialog on desktop. Top to bottom: its name, with Dropped and its day
// on a dropped task, what Process made of a finished Inbox item and the offer of a web address in its name or description
// as a link; then what can be done to it, which is that block's own section when a calendar opens it from a block, and
// anywhere else its Unscheduled section while it waits for a time this week, then Start now, Mark done and Schedule…;
// then When, its estimate and dates, Where, Tags, Description and Attachments, each a row that says what it holds and
// opens in place (sections.tsx); then Save, Cancel and Delete task. Where it opens from changes only which actions apply.
// Focus starts on the name, read as the heading, so the phone's keyboard stays down until a field is tapped. Save and
// Delete each offer Undo. The actions and attachments save as they go, each with its own Undo, rather than on Save. A
// goal's backlog is a place too: a task moved there loses its milestone and any date, and a repeating one off can't go.
// Its frame, PopupShell, is the one a practice's and a planning block's popups have too.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { backlogGoal, backlogTitle, fileToBacklog, isBacklog } from '../../../core/backlog';
import type { Clock } from '../../../core/clock';
import { formatDate, formatMinutes, formatWeekday, localDate } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { applyPlanChange } from '../../../core/plan';
import { tidyTitle } from '../../../core/linkOffers';
import { taskAttachments } from '../../../core/queries';
import { notesLines } from '../../../core/notes';
import { getRecord, getSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { isRepeating, onceWhen, scheduleLabel } from '../../../core/schedule';
import { colourOf, setTags, tagsOf } from '../../../core/tags';
import type { TagChange } from '../../../core/tags';
import { closeTask, taskHomes } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import { plural } from '../../../core/words';
import type { Fields, LocalDate, Settings, Task, TaskCompletion } from '../../../core/types';
import type { ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { Attachments, TaskLinkOffer } from '../../components/attachments/Attachments';
import { dayName } from '../../components/blocks/describe';
import { useLeave } from '../../components/editors/useLeave';
import { EstimateSlider } from '../../components/EstimateSlider';
import { NotesField } from '../../components/notes/NotesField';
import { draftOf, draftSchedule } from '../../components/oneoff/draft';
import type { OneOffDraft } from '../../components/oneoff/draft';
import { Pill } from '../../components/Pill';
import { Sheet } from '../../components/Sheet';
import { Became } from '../../components/task/Became';
import { useToast } from '../../components/Toast';
import { useDismiss } from '../../components/useDialogFocus';
import { useFocusLanding } from '../../components/useFocusLanding';
import { datesError, datesFields, TaskDates } from './TaskDates';
import type { DatesFor } from './TaskDates';
import { TaskActions } from './TaskActions';
import { PopupSection, useSections } from './sections';
import { unscheduledItems, UnscheduledSection } from './UnscheduledSection';
import type { LaneItem } from '../week/data';
import { PopupShell } from './PopupShell';
import './task.css';
import { Button, KindMark, PlaceList, TagField, TagPills, useTagList } from '../../components/ds';
import type { Place as PlaceRow, PlaceGroup } from '../../components/ds';

const WHEN = 'When';
const WHERE = 'Where';
const TAGS = 'Tags';
const DESCRIPTION = 'Description';
const ATTACHMENTS = 'Attachments';

const INBOX = 'inbox';
const ONE_OFFS = 'oneoffs';

/** Where a task can belong, and what moving there takes. */
interface Place {
  value: string;
  /** Its full name, as Belongs to shows it. */
  label: string;
  projectId?: string;
  milestoneId?: string;
  /** A goal's backlog, made if it's new when the task moves in. */
  goalId?: string;
  goalTitle?: string;
}

const placeOf = (task: Task) => {
  if (task.kind === 'project' && task.project_id && isBacklog({ id: task.project_id })) return `b:${backlogGoal({ id: task.project_id })}`;
  return task.kind === 'project' && task.project_id ? (task.milestone_id ? `m:${task.milestone_id}` : `p:${task.project_id}`) : task.kind === 'one_off' ? ONE_OFFS : INBOX;
};

/** The day or days a task is dated, for the note that moving it to a backlog clears them. */
function dateOf(task: Task): string {
  const s = task.schedule?.type === 'once' ? task.schedule : null;
  if (s?.from) return s.to && s.to !== s.from ? onceWhen(s) : `${formatWeekday(s.from)} ${formatDate(s.from)}`;
  return task.next_due && !isRepeating(task) ? `${formatWeekday(task.next_due)} ${formatDate(task.next_due)}` : '';
}

/**
 * The task, the places it could move to, with wherever it is now, as Belongs to lists them, its latest finish, its
 * attachments' kinds, what of it waits for a time this week, and the settings, for its tags' colours.
 */
async function loadTask(sql: Sql, id: string, clock: Clock, fromBlock: boolean) {
  const task = await getRecord(sql, 'task', id);
  if (!task) return { task, places: [], groups: [], lastDone: null, attached: [], waiting: [], settings: null };
  const here = placeOf(task);
  const { goals, projects, milestones } = await taskHomes(sql, {
    goal: here.startsWith('b:') ? here.slice(2) : undefined,
    project: task.project_id,
    milestone: task.milestone_id,
  });
  const places: Place[] = [
    { value: INBOX, label: 'Inbox' },
    { value: ONE_OFFS, label: 'One offs' },
    ...goals.map((g) => ({ value: `b:${g.id}`, label: backlogTitle(g.title), goalId: g.id, goalTitle: g.title })),
    ...projects.flatMap((p) => [
      // No milestone: it sits under the project's end.
      { value: `p:${p.id}`, label: p.title, projectId: p.id },
      ...milestones.filter((m) => m.project_id === p.id).map((m) => ({ value: `m:${m.id}`, label: `${p.title}, ${m.title}`, projectId: p.id, milestoneId: m.id })),
    ]),
  ];
  // As every place list has them: Inbox and One offs, then each goal over its projects, their milestones and its own tasks.
  const inProjects = (own: typeof projects): PlaceRow[] =>
    own.flatMap((p): PlaceRow[] => [
      { id: `p:${p.id}`, name: p.title, kind: 'project' },
      ...milestones.filter((m) => m.project_id === p.id).map((m): PlaceRow => ({ id: `m:${m.id}`, name: `${p.title}, ${m.title}`, short: m.title, depth: 1 })),
    ]);
  const loose = projects.filter((p) => !goals.some((g) => g.id === p.objective_id));
  const groups: PlaceGroup[] = [
    {
      places: [
        { id: INBOX, name: 'Inbox', kind: 'inbox' },
        { id: ONE_OFFS, name: 'One offs', kind: 'oneoff' },
      ],
    },
    ...goals.map((g) => ({
      label: g.title,
      places: [...inProjects(projects.filter((p) => p.objective_id === g.id)), { id: `b:${g.id}`, name: backlogTitle(g.title), short: 'No project' }],
    })),
    ...(loose.length ? [{ label: 'No goal', places: inProjects(loose) }] : []),
  ];
  // A new repeat counts from the latest finish, as One offs counts it.
  const finishes = await sql.all<TaskCompletion>('SELECT * FROM task_completion WHERE task_id = :task', { task: id });
  const lastDone = finishes.filter((c) => !c.deleted_at).map((c) => localDate(c.done_at, clock.zone())).sort().pop() ?? null;
  const attached = (await taskAttachments(sql, id)).map((x) => x.kind);
  // From a block, the popup has that block's section in its place.
  const waiting = fromBlock ? [] : await unscheduledItems(sql, clock, { task });
  return { task, places, groups, lastDone, attached, waiting, settings: await getSettings(sql) };
}

/**
 * The fields that move a task to a place. Fields merge one by one, so each kind clears the others'. Its dates go as
 * the popup's dates say, a day or a range to a project, but a repeat stays with One offs, and the Inbox holds none.
 */
function moveFields(place: Place): Fields<'task'> {
  if (place.value === INBOX) return { kind: 'inbox', project_id: null, milestone_id: null, schedule: null, next_due: null };
  if (place.value === ONE_OFFS) return { kind: 'one_off', project_id: null, milestone_id: null };
  return { kind: 'project', project_id: place.projectId!, milestone_id: place.milestoneId ?? null, moved_from: null };
}

/** What a task's dates can be in a place. */
const datesFor = (place: string): DatesFor => (place === INBOX ? 'inbox' : place === ONE_OFFS ? 'one_off' : place.startsWith('b:') ? 'backlog' : 'project');

export default function Screen(props: ScreenProps) {
  return <TaskPopupFor id={props.params.task ?? ''} note={props.params.note} here={props.params.here} close={props.close} />;
}

/**
 * The popup, for a calendar that draws it itself, opened from one of its blocks: block is that block's section, whose
 * actions can reach back into the calendar, such as Move.
 */
export function TaskPopupFor(props: { id: string; note?: string | undefined; here?: string | undefined; close(): void; block?: ReactNode }) {
  const { id, close } = props;
  const fromBlock = !!props.block;
  const data = useQuery((sql, clock) => loadTask(sql, id, clock, fromBlock), [id, fromBlock]).data;
  // Deleted, here or on another device, it has nothing left to show.
  const gone = !!data && (!data.task || !!data.task.deleted_at);
  useEffect(() => {
    if (gone) close();
  }, [gone, close]);
  if (!data?.task || gone) return null;
  return (
    <TaskPopup
      key={id}
      task={data.task}
      places={data.places}
      groups={data.groups}
      waiting={data.waiting}
      lastDone={data.lastDone}
      attached={data.attached}
      settings={data.settings}
      note={props.note}
      here={props.here}
      close={close}
      block={props.block}
    />
  );
}

/**
 * Delete task: it goes, and its blocks still to come come off the calendar, with Undo. `then` runs before the toast,
 * such as closing what it was pressed in, whose focus would otherwise return over Undo's. Resolves to whether it did.
 */
export function useDeleteTask() {
  const { clock } = useApp();
  const toast = useToast();
  const remove = useMutation(async (w, id: string) => recorded(w.sql, await closeTask(w, id, 'deleted', clock)));
  return {
    pending: remove.pending,
    run: async (task: Pick<Task, 'id' | 'title'>, then?: () => void) => {
      const done = await remove.run(task.id);
      if (!done) return false;
      then?.();
      // The rows it was in lose it, so focus moves to Undo rather than the page.
      toast.show(`Deleted ${task.title}.`, { step: { name: 'Delete task', subject: { type: 'task', id: task.id }, ...done }, focusUndo: true });
      return true;
    },
  };
}

/** Delete task, asked first where the popup's Save and Cancel aren't there to show what goes, as from a block's menu. */
export function DeleteTask(props: { task: Pick<Task, 'id' | 'title'>; onClose(): void }) {
  const { task, onClose } = props;
  const { layout } = useApp();
  const remove = useDeleteTask();
  const id = useId();
  const btn = { className: layout === 'phone' ? 'grow' : undefined };
  return (
    <Sheet label={`Delete ${task.title}?`} describedBy={id} onClose={onClose}>
      <h2>Delete {task.title}?</h2>
      <p id={id}>Its blocks come off the calendar.</p>
      <div className="row">
        <Button {...btn} variant="destructive" filled icon="bin" type="button" disabled={remove.pending} onClick={() => void remove.run(task, onClose)}>
          Delete task
        </Button>
        <Button {...btn} type="button" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Sheet>
  );
}

function TaskPopup(props: {
  task: Task;
  places: readonly Place[];
  /** The same places, as Where lists them. */
  groups: readonly PlaceGroup[];
  /** What of it waits for a time this week. */
  waiting: readonly LaneItem[];
  lastDone: LocalDate | null;
  /** What each of its attachments is. */
  attached: readonly string[];
  settings: Settings | null;
  note?: string | undefined;
  /** The place of the add form it was opened from, which Belongs to lists first. */
  here?: string | undefined;
  close(): void;
  block?: ReactNode;
}) {
  const { task, places, close } = props;
  const { layout, clock } = useApp();
  const today = useToday();
  const toast = useToast();
  const remove = useDeleteTask();
  // Tags go on and off by name, so a tag changed on another device while the popup was open stays as that left it.
  const retag = async (w: Writer, change: TagChange | null) => (change ? (await setTags(w, 'task', task.id, change)).writes : []);
  // A one off at a time of day takes its block along with a new date, time or estimate, in the same Undo.
  const write = useMutation(async (w, fields: Fields<'task'>, change: TagChange | null) => {
    const tagged = await retag(w, change);
    if (!Object.keys(fields).length) return { said: '', ...(await recorded(w.sql, { writes: tagged })) };
    const back = await applyPlanChange(w, { writes: [{ type: 'task', id: task.id, fields }] });
    // Loaded as it saves, since the popup is part of the first load and this isn't.
    const { followOneOff } = await import('../../../core/setTimes');
    const follow = await followOneOff(w, task, { ...task, ...fields } as Task, clock);
    return { said: follow.said, ...(await recorded(w.sql, { writes: [...follow.writes, ...back.writes, ...tagged] })) };
  });
  // Into a backlog, made if it's new, with any other edits in the same change.
  const file = useMutation(async (w, goalId: string, edits: Fields<'task'>, change: TagChange | null) => {
    const tagged = await retag(w, change);
    const edited = Object.keys(edits).length ? await applyPlanChange(w, { writes: [{ type: 'task', id: task.id, fields: edits }] }) : { writes: [] };
    const moved = await fileToBacklog(w, goalId, [task.id], clock);
    return recorded(w.sql, { writes: [...moved.writes, ...edited.writes, ...tagged] });
  });
  const [title, setTitle] = useState(task.title);
  const [estimate, setEstimate] = useState(task.estimate_min ?? 0);
  const [place, setPlace] = useState(placeOf(task));
  const [notes, setNotes] = useState(task.notes ?? '');
  // Its dates and repeat, as the one off form holds them; only those fields of the draft are used.
  const [opened, setOpened] = useState<OneOffDraft>(() => draftOf(task, today));
  const [draft, setDraft] = useState(opened);
  // Later, in the actions above, takes its date off at once, so the dates start again from the task as it is.
  const [laterOn, setLaterOn] = useState(task.later_on);
  if ((task.later_on ?? null) !== (laterOn ?? null)) {
    setLaterOn(task.later_on);
    setOpened(draftOf(task, today));
    setDraft(draftOf(task, today));
  }
  // Its tags as it opened and as they are here. Tags this app can't read, such as an encrypted space's, get no field.
  const [openedTags] = useState(() => tagsOf(task.tags));
  const [tags, setTagsHere] = useState(openedTags);
  const tagsReadable = task.tags == null || Array.isArray(task.tags);
  const known = useTagList();
  const [error, setError] = useState('');
  // The link just taken from the offer under the name, whose row takes focus.
  const [taken, setTaken] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const sections = useSections([...(notes ? [DESCRIPTION] : []), ...(props.attached.length ? [ATTACHMENTS] : [])]);
  const phone = layout === 'phone';

  const name = title.trim();
  const notesValue = notes.trim() ? notes : null;
  const moved = place !== placeOf(task) ? places.find((p) => p.value === place) : undefined;
  const edits: Fields<'task'> = {
    ...(name !== task.title ? { title: name } : {}),
    ...((estimate || null) !== (task.estimate_min ?? null) ? { estimate_min: estimate || null } : {}),
    ...(notesValue !== (task.notes || null) ? { notes: notesValue } : {}),
  };
  const dates = datesFor(place);
  const fields: Fields<'task'> = {
    ...edits,
    ...(moved && !moved.goalId ? moveFields(moved) : {}),
    // Later is for One offs and a goal's backlog, so going anywhere else clears it, and coming back doesn't bring it back.
    ...(moved && !moved.goalId && moved.value !== ONE_OFFS && task.later_on ? { later_on: null, later_until: null } : {}),
    ...datesFields(dates, draft, opened, task, props.lastDone, today, !!moved),
    ...(moved?.goalId ? { project_id: moved.value } : {}),
  };
  // As the dates have it, so a repeat chosen here can't go to a backlog either.
  const repeats = draft.type !== 'once';
  const dated = moved?.goalId ? dateOf(task) : '';
  const added = tags.filter((tag) => !openedTags.includes(tag));
  const removed = openedTags.filter((tag) => !tags.includes(tag));
  const tagChange: TagChange | null = added.length || removed.length ? { add: added, remove: removed } : null;
  const note = dated ? `Tasks with no project have no date, so ${dated} will be cleared.` : '';
  const { saveRef, leave } = useLeave(Object.keys(fields).length > 0 || !!tagChange, close, setError);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name) return setError('Give it a title.');
    const wrong = datesError(dates, draft);
    if (wrong) {
      sections.set(WHEN, true);
      return setError(wrong);
    }
    if (Object.keys(fields).length === 0 && !tagChange) return close();
    if (moved?.goalId) {
      const done = await file.run(moved.goalId, edits, tagChange);
      if (!done) return;
      close();
      toast.show(`Moved ${name} to ${backlogTitle(moved.goalTitle!)}.`, { step: { name: 'Move', subject: { type: 'task', id: task.id }, ...done } });
      return;
    }
    // A failed save keeps the popup open as it was, and has said so.
    const saved = await write.run(fields, tagChange);
    if (!saved) return;
    const first = moved ? `Moved ${name} to ${moved.label}.` : `Saved ${name}.`;
    const message = `${first}${moved?.projectId && repeats ? " Repeats stay with One offs, so it won't repeat." : ''}`;
    const { said, ...done } = saved;
    toast.show([message, said].filter(Boolean).join(' '), { step: { name: moved ? 'Move' : 'Save', words: first, subject: { type: 'task', id: task.id }, ...done } });
    close();
  };

  const deleteTask = () => void remove.run(task, close);

  // Found from a form that adds to one place, it may well belong there, so that place comes first, set apart; and one it
  // can't go to while it repeats says so.
  const all = props.groups.flatMap((g) => g.places);
  const first = all.find((p) => p.id === props.here);
  const groups: PlaceGroup[] = [
    ...(all.some((p) => p.id === place) ? [] : [{ places: [{ id: place, name: 'Where it is now' }] }]),
    ...(first ? [{ places: [{ ...first, short: first.name, depth: 0 as const, split: true }] }] : []),
    ...props.groups.map((g) => ({
      ...g,
      places: g.places.filter((p) => p !== first).map((p) => (repeats && p.id.startsWith('b:') ? { ...p, off: 'Not for a repeating task' } : p)),
    })),
  ];
  const where = groups.flatMap((g) => g.places).find((p) => p.id === place)!;
  const whereKind = where.kind ?? (place.startsWith('m:') ? 'project' : undefined);
  const day = dates === 'backlog' ? '' : dates !== 'one_off' || draft.type === 'once' ? (draft.from ? dayName(draft.from) + (draft.ranged && draft.to && draft.to !== draft.from ? ` to ${dayName(draft.to)}` : '') : '') : scheduleLabel(draftSchedule(draft));
  // Opened from its block, whose time is over it, a task with no day of its own says only its estimate.
  const when = props.block && !day ? (estimate ? formatMinutes(estimate) : 'No estimate') : `${day || 'No day'}, ${estimate ? formatMinutes(estimate) : 'no estimate'}`;
  // The list closes on a choice, and by what would close the popup, and focus goes back to its row.
  const land = useFocusLanding();
  const list = useRef<HTMLDivElement>(null);
  const closeWhere = () => {
    const row = list.current?.closest('.popsec')?.querySelector<HTMLElement>('.popsecrow') ?? null;
    sections.set(WHERE, false);
    land(() => row);
  };
  useDismiss(list, sections.of(WHERE).open ? closeWhere : null);
  const links = props.attached.filter((kind) => kind === 'link').length;
  const others = props.attached.length - links;
  const attached = [links && plural(links, 'link'), others && plural(others, 'photo')].filter(Boolean).join(', ');
  return (
    <PopupShell
      label={task.title}
      name={title}
      rename={(name) => {
        setTitle(name);
        setError('');
      }}
      leave={leave}
      close={close}
      top={
        <>
          {props.note && <p className="small quiet">{props.note}</p>}
          {task.cancelled_at && !task.done_at && (
            <div className="row small popstate">
              <Pill>Dropped</Pill>
              {dayName(localDate(task.cancelled_at, clock.zone()))}
            </div>
          )}
          {task.done_at && task.became && <Became became={task.became} onGo={close} />}
          <div ref={top}>
            <TaskLinkOffer
              task={task}
              // The link saves at once; the site's name in place of the address waits for Save, like any change to the name.
              onTaken={(found, id) => {
                setTaken(id);
                sections.set(ATTACHMENTS, true);
                setTitle((was) => tidyTitle(was, found));
              }}
              onDismissed={() => top.current?.closest('.taskpop')?.querySelector<HTMLElement>('h2, .taskpopnamefield')?.focus()}
            />
          </div>
        </>
      }
      error={error}
      remove={{ label: 'Delete task', run: deleteTask }}
      save={{ ref: saveRef, submit: save }}
    >
      {props.block || (
        <>
          <UnscheduledSection items={props.waiting} />
          <TaskActions task={task} offered={props.waiting.length > 0} />
        </>
      )}
      <div className="popsecs">
        <PopupSection {...sections.of(WHEN)} value={when}>
          <EstimateSlider label="Time estimate" value={estimate} onChange={setEstimate} />
          <TaskDates
            kind={dates}
            draft={draft}
            said={!!note}
            put={(patch) => {
              setDraft((d) => ({ ...d, ...patch }));
              setError('');
            }}
          />
        </PopupSection>
        <PopupSection
          {...sections.of(WHERE)}
          said={where.name}
          value={
            <>
              {whereKind && <KindMark kind={whereKind} />}
              {where.name}
            </>
          }
        >
          <div ref={list}>
            <PlaceList
              label="Places"
              groups={groups}
              chosen={place}
              onPick={(id) => {
                setPlace(id);
                closeWhere();
              }}
            />
          </div>
        </PopupSection>
        {/* Said as the place changes. */}
        <p className="small quiet popsecnote" role="status">
          {note}
        </p>
        {tagsReadable && (
          <PopupSection
            {...sections.of(TAGS)}
            empty={!tags.length}
            said={tags.length ? tags.join(', ') : 'None'}
            value={tags.length ? <TagPills tags={tags} colourOf={(tag) => colourOf(tag, props.settings ?? {})} size="meta" /> : 'None'}
          >
            {/* The tag list is read on first reaching the field, by pointer or by Tab. */}
            <div onFocus={known.load} onPointerDown={known.load}>
              <TagField tags={tags} onChange={setTagsHere} known={known.known} colourOf={(tag) => colourOf(tag, props.settings ?? {})} phone={phone} open={!phone} />
            </div>
          </PopupSection>
        )}
        <PopupSection {...sections.of(DESCRIPTION)} empty={!notes.trim()} value={notesLines(notes, 1)[0] || 'None'}>
          <NotesField value={notes} onChange={setNotes} />
        </PopupSection>
        <PopupSection {...sections.of(ATTACHMENTS)} empty={!attached} value={attached || 'None'}>
          <Attachments taskId={task.id} taken={taken} />
        </PopupSection>
      </div>
    </PopupShell>
  );
}
