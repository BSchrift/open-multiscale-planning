// A task's popup: everything about one task, to read and change, opened by tapping the task wherever it shows, the same
// popup everywhere. A sheet on phone and a centred dialog on desktop. Top to bottom: its name, with what Process made of
// a finished Inbox item; then what can be done to it, which is that block's own section when a calendar opens it from a
// block, and Start now, Mark done and Schedule… anywhere else; then Time estimate, where to start
// next time, where it belongs, its week, its dates,
// Tags, Description, Attachments, then Save, Cancel and Delete task…. A task that opens with any has its
// Attachments under the actions instead, in view as it opens, and they stay there while it's open. A web address in its
// name or description is offered first in Attachments, to add as a link. Where it opens from changes only which actions
// apply.
// Focus starts on the name, read as the heading, so the phone's keyboard stays down until a field is tapped. Save and
// Delete each offer Undo. The actions and attachments save as they go, each with its own Undo, rather than on Save. A
// goal's backlog is a place too: a task moved there loses its milestone and any date, and a repeating one off can't go.
// Tags typed in the name join its own on Save, as Capture takes them.
// Its week, This week or Next week, is for a task with a home and no day, as Unscheduled lists them: a day says its week
// itself. It saves with the rest; one that leaves a week with blocks still to come there asks about those first, as Pick
// tasks does.
// Its frame, PopupShell, is the one a practice's and a planning block's popups have too.

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { backlogGoal, backlogTitle, fileToBacklog, isBacklog } from '../../../core/backlog';
import { formatDate, formatWeekday, localDate } from '../../../core/dates';
import { onDayList } from '../../../core/dayList';
import type { Clock } from '../../../core/clock';
import type { Sql } from '../../../core/db';
import { applyPlanChange } from '../../../core/plan';
import { tidyTitle } from '../../../core/linkOffers';
import { inputTime, perf } from '../../../core/perf';
import { taskAttachments } from '../../../core/queries';
import { getRecord, getSettings } from '../../../core/records';
import { startWithOf } from '../../../core/startWith';
import type { Writer } from '../../../core/records';
import { dayWhen, deadlineOf, isRepeating, planOf } from '../../../core/schedule';
import { colourOf, setTags, tagsOf } from '../../../core/tags';
import type { TagChange } from '../../../core/tags';
import { closeTask, isOpenTask, saveTask, taskHomes } from '../../../core/tasks';
import { recorded } from '../../../core/undo';
import { setTaskWeek, taskWeeks, weekIn } from '../../../core/weekPick';
import type { Fields, LocalDate, Settings, Task, TaskCompletion } from '../../../core/types';
import type { ScreenProps } from '../../app/registry';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import { Attachments } from '../../components/attachments/Attachments';
import { StartWithField } from '../../components/blocks/StartWith';
import { useLeave } from '../../components/editors/useLeave';
import { EstimateSlider } from '../../components/EstimateSlider';
import { NotesField } from '../../components/notes/NotesField';
import { draftOf } from '../../components/oneoff/draft';
import type { OneOffDraft } from '../../components/oneoff/draft';
import { SearchSelect } from '../../components/SearchSelect';
import { Became } from '../../components/task/Became';
import { useProjectWhens } from '../../components/useProjectWhens';
import { useToast } from '../../components/Toast';
import { datesError, datesFields, TaskDates } from './TaskDates';
import type { DatesFor } from './TaskDates';
import { TaskActions } from './TaskActions';
import { PopupShell } from './PopupShell';
import { useTitleEdit } from '../capture/tags';
import './task.css';
import { DeleteQuestion, TagField, WeekPills } from '../../components/ds';
import { addedToWeek } from '../../components/week/ownAdd';
import type { WeekChoice } from '../../components/ds/WeekPills';
import { useUnpickAsk } from '../planning/pick/UnpickAsk';

const INBOX = 'inbox';
const ONE_OFFS = 'oneoffs';

/** Where a task can belong, as the Belongs to choice shows it. */
interface Place {
  value: string;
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

/** A change of its week that Save makes: from the one it's in, to another or none; `off` takes its blocks there off too. */
interface WeekMove {
  from: WeekChoice;
  to: WeekChoice;
  off: boolean;
}

/** The day or days a task is dated, for the note that moving it to a backlog clears them. */
function dateOf(task: Task): string {
  const [plan, due] = [planOf(task), deadlineOf(task)];
  if (plan?.to || (plan && due)) return dayWhen(task);
  const day = plan?.from ?? due;
  if (day) return `${formatWeekday(day)} ${formatDate(day)}`;
  return task.next_due && !isRepeating(task) ? `${formatWeekday(task.next_due)} ${formatDate(task.next_due)}` : '';
}

/**
 * The task, the projects and open milestones it could move to, with wherever it is now, its latest finish, whether it
 * has attachments, what it has in this week and the next, and the settings, for its tags' colours.
 */
async function loadTask(sql: Sql, id: string, clock: Clock) {
  const task = await getRecord(sql, 'task', id);
  const weeks = await taskWeeks(sql, id, clock);
  if (!task) return { task, places: [], lastDone: null, attached: false, weeks, settings: null };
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
      ...milestones.filter((m) => m.project_id === p.id).map((m) => ({ value: `m:${m.id}`, label: `${p.title}, ${m.title}`, projectId: p.id, milestoneId: m.id })),
      // No milestone: it sits under Project end, or in a project with no milestones, just in the project.
      { value: `p:${p.id}`, label: milestones.some((m) => m.project_id === p.id) ? `${p.title}, Project end` : p.title, projectId: p.id },
    ]),
  ];
  // A new repeat counts from the latest finish, as One offs counts it.
  const finishes = await sql.all<TaskCompletion>('SELECT * FROM task_completion WHERE task_id = :task', { task: id });
  const lastDone = finishes.filter((c) => !c.deleted_at).map((c) => localDate(c.done_at, clock.zone())).sort().pop() ?? null;
  const attached = (await taskAttachments(sql, id)).length > 0;
  return { task, places, lastDone, attached, weeks, settings: await getSettings(sql) };
}

/**
 * The fields that move a task to a place. Fields merge one by one, so each kind clears the others'. Its dates go as
 * the popup's dates say, but a repeat stays with One offs.
 */
function moveFields(place: Place): Fields<'task'> {
  if (place.value === INBOX) return { kind: 'inbox', project_id: null, milestone_id: null };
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
  // Its week is this one or the next as of today.
  const today = useToday();
  const data = useQuery((sql, clock) => loadTask(sql, id, clock), [id, today]).data;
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
      lastDone={data.lastDone}
      attached={data.attached}
      weeks={data.weeks}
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

/** Delete task… from a block's menu. */
export function DeleteTask(props: { task: Pick<Task, 'id' | 'title'>; onClose(): void }) {
  const { task, onClose } = props;
  const remove = useDeleteTask();
  return (
    <DeleteQuestion sheet what={task.title} busy={remove.pending} onYes={() => void remove.run(task, onClose)} onCancel={onClose}>
      <p>Its blocks come off the calendar.</p>
    </DeleteQuestion>
  );
}

function TaskPopup(props: {
  task: Task;
  places: readonly Place[];
  lastDone: LocalDate | null;
  /** Whether it has attachments as it opens. */
  attached: boolean;
  /** What it has in this week and the next. */
  weeks: Awaited<ReturnType<typeof taskWeeks>>;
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
  const reweek = async (w: Writer, move: WeekMove | null, fields: Fields<'task'>) => (move ? (await setTaskWeek(w, { ...task, ...fields } as Task, move.from, move.to, move.off, clock)).writes : []);
  // A one off at a time of day takes its block along with a new date, time or estimate, in the same Undo.
  const write = useMutation(async (w, fields: Fields<'task'>, change: TagChange | null, move: WeekMove | null) => {
    const tagged = await retag(w, change);
    if (!Object.keys(fields).length) return { said: '', ...(await recorded(w.sql, { writes: [...(await reweek(w, move, fields)), ...tagged] })) };
    const back = await saveTask(w, task.id, fields, clock);
    // Loaded as it saves, since the popup is part of the first load and this isn't.
    const { followOneOff } = await import('../../../core/setTimes');
    const follow = await followOneOff(w, task, { ...task, ...fields } as Task, clock);
    return { said: follow.said, ...(await recorded(w.sql, { writes: [...(await reweek(w, move, fields)), ...follow.writes, ...back.writes, ...tagged] })) };
  });
  // Into a backlog, made if it's new, with any other edits in the same change.
  const file = useMutation(async (w, goalId: string, edits: Fields<'task'>, change: TagChange | null, move: WeekMove | null) => {
    const tagged = await retag(w, change);
    const edited = Object.keys(edits).length ? await applyPlanChange(w, { writes: [{ type: 'task', id: task.id, fields: edits }] }) : { writes: [] };
    const moved = await fileToBacklog(w, goalId, [task.id], clock);
    return recorded(w.sql, { writes: [...(await reweek(w, move, { ...edits, kind: 'project' })), ...moved.writes, ...edited.writes, ...tagged] });
  });
  const noteId = useId();
  const [estimate, setEstimate] = useState(task.estimate_min ?? 0);
  const [place, setPlace] = useState(placeOf(task));
  const [notes, setNotes] = useState(task.notes ?? '');
  // Changed under the popup, as Mark done above clears a repeating task's, one not changed here follows it.
  const [openedLine, setOpenedLine] = useState(task.start_with ?? null);
  const [startWith, setStartWith] = useState(openedLine ?? '');
  if ((task.start_with ?? null) !== openedLine) {
    setOpenedLine(task.start_with ?? null);
    if (startWithOf(startWith) === openedLine) setStartWith(task.start_with ?? '');
  }
  // Its dates and repeat, as the one off form holds them; only those fields of the draft are used.
  const [opened, setOpened] = useState<OneOffDraft>(() => draftOf(task, today));
  const [draft, setDraft] = useState(opened);
  // The week it's in. Changed under the popup, as when Schedule… above places it, one not changed here follows it.
  const inWeek = weekIn(props.weeks);
  const [openedWeek, setOpenedWeek] = useState(inWeek);
  const [week, setWeek] = useState(inWeek);
  if (inWeek !== openedWeek) {
    setOpenedWeek(inWeek);
    if (week === openedWeek) setWeek(inWeek);
  }
  // Later, in the actions above, takes its date and week off at once, so both start again from the task as it is.
  const [laterOn, setLaterOn] = useState(task.later_on);
  if ((task.later_on ?? null) !== (laterOn ?? null)) {
    setLaterOn(task.later_on);
    setWeek(inWeek);
    setOpened(draftOf(task, today));
    setDraft(draftOf(task, today));
  }
  // Its tags as it opened and as they are here. Tags this app can't read, such as an encrypted space's, get no field.
  const [openedTags] = useState(() => tagsOf(task.tags));
  const [tags, setTagsHere] = useState(openedTags);
  const tagsReadable = task.tags == null || Array.isArray(task.tags);
  const { title, setTitle, type, tags: typed, name } = useTitleEdit(task.title, tagsReadable ? tags : null);
  const unpick = useUnpickAsk();
  const [error, setError] = useState('');
  // Where the attachments go is settled as it opens, so adding the first or removing the last never moves them.
  const [attachedFirst] = useState(props.attached);
  const phone = layout === 'phone';

  const notesValue = notes.trim() ? notes : null;
  const moved = place !== placeOf(task) ? places.find((p) => p.value === place) : undefined;
  const edits: Fields<'task'> = {
    ...(name !== task.title ? { title: name } : {}),
    ...((estimate || null) !== (task.estimate_min ?? null) ? { estimate_min: estimate || null } : {}),
    ...(notesValue !== (task.notes || null) ? { notes: notesValue } : {}),
    ...(isOpenTask(task) && startWithOf(startWith) !== (task.start_with ?? null) ? { start_with: startWithOf(startWith) } : {}),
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
  const added = typed.tags.filter((tag) => !openedTags.includes(tag));
  const removed = openedTags.filter((tag) => !typed.tags.includes(tag));
  const tagChange: TagChange | null = added.length || removed.length ? { add: added, remove: removed } : null;
  const note = repeats ? 'A repeating task stays in One offs. For regular time toward a goal, add a practice.' : dated ? `Tasks with no project have no date, so ${dated} will be cleared.` : '';
  // With a home and no day on a day's list, as Unscheduled takes it. A goal's backlog has no days. Nor while a day is
  // typed, which reads as one long gone until its year is whole.
  const dayTyped = !repeats && !!draft.from && draft.from !== opened.from;
  const weekable = isOpenTask(task) && dates !== 'inbox' && (dates === 'backlog' || (!dayTyped && !onDayList({ ...task, ...fields } as Task, clock)));
  // The week Save leaves it in: given a day here instead, it still comes out of one it was taken out of.
  const toWeek = weekable || week === inWeek ? week : null;
  const reweeked = toWeek !== inWeek;
  const { saveRef, leave } = useLeave(Object.keys(fields).length > 0 || !!tagChange || reweeked, close, setError);

  /** Resolves to true once it has saved, closed and said so. */
  const saveEdits = async () => {
    if (!name) return setError('Give it a title.');
    const wrong = datesError(dates, draft);
    if (wrong) return setError(wrong);
    if (Object.keys(fields).length === 0 && !tagChange && !reweeked) return close();
    let move: WeekMove | null = null;
    if (reweeked) {
      const ahead = inWeek ? props.weeks[inWeek].blocks.length : 0;
      const label = toWeek ? `Move ${task.title} to ${toWeek} week` : `Remove ${task.title} from ${inWeek} week`;
      // The answer is a person's time, so a Save that asks isn't timed.
      if (ahead) perf.cancel('popup.save');
      const answer = ahead ? await unpick.ask(task.title, ahead, false, { label, keep: ahead === 1 ? 'Keep its block' : `Keep its ${ahead} blocks` }) : 'keep';
      if (answer === 'cancel') return;
      // Only its blocks have it in the week it's taken out of, and they stay.
      const stays = !toWeek && answer === 'keep' && props.weeks[inWeek!].minutes === null;
      if (!stays) move = { from: inWeek, to: toWeek, off: answer === 'take' };
      else if (Object.keys(fields).length === 0 && !tagChange) return close();
    }
    const intoWeek = () => move?.to && addedToWeek(props.weeks[move.to].week);
    const weekSaid = !move ? '' : !move.to ? `Removed from ${move.from} week.` : `${move.from ? 'Moved' : 'Added'} to ${move.to} week.`;
    if (moved?.goalId) {
      const done = await file.run(moved.goalId, edits, tagChange, move);
      if (!done) return;
      intoWeek();
      close();
      const words = `Moved ${name} to ${backlogTitle(moved.goalTitle!)}.`;
      toast.show([words, weekSaid].filter(Boolean).join(' '), { step: { name: 'Move', words, subject: { type: 'task', id: task.id }, ...done } });
      return true;
    }
    // A failed save keeps the popup open as it was, and has said so.
    const saved = await write.run(fields, tagChange, move);
    if (!saved) return;
    intoWeek();
    const first = moved ? `Moved ${name} to ${moved.label}.` : `Saved ${name}.`;
    const message = `${first}${moved && moved.value !== ONE_OFFS && repeats ? " Repeats stay with One offs, so it won't repeat." : ''}`;
    const { said, ...done } = saved;
    toast.show([message, said, weekSaid].filter(Boolean).join(' '), { step: { name: moved ? 'Move' : 'Save', words: first, subject: { type: 'task', id: task.id }, ...done } });
    close();
    return true;
  };
  // Pressed again while it saves, or while it asks, it's the one Save.
  const saving = useRef(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    const saved = await saveEdits().finally(() => (saving.current = false));
    if (saved) perf.stopAfterPaint('popup.save');
    else perf.cancel('popup.save');
  };

  const deleteTask = () => void remove.run(task, close);

  const whens = useProjectWhens();
  const listed = places.some((p) => p.value === place) ? places : [{ value: place, label: 'Where it is now' }, ...places];
  // Found from a form that adds to one place, it may well belong there, so that place comes first, set apart.
  const here = listed.find((p) => p.value === props.here);
  const choices = here ? [here, ...listed.filter((p) => p !== here)] : listed;
  const attachments = (
    <Attachments
      taskId={task.id}
      // The link saves at once; the site's name in place of the address waits for Save, like any change to the name.
      offer={{ title: task.title, notes: task.notes, answered: task.link_offers_answered, onTaken: (found) => setTitle((was) => tidyTitle(was, found)) }}
    />
  );
  return (
    <PopupShell
      label={task.title}
      name={title}
      rename={(name) => {
        type(name);
        setError('');
      }}
      tags={typed}
      leave={leave}
      close={close}
      top={
        <>
          {props.note && <p className="small quiet">{props.note}</p>}
          {task.done_at && task.became && <Became became={task.became} onGo={close} />}
        </>
      }
      error={error}
      remove={{ label: 'Delete task…', what: task.title, busy: remove.pending, run: deleteTask }}
      save={{ ref: saveRef, submit: save, pressed: (event) => perf.start('popup.save', inputTime(event)) }}
    >
      {props.block || <TaskActions task={task} />}
      {attachedFirst && attachments}
      <EstimateSlider label="Time estimate" value={estimate} onChange={setEstimate} />
      {isOpenTask(task) && <StartWithField value={startWith} onChange={setStartWith} />}
      <SearchSelect
        className="popfield"
        label="Belongs to"
        phone={phone}
        value={place}
        options={choices.map((p) => ({ value: p.value, label: p.label, end: p.projectId && whens.get(p.projectId), off: repeats && p.goalId ? 'Not for a repeating task' : undefined, split: p === here }))}
        placeholder="Search places"
        describedBy={note ? noteId : undefined}
        onChange={setPlace}
      />
      {/* In the field's description, so it's heard as it appears and on returning to the field. */}
      <div id={noteId} className="small quiet" role="status">
        {note}
      </div>
      <TaskDates
        kind={dates}
        draft={draft}
        said={!!note}
        week={weekable && <WeekPills className="stacked" value={week} onChange={setWeek} />}
        estimate={estimate}
        onEstimate={setEstimate}
        put={(patch) => {
          setDraft((d) => ({ ...d, ...patch }));
          setError('');
        }}
      />
      {tagsReadable && (
        // The tag list is read on first reaching the field, by pointer or by Tab.
        <div onFocus={typed.load} onPointerDown={typed.load}>
          <TagField tags={tags} onChange={setTagsHere} known={typed.known} colourOf={(tag) => colourOf(tag, props.settings ?? {})} phone={phone} />
        </div>
      )}
      <NotesField value={notes} onChange={setNotes} />
      {!attachedFirst && attachments}
      {unpick.asking}
    </PopupShell>
  );
}
