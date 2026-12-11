// Capture: one field, with Time, the estimate, right under it. Enter saves to the Inbox and Esc cancels. Add details is
// optional and folded away: Send to, where choosing a project, and then one of its milestones, or One offs skips the
// Inbox, then a description, in which Enter makes a new line and ⌘Enter saves, then attachments, which upload once the
// task is saved. A goal's backlog can take it straight away too, with no milestone.
// Opened from a hold on a calendar, it's given that time: it says the day and time, the task is saved with a block
// there, Time is the block's length, and Save's toast has Undo. On desktop it opens beside the draft, with no scrim, and
// a press on the draft goes back to the calendar, which moves it or changes its length.
// There the field is also a search of the tasks you have: its list starts on the new task, which Enter saves as ever,
// then lists the tasks the calendar's finder offers, and picking one has the finder put that task in the time instead.
// Time waits there in Add details, first: the drafted time already gives the length, and the list is under the name.
// On its own, Capture searches the tasks you have too, but lists them only once what's typed matches one, so a new
// thought meets no list until then; once open, the list stays, down to the new task alone, until the field is cleared,
// so the sheet changes size once rather than on each key. On phone Time then waits in Add details, as on a draft, so
// the sheet fits above the keyboard. Picking one opens it in its popup, in Capture's place, rather than making a
// duplicate.
// On its own, Add a day and time opens Day and Time under Estimate, Time set to Starts at the next free time, with a line
// saying when the block will be and what it overlaps, and Save places it as a hold's does, with Undo. Time can instead be
// No set time, or Between two times, which save the task with that day, or a time range on it, and no block; an emptied
// Starts at is No set time, whose Deadline switch makes the day a deadline. It's closed each time Capture opens, so a
// quick capture never places a block, and a day and time, a deadline (by Friday) or a time range (between 3 and 5, after
// 2pm) found in the name is only ever offered. While it's open the list of tasks you have is closed: the row is for the
// new task, and picking another would drop its time.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { addToBacklog, backlogTitle, isBacklog } from '../../../core/backlog';
import { placeBlock } from '../../../core/blocks';
import { captureWhen, fieldTime, findWhen, firstOverlap, nextFreeStart, openingDay, openingStart, timeField } from '../../../core/captureSlot';
import type { FoundWhen, WhenFields } from '../../../core/captureSlot';
import { captureTitle, MAX_TITLE } from '../../../core/captureTitle';
import { formatTimeOfDay, isDay, localMinutes, nowInstant, weekStart } from '../../../core/dates';
import { dayFields, validateBetween } from '../../../core/dayList';
import type { Between } from '../../../core/dayList';
import { perf } from '../../../core/perf';
import { applyPlanChange, NO_ESTIMATE_MIN } from '../../../core/plan';
import type { PlanChange, RecordWrite } from '../../../core/plan';
import { inboxCount, openTasks } from '../../../core/queries';
import { dueBlockId, listRecords } from '../../../core/records';
import { DRAWN_DAY, GRID, slotInstants, weekContext } from '../../../core/slots';
import type { Slot, SlotContext, WorkKind } from '../../../core/slots';
import type { Fields, LocalDate, Minutes } from '../../../core/types';
import type { Layout, ScreenProps } from '../../app/registry';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import type { BlockKind } from '../../components/blocks/describe';
import { DraftAttachments, recordOf } from '../../components/attachments/Attachments';
import { dayWord } from '../../components/blocks/describe';
import type { NewAttachment } from '../../components/attachments/Attachments';
import { EstimateSlider } from '../../components/EstimateSlider';
import { NotesField } from '../../components/notes/NotesField';
import { count, mark, optionId, SearchList, step } from '../../components/SearchList';
import type { Choice, ChoiceGroup } from '../../components/SearchList';
import { LOOK } from '../../components/ds/Block';
// From draft rather than the folder's index, so the app's first chunk doesn't carry the one off form and row.
import { emptyDraft, oneOffFields } from '../../components/oneoff/draft';
import { Sheet } from '../../components/Sheet';
import { useToast } from '../../components/Toast';
import { useDialogFocus } from '../../components/useDialogFocus';
import './capture.css';
import { Button } from '../../components/ds/Button';
import { Switch } from '../../components/ds/Controls';
import { Icon } from '../../components/ds/Icon';
import { openFindable, search } from './existing';

const ONE_OFFS = 'oneoffs';
/** A goal's backlog in the Send to choice: `b:<goal id>`. */
const BACKLOG = 'b:';
/** How long desktop shows what it saved before it fades and closes. */
const SAVED_MS = 700;
const FADE_MS = 120;
/**
 * The most tasks the search draws, after the new task: enough to find one by a few letters, while a letter or two on
 * years of tasks, which can match hundreds, draws no more, so typing stays quick. Typing on narrows it.
 */
const MAX_SHOWN = 20;
/** How long typing pauses before a screen reader hears the count, so it isn't talked over by each key's. */
const SAY_MS = 500;
/** How long the day and time rest before a screen reader hears the line, so a wheel turning isn't read at each step. */
const SAY_WHEN_MS = 600;

// The capture KPIs (docs/performance.md), each from its key's own timestamp: Enter to saved, and a key to its character
// drawn. Open ends when the field takes focus; Shell starts it.
function startKey(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter') perf.start('capture.save', e.timeStamp);
  else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) perf.start('capture.key', e.timeStamp);
}
const opened = () => perf.stopAfterPaint('capture.open');
const slotRange = (s: Slot) => `${formatTimeOfDay(s.start)} to ${formatTimeOfDay(s.end)}`;
const saveTapped = (e: { timeStamp: number }) => perf.start('capture.save', e.timeStamp);
/** On desktop, how far from the draft Capture opens beside it, and how far up it starts, so its first line meets it. */
const BESIDE_PX = 8;
const RISE_PX = 12;

/**
 * A time on a calendar, which a hold there made, for the new task's block. The calendar keeps the draft and draws it, so
 * another way of filling the time could use the same draft.
 */
export interface CaptureSlot {
  /** The draft's day, start and end. */
  slot: Slot;
  /** Why the draft isn't quite where it was held: kept within the day, or out of the time gone by. */
  note?: string | undefined;
  /** What the draft overlaps, such as "Overlaps Team sync prep by 15m." */
  overlap?: string | undefined;
  /** Time moved: the draft takes the new length as the slider moves. */
  onLength(minutes: Minutes): void;
  /** The name as it's typed, for the draft to show. */
  onName?(name: string): void;
  /** Where the draft is on screen, so desktop opens Capture beside it. */
  anchor?(): DOMRect | undefined;
  /** What a press at a point on the screen would do to the draft, which Capture covers on desktop: null off it. */
  grabAt?(x: number, y: number): 'move' | 'resize' | null;
  /** A press on the draft, passed back to the calendar, which moves it or changes its length. */
  onGrab?(event: ReactPointerEvent<HTMLElement>): void;
  /** The tasks you have that the time could take instead of a new one. */
  finder?: TaskFinder | undefined;
}

/** A task you already have, as the search lists it. */
export interface FoundTask {
  key: string;
  title: string;
  kind: BlockKind;
  /** Under the title: what it is and how long, such as "Project · 2h of 3h left", leaving out what its heading says. */
  meta: string;
  /** Where it lives, as its heading shows it, for a screen reader, which doesn't reliably read headings: "Inbox". */
  where?: string | undefined;
  /** Beside it: "Fits", "Longer by 15m" or "Moves from Tuesday 9am". */
  tag?: string | undefined;
  /** A tag that only informs, drawn quieter than Fits. */
  quiet?: boolean | undefined;
  /** Why it can't go here, so it's greyed: "Already on Monday, 7am". */
  off?: string | undefined;
}

/** What Capture offers besides a new task: the tasks you have, and taking one instead. */
export interface TaskFinder {
  /** The tasks that match what's typed, in groups under their headings, in order. */
  find(typed: string): { label: string; tasks: readonly FoundTask[] }[];
  /**
   * Takes the task instead of a new one, which closes Capture: a calendar's puts it in the time, asking first if it
   * lands on a block, and Capture's own opens its popup. Resolves to whether it did; if not, Capture comes back.
   */
  pick(key: string): Promise<boolean>;
}

const NEW = 'new';

/** The row's Time: no set time, a start, which places a block, or a time range. */
type TimeKind = 'none' | 'at' | 'between';
const TIME_KINDS: readonly { value: TimeKind; label: string }[] = [
  { value: 'none', label: 'No set time' },
  { value: 'at', label: 'Starts at' },
  { value: 'between', label: 'Between two times' },
];

/** The row's fields as its inputs hold them: Day, Time, Starts at, a time range's two ends, and No set time's Deadline. */
interface RowFields extends WhenFields {
  kind: TimeKind;
  from: string;
  to: string;
  deadline: boolean;
}

/** A day with no block, from No set time or Between two times, and the range on it or whether it's a deadline. */
interface DayOnly {
  date: LocalDate;
  between: Between | null;
  deadline: boolean;
}

/** Starts at emptied, or a range with neither end: No set time. */
const emptied = (f: RowFields) => (f.kind === 'at' && fieldTime(f.at) === null) || (f.kind === 'between' && fieldTime(f.from) === null && fieldTime(f.to) === null);

/** "between 3pm and 5pm", "after 3pm" or "before 5pm", or "no set time" for neither end. */
function betweenWords(b: Between | null): string {
  if (b?.from != null && b.to != null) return `between ${formatTimeOfDay(b.from)} and ${formatTimeOfDay(b.to)}`;
  if (b?.from != null) return `after ${formatTimeOfDay(b.from)}`;
  if (b?.to != null) return `before ${formatTimeOfDay(b.to)}`;
  return 'no set time';
}

/** A one off placed at a time also takes its day as its date and its start as its time of day, which set times keep. */
function fieldsFor(title: string, where: string, milestone: string, est: Minutes, notes: string, today: LocalDate, at: Slot | undefined): Fields<'task'> {
  const described = notes.trim() ? { notes } : {};
  if (where === ONE_OFFS) return { ...oneOffFields({ ...emptyDraft(today), title, estimate: est, ...(at ? { from: at.date, time: timeField(at.start) } : {}) }, today), ...described };
  if (where) return { kind: 'project', project_id: where, milestone_id: milestone || null, title, estimate_min: est || null, ...described };
  return { kind: 'inbox', title, estimate_min: est || null, ...described };
}

export default function Screen(props: ScreenProps) {
  return <Capture layout={props.layout} close={props.close} finder={useOwnFinder()} />;
}

/** Capture on its own: the open tasks and active practices you have, and picking one opens it in Capture's place. */
function useOwnFinder(): TaskFinder {
  const { openOverlay } = useNav();
  // Read once Capture has drawn, a frame after it opens, so years of open tasks never hold up its opening.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => (timer = window.setTimeout(() => setDrawn(true))));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);
  const tasks = useQuery((sql) => (drawn ? openTasks(sql) : Promise.resolve([])), [drawn]).data;
  const projects = useQuery((sql) => listRecords(sql, 'project'), []).data;
  const goals = useQuery((sql) => listRecords(sql, 'objective'), []).data;
  const practices = useQuery((sql) => listRecords(sql, 'practice'), []).data;
  const found = useMemo(
    () => openFindable(tasks ?? [], projects ?? [], goals?.filter((g) => g.state !== 'archived') ?? [], practices ?? []),
    [tasks, projects, goals, practices],
  );
  return {
    find: (typed) => search(found, typed),
    pick: async (key) => {
      const x = found.other.find((f) => f.key === key);
      if (x) openOverlay(x.kind === 'practice' ? 'practice' : 'task', x.kind === 'practice' ? { practice: key } : { task: key });
      return !!x;
    },
  };
}

export function Capture(props: { layout: Layout; close(): void; slot?: CaptureSlot | undefined; finder?: TaskFinder | undefined }) {
  const { layout, close, slot } = props;
  const today = useToday();
  const toast = useToast();
  const { platform, clock, db } = useApp();
  const projects = useQuery((sql) => listRecords(sql, 'project'), []).data?.filter((p) => p.state === 'active' && !isBacklog(p)) ?? [];
  const goals = useQuery((sql) => listRecords(sql, 'objective'), []).data?.filter((g) => g.state !== 'archived') ?? [];
  const [text, setText] = useState('');
  const finder = slot ? slot.finder : props.finder;
  // The search's lit row, by its place in the list: the new task's, at the top, until the arrows move it.
  const [lit, setLit] = useState(0);
  // While the finder places a task, which may first ask about a block it lands on, Capture stands aside.
  const [picking, setPicking] = useState(false);
  const listId = useId();
  const type = (value: string) => {
    setText(value);
    setNotice('');
    setLit(0);
    slot?.onName?.(value);
    perf.stopAfterPaint('capture.key');
  };
  const [details, setDetails] = useState(false);
  const [where, setWhere] = useState('');
  const [milestone, setMilestone] = useState('');
  // The chosen project's open milestones, soonest due first.
  const milestones =
    useQuery(
      async (sql) =>
        where && where !== ONE_OFFS && !where.startsWith(BACKLOG)
          ? (await listRecords(sql, 'milestone'))
              .filter((m) => m.project_id === where && !m.met_at && !m.dropped_at)
              .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title))
          : [],
      [where],
    ).data ?? [];
  const [estimate, setEstimate] = useState<Minutes>(0);
  // Its own day and time, as the row's fields hold them, with why the last change moved them; null while the row is
  // closed, as it is each time Capture opens.
  const [sched, setSched] = useState<(RowFields & { note?: string | undefined }) | null>(null);
  // What Time comes to: an emptied Starts at, or a range with neither end, is No set time, which the line says at once
  // and Time shows once the field is left.
  const timeKind: TimeKind | null = sched && (emptied(sched) ? 'none' : sched.kind);
  // Opening the row turned No estimate into the length a task with none is given, which closing it gives back, unless
  // Time has moved since.
  const [rowSetTime, setRowSetTime] = useState(false);
  // A day and time taken from the name: the name as typed, the name without those words, and the words, which closing
  // the row puts back.
  const [taken, setTaken] = useState<{ was: string; now: string; words: string } | null>(null);
  // What a screen reader hears of a change to the name it didn't type: a day and time taken out, or put back.
  const [notice, setNotice] = useState('');
  // With a time, Estimate is the block's length, which the calendar keeps, never under a quarter hour; so it is with
  // Starts at, so the line and the slider never disagree.
  const est = slot ? slot.slot.end - slot.slot.start : estimate;
  const setTime = (minutes: Minutes) => {
    if (slot) return slot.onLength(Math.max(GRID, minutes));
    setRowSetTime(false);
    setEstimate(timeKind === 'at' ? Math.max(GRID, minutes) : minutes);
    if (sched) say(SAY_WHEN_MS);
  };
  const [notes, setNotes] = useState('');
  const [drafts, setDrafts] = useState<NewAttachment[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [fade, setFade] = useState(false);
  const ids = { field: useId(), where: useId(), milestone: useId(), when: useId(), overlap: useId(), note: useId() };
  const save = useMutation(async (w, fields: Fields<'task'>, drafts: readonly NewAttachment[], at: Slot | undefined) => {
    const goal = where.startsWith(BACKLOG) ? where.slice(BACKLOG.length) : null;
    // No set time and Between two times give the task its day, and a range on it, with no block.
    const dated = dayOnly ? { ...fields, ...dayFields(dayOnly.date, null, { between: dayOnly.between, deadline: dayOnly.deadline }) } : fields;
    const task = goal ? await addToBacklog(w, goal, dated, clock) : await w.create('task', dated);
    // Each attachment goes in with the task; a photo's bytes are kept once both are saved.
    const kept: [string, Blob][] = [];
    const attached: string[] = [];
    for (const a of drafts) {
      const id = await w.create('attachment', { task_id: task, ...recordOf(a) });
      attached.push(id);
      if (a.kind === 'photo') kept.push([id, a.file]);
    }
    // A one off's block for its day goes under the id set times use, so they never place a second.
    const placed = at ? await placeBlock(w, task, slotInstants(at, clock.zone()), clock, fields.kind === 'one_off' ? dueBlockId(task, at.date) : undefined) : null;
    // Undo takes away what this made: the block, the attachments and the task.
    const gone = { deleted_at: nowInstant(clock) };
    const undo: PlanChange = {
      writes: [
        ...(placed?.writes ?? []),
        ...attached.map((id): RecordWrite => ({ type: 'attachment', id, fields: gone })),
        { type: 'task', id: task, fields: gone },
      ],
    };
    return { waiting: await inboxCount(w.sql), kept, undo };
  });
  const revert = useMutation((w, change: PlanChange) => applyPlanChange(w, change));

  const project = projects.find((p) => p.id === where)?.title;
  const goal = goals.find((g) => `${BACKLOG}${g.id}` === where)?.title;
  const ms = milestones.find((m) => m.id === milestone)?.title;
  const place = where === ONE_OFFS ? 'One offs' : goal ? `the backlog for ${goal}` : project ? (ms ? `${project}, ${ms}` : project) : 'Inbox';
  const phone = layout === 'phone';

  // The row's day and time: now, read each render, which Capture's day keeps fresh; the week of the day chosen, for what
  // it overlaps and the next free time; and what the fields place.
  const earliestNow = () => ({ date: today, minutes: localMinutes(clock.now(), clock.zone()) });
  const earliest = earliestNow();
  const kind: WorkKind = where === ONE_OFFS ? 'one_off' : 'project';
  const atRow = timeKind === 'at' ? sched : null;
  const schedWeek = atRow && isDay(atRow.date) ? weekStart(atRow.date) : null;
  // Tagged with its week, as the query keeps the last week's rows while the next one's are read: until they're in, no
  // clash is known, so neither focus nor the status line goes ahead without one.
  const weekRead = useQuery((sql, c) => (schedWeek ? weekContext(sql, schedWeek, c).then((r) => ({ week: schedWeek, ctx: r.ctx })) : Promise.resolve(null)), [schedWeek]);
  const weekCtx = weekRead.data?.week === schedWeek ? weekRead.data.ctx : null;
  const weekKnown = !schedWeek || !!weekCtx || !!weekRead.error;
  const when = atRow ? captureWhen(atRow, est, earliest) : null;
  const rowSlot = when?.slot ?? null;
  const clash = rowSlot && weekCtx ? firstOverlap(rowSlot, weekCtx) : undefined;
  const next = clash && rowSlot && weekCtx ? nextFreeStart(rowSlot, kind, { ...weekCtx, earliest }) : null;
  // No set time and Between two times: the day with no block, a day gone by being today, as for Starts at, and the range,
  // which has to end after it starts.
  const between = timeKind === 'between' && sched ? { from: fieldTime(sched.from), to: fieldTime(sched.to) } : null;
  const rangeError = between && validateBetween(between);
  const dayOnly: DayOnly | null =
    sched && timeKind !== 'at' && isDay(sched.date) ? { date: sched.date < today ? today : sched.date, between, deadline: timeKind === 'none' && sched.deadline } : null;
  const rowNote = rangeError || (when?.note ?? sched?.note ?? (sched && !atRow && !dayOnly ? 'No day set.' : undefined));
  const whenText = rowSlot
    ? `${dayWord(rowSlot.date, today)}, ${slotRange(rowSlot)}`
    : dayOnly && !rangeError
      ? dayOnly.deadline
        ? `Due ${dueDay(dayOnly.date, today)}`
        : `${dayWord(dayOnly.date, today)}, ${betweenWords(between)}`
      : null;
  const described = sched ? [whenText && ids.when, clash && ids.overlap, rowNote && ids.note].filter(Boolean).join(' ') : '';
  // The phone's line, which takes focus, reads itself and then what it overlaps or why it moved.
  const lineDescribed = [clash && ids.overlap, rowNote && ids.note].filter(Boolean).join(' ');
  // A day and time in the name, offered while the row is closed, and only placed once taken. Read once typing pauses, so
  // the line changes once rather than coming and going with each key; taking it reads the name as it is then.
  const [rested, setRested] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setRested(text), SAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const found = !slot && !sched && !saved ? findWhen(rested, earliest) : null;
  const offered = found && offerWords(found, today);
  const offerAction = found?.deadline ? 'Add this deadline' : 'Add this day and time';

  // What a screen reader hears of the row, through one status line: after a change to it has settled, or rested a moment
  // with no input, never on opening it, where focus reads the line.
  const heardWhen = [whenText && `${whenText}.`, clash?.words, rowNote].filter(Boolean).join(' ');
  const [whenStatus, setWhenStatus] = useState('');
  const sayIn = useRef<number | null>(null);
  const [sayTick, setSayTick] = useState(0);
  const say = (ms: number) => {
    sayIn.current = ms;
    setSayTick((n) => n + 1);
  };
  useEffect(() => {
    const ms = sayIn.current;
    if (ms === null || !weekKnown) return;
    const timer = setTimeout(() => {
      sayIn.current = null;
      setWhenStatus(heardWhen);
    }, ms);
    return () => clearTimeout(timer);
  }, [heardWhen, sayTick, weekKnown]);

  // Where focus goes once the row has drawn and its week is read, so what focus reads includes any clash: on opening and
  // after Next free time, Starts at on desktop, ready for typing, and on phone the line, so VoiceOver reads it and no
  // picker covers the sheet.
  // With no Starts at, desktop's focus goes to Time.
  const startsRef = useRef<HTMLInputElement>(null);
  const kindRef = useRef<HTMLSelectElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const whenRef = useRef<HTMLParagraphElement>(null);
  const [focusRow, setFocusRow] = useState(false);
  useEffect(() => {
    if (!focusRow || !weekKnown) return;
    (phone ? whenRef.current : (startsRef.current ?? kindRef.current))?.focus();
    setFocusRow(false);
  }, [focusRow, phone, weekKnown]);

  const opening = useRef(0);
  // Starts at's block takes a length, so No estimate becomes the length a task with none is given, and leaving Starts at
  // gives it back, unless Estimate has moved since.
  const toStartsAt = () => {
    if (est) return;
    setEstimate(NO_ESTIMATE_MIN);
    setRowSetTime(true);
  };
  const fromStartsAt = () => {
    if (rowSetTime) setEstimate(0);
    setRowSetTime(false);
  };
  /**
   * Opens the row on today at the first free time, or on what was found in the name, which comes out of it: a day alone
   * opens on No set time, with Starts at ready at that day's first free time, a deadline on No set time with Deadline on,
   * and a time range on Between two times.
   */
  const openRow = async (from?: FoundWhen) => {
    const asked = ++opening.current;
    const length = est || NO_ESTIMATE_MIN;
    const date = from?.date ?? openingDay(earliestNow());
    let start = from?.start ?? null;
    if (start === null) {
      const ctx = await weekContext(db, weekStart(date), clock).then(
        (r): SlotContext | null => r.ctx,
        (error: unknown) => {
          console.error('Read failed', error);
          return null;
        },
      );
      if (asked !== opening.current) return;
      start = openingStart(date, length, kind, earliestNow(), ctx);
    }
    const settled = captureWhen({ date, at: timeField(start) }, length, earliestNow());
    if (from?.between) {
      // Starts at, if chosen after, takes the range's start, when it has one.
      const end = (m: number | null) => (m === null ? '' : timeField(m));
      setSched({ kind: 'between', date, at: end(from.between.from) || settled.at, from: end(from.between.from), to: end(from.between.to), deadline: false });
    } else if (from && from.start === null) setSched({ kind: 'none', date, at: settled.at, from: '', to: '', deadline: !!from.deadline });
    else {
      toStartsAt();
      setSched({ kind: 'at', date: settled.date, at: settled.at, from: '', to: '', deadline: false, note: settled.note });
    }
    sayIn.current = null;
    setWhenStatus('');
    if (from) {
      setTaken({ was: text, now: from.name, words: from.words });
      type(from.name);
      setNotice(`Name changed to ${from.name}.`);
    }
    setFocusRow(true);
  };
  const closeRow = () => {
    opening.current++;
    sayIn.current = null;
    setSched(null);
    if (rowSetTime) setEstimate(0);
    setRowSetTime(false);
    // The words taken go back: in their place if the name is as it was left, or after it once it's been added to.
    const back = taken && (text === taken.now ? taken.was : `${text.trimEnd()} ${taken.words}`);
    if (back) type(back);
    setNotice(back ? `Day and time removed. Name changed to ${back}.` : 'Day and time removed.');
    setTaken(null);
  };
  /**
   * As the fields are typed in or turned, the line follows; once a change settles, the fields show what gets placed, an
   * emptied Starts at or range becomes No set time, and a day gone by is today.
   */
  const onRowInput = (fields: RowFields) => {
    setSched({ ...fields, note: undefined });
    say(SAY_WHEN_MS);
  };
  const onRowSettle = (fields: RowFields) => {
    if (emptied(fields)) {
      if (fields.kind === 'at') fromStartsAt();
      fields = { ...fields, kind: 'none' };
    }
    if (fields.kind === 'at') {
      const settled = captureWhen(fields, est, earliestNow());
      setSched({ ...fields, date: settled.date, at: settled.at, note: settled.note });
    } else {
      const past = isDay(fields.date) && fields.date < today;
      setSched({ ...fields, ...(past ? { date: today, note: 'Moved to today, the earliest day.' } : { note: undefined }) });
    }
    say(0);
  };
  /** Time chosen: Starts at keeps the time it had, or takes the range's start; Between starts on Starts at's hours. */
  const onKind = (choice: TimeKind) => {
    if (!sched) return;
    if (choice === 'at') {
      toStartsAt();
      const settled = captureWhen({ date: sched.date, at: sched.at || sched.from }, est || NO_ESTIMATE_MIN, earliestNow());
      setSched({ ...sched, kind: choice, date: settled.date, at: settled.at, note: settled.slot ? settled.note : undefined });
    } else {
      fromStartsAt();
      const start = fieldTime(sched.at);
      const range =
        choice === 'between' && !sched.from && !sched.to && start !== null
          ? { from: timeField(start), to: timeField(Math.min(start + (est || NO_ESTIMATE_MIN), DRAWN_DAY.to)) }
          : {};
      setSched({ ...sched, kind: choice, ...range, note: undefined });
    }
    say(SAY_WHEN_MS);
  };
  const toNextFree = () => {
    if (next === null || !sched) return;
    setSched({ ...sched, at: timeField(next), note: undefined });
    // Focus reads the new line, so the status line lets go of the clash rather than say it twice.
    sayIn.current = null;
    setWhenStatus('');
    setFocusRow(true);
  };

  useEffect(() => {
    if (!saved) return;
    const timers = [setTimeout(() => setFade(true), SAVED_MS), setTimeout(close, SAVED_MS + FADE_MS)];
    return () => timers.forEach(clearTimeout);
  }, [saved, close]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = captureTitle(text);
    if (!title || saved || save.pending) return;
    // A range that ends before it starts waits, the line under it saying why.
    if (rangeError) return void endRef.current?.focus();
    // The row's time as the clock now has it, so a start the clock has passed while Capture was open moves on.
    const own = atRow ? captureWhen(atRow, est, earliestNow()).slot : null;
    const at = slot?.slot ?? own ?? undefined;
    const done = await save.run(fieldsFor(title, where, milestone, est, notes, today, at), drafts, at);
    if (done === undefined) return perf.cancel('capture.save');
    const { waiting, kept, undo } = done;
    for (const [id, file] of kept) await platform.files.put(id, file);
    if (at || dayOnly) {
      const word = dayOnly && dayWord(dayOnly.date, today);
      const message = at
        ? `Saved to ${place}, ${at.date === today ? '' : `${dayWord(at.date, today)}, `}${slotRange(at)}`
        : dayOnly?.deadline
          ? `Saved to ${place}, due ${dueDay(dayOnly.date, today)}`
          : `Saved to ${place}, ${word === 'Today' || word === 'Tomorrow' ? word.toLowerCase() : word}${dayOnly?.between ? `, ${betweenWords(dayOnly.between)}` : ''}`;
      if (slot) toast.show(message, { undo: () => revert.run(undo) });
      else {
        // The control that saved goes with Capture, so focus moves to Undo, which holds the toast until the next tap,
        // and a screen reader hears what was placed, and beside what.
        const beside = at && weekCtx && firstOverlap(at, weekCtx)?.title;
        toast.show(message, { undo: () => revert.run(undo), focusUndo: true, spoken: beside ? `${title}, beside ${beside}.` : `${title}.` });
      }
      perf.stopAfterPaint('capture.save');
      close();
      return;
    }
    const message = where ? `Saved to ${place}` : phone ? 'Saved to Inbox' : `Saved to Inbox, ${waiting} waiting`;
    if (phone) {
      toast.show(message);
      close();
    } else {
      setText('');
      setNotes('');
      setDrafts([]);
      setSched(null);
      setSaved(message);
    }
    perf.stopAfterPaint('capture.save');
  };

  const whereSelect = (
    <select
      id={ids.where}
      className="field"
      value={where}
      onChange={(e) => {
        setWhere(e.target.value);
        setMilestone('');
      }}
    >
      <option value="">Inbox</option>
      <option value={ONE_OFFS}>One offs</option>
      {goals.map((g) => (
        <option key={g.id} value={`${BACKLOG}${g.id}`}>
          {backlogTitle(g.title)}
        </option>
      ))}
      {projects.length > 0 && (
        <optgroup label="Projects">
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
  const milestoneSelect = milestones.length > 0 && (
    <select id={ids.milestone} className="field" value={milestone} onChange={(e) => setMilestone(e.target.value)}>
      <option value="">No milestone</option>
      {milestones.map((m) => (
        <option key={m.id} value={m.id}>
          {m.title}
        </option>
      ))}
    </select>
  );
  // The search: the new task first, then the tasks you have that match, which details fold away, as they're only for a
  // new task. From a calendar it's there from the start; on its own, from when what's typed first matches until the
  // field is cleared. Matches are only found while the list can show.
  const typed = text.trim();
  const matches = finder && !details && !saved && !sched ? finder.find(typed) : [];
  const total = matches.reduce((n, g) => n + g.tasks.length, 0);
  const [listed, setListed] = useState(false);
  const listing = !!finder && (!!slot || (!sched && !!typed && (listed || total > 0)));
  if (!slot && listing !== listed) setListed(listing);
  const listShown = listing && !details && !saved;
  // With a time to follow, the line or the draft takes each step as the thumb moves.
  const slider = <EstimateSlider label="Estimate" value={est} onChange={setTime} {...(slot || sched ? { onMove: setTime } : {})} />;
  // Under the name from the start, but in Add details on a draft, whose time already gives the length, and on phone
  // while the list is open, which needs the room above the keyboard.
  const [time, detailsTime] = slot || (phone && listing) ? [null, slider] : [slider, null];
  // Under the name: when the new task's block will be, and what it overlaps or why it moved.
  const held = slot && (
    <>
      <p className="capwhen">
        <Icon name="calendar" size={16} />
        <span>{`${dayWord(slot.slot.date, today)}, ${slotRange(slot.slot)}`}</span>
      </p>
      {slot.overlap && (
        <p className="capwhen">
          <Icon name="warning" size={16} />
          <span>{slot.overlap}</span>
        </p>
      )}
      {slot.note && (
        <p className="capwhen">
          <Icon name="info" size={16} />
          <span>{slot.note}</span>
        </p>
      )}
    </>
  );
  // The row's own lines, the hold's look in the row's place: when, what it overlaps with Next free time (on phone a row
  // of its own, a full tap target), and why the fields moved. Not live: the status line says them.
  const nextFree = next !== null && (
    <button className="link" type="button" onClick={toNextFree}>
      {`Next free time, ${formatTimeOfDay(next)}`}
    </button>
  );
  const rowLines = sched && (
    <>
      {whenText && (
        <p className="capwhen" ref={whenRef} {...(phone ? { tabIndex: -1, ...(lineDescribed ? { 'aria-describedby': lineDescribed } : {}) } : {})}>
          <Icon name={between ? 'clock' : 'calendar'} size={16} />
          <span id={ids.when}>{whenText}</span>
        </p>
      )}
      {clash && (
        <p className="capwhen">
          <Icon name="warning" size={16} />
          {phone ? (
            <span id={ids.overlap}>{clash.words}</span>
          ) : (
            <span>
              <span id={ids.overlap}>{clash.words}</span> {nextFree}
            </span>
          )}
        </p>
      )}
      {clash && phone && nextFree && <p className="capwhen capnext">{nextFree}</p>}
      {rowNote && (
        <p className="capwhen">
          <Icon name={rangeError ? 'warning' : 'info'} size={16} />
          <span id={ids.note}>{rowNote}</span>
        </p>
      )}
      {/* Mounted empty with the row: a status line that arrives already filled can go unread. */}
      <span className="sr" role="status">
        {whenStatus}
      </span>
    </>
  );
  const row = sched && !saved && (
    <ScheduleRow
      layout={layout}
      fields={sched}
      today={today}
      describedBy={described}
      refs={{ starts: startsRef, kind: kindRef, end: endRef }}
      onInput={onRowInput}
      onSettle={onRowSettle}
      onKind={onKind}
      onDeadline={(on) => {
        setSched({ ...sched, deadline: on });
        say(0);
      }}
    />
  );
  // One button that opens the row and, in the same place, takes it away, so focus stays put. Not aria-expanded: it
  // changes what Save does, not only what shows. It waits while a day and time found in the name is offered.
  const rowToggle = (className: string) =>
    !slot &&
    (sched || !offered) && (
      <button className={className} type="button" onClick={() => (sched ? closeRow() : void openRow())}>
        {sched ? 'Remove the day and time' : 'Add a day and time'}
      </button>
    );
  // Typed on since the line was read, the name may no longer hold it: then the line is left to change.
  const takeOffer = () => {
    const now = findWhen(text, earliestNow());
    if (now) void openRow(now);
  };
  const offer = offered && (
    <p className="capwhen capoffer">
      <Icon name={found?.between ? 'clock' : 'calendar'} size={16} />
      <span>
        <span>{`${offered}?`}</span>{' '}
        <button className="link" type="button" aria-label={`${offerAction}: ${offered}`} onClick={takeOffer}>
          {offerAction}
        </button>
      </span>
    </p>
  );
  const description = (
    <NotesField
      value={notes}
      onChange={setNotes}
      onSubmit={() => {
        perf.start('capture.save');
        form.current?.requestSubmit();
      }}
    />
  );
  const attachments = <DraftAttachments drafts={drafts} onChange={setDrafts} />;
  let room = MAX_SHOWN;
  const shown = matches.flatMap((g) => {
    const tasks = g.tasks.slice(0, room);
    room -= tasks.length;
    return tasks.length ? [{ ...g, tasks }] : [];
  });
  const newWords = where ? `New task in ${place}` : 'New Inbox task';
  const taskChoice = (t: FoundTask): Choice => ({
    key: t.key,
    said: [t.title, t.where, t.meta, t.tag].filter(Boolean).join(', '),
    off: t.off,
    body: (
      <>
        <span className={`pkkind k-${LOOK[t.kind]}`} aria-hidden="true" />
        <span className="pkmain">
          <span className="pktitle">{mark(t.title, typed)}</span>
          <span className="pkmeta">{t.meta}</span>
        </span>
        {t.tag && !t.off && <span className={`pktag${t.quiet ? ' mute' : ''}`}>{t.tag}</span>}
      </>
    ),
  });
  const groups: ChoiceGroup[] = listShown
    ? [
        {
          key: NEW,
          choices: [{ key: NEW, said: typed ? `${newWords}: ${typed}` : newWords, className: 'pknew', body: <span>{typed ? `${newWords}: ${typed}` : newWords}</span> }],
        },
        ...shown.map((g) => ({ key: g.label, label: g.label, choices: g.tasks.map(taskChoice) })),
      ]
    : [];
  const choices = groups.flatMap((g) => g.choices);
  const at = Math.max(0, Math.min(lit, choices.length - 1));
  const pick = async (key: string) => {
    if (key === NEW) return form.current?.requestSubmit();
    if (!finder || picking) return;
    setPicking(true);
    if (!(await finder.pick(key))) setPicking(false);
  };
  const onKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (listShown && !event.altKey && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        return setLit(step(choices, at, event.key === 'ArrowDown' ? 1 : -1));
      }
      if (event.key === 'Enter' && at > 0) {
        event.preventDefault();
        return void pick(choices[at]!.key);
      }
    }
    startKey(event);
  };
  // What a screen reader hears of the list, once typing pauses: how many match, and how many of them are drawn; then a
  // day and time found in the name, as the line under it offers it.
  const matched = listShown && typed ? (total > MAX_SHOWN ? `${count(total)}, first ${MAX_SHOWN} shown` : count(total)) : '';
  const said = [notice, [matched, offered && `${offered}? ${offerAction}.`].filter(Boolean).join('. ')].filter(Boolean).join(' ');
  const [heard, setHeard] = useState('');
  useEffect(() => {
    if (!said) {
      setHeard('');
      return;
    }
    const timer = setTimeout(() => setHeard(said), SAY_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const combo = finder && {
    role: 'combobox',
    autoComplete: 'off',
    'aria-expanded': listShown,
    'aria-autocomplete': 'list' as const,
    ...(listShown ? { 'aria-controls': listId, 'aria-activedescendant': optionId(listId, at) } : {}),
  };
  const list = finder && (
    <>
      {listShown && (
        <SearchList id={listId} label="A new task or one you have" groups={groups} lit={at} onChoose={(c) => void pick(c.key)}>
          {/* The count is the live region's to say, so this isn't a row a screen reader steps onto. */}
          {total > MAX_SHOWN && (
            <div className="pkempty" aria-hidden="true">
              {`${total - MAX_SHOWN} more`}
            </div>
          )}
        </SearchList>
      )}
      {/* Mounted empty from the start, as a live region that arrives already filled can go unread. */}
      <span className="sr" aria-live="polite">
        {heard}
      </span>
    </>
  );
  const detailsToggle = (className: string) => (
    <button className={className} type="button" aria-expanded={details} onClick={() => setDetails(!details)}>
      {details ? 'Hide details' : 'Add details'}
    </button>
  );

  if (picking) return null;
  if (phone) {
    return (
      // Listing on its own, it may rise higher above the keyboard; a draft's sheet keeps clear of the draft above it.
      <Sheet label="Capture" onClose={close} {...(listShown && !slot ? { className: 'caplisting' } : {})}>
        <form ref={form} className={`stack capform${listShown ? ' listing' : ''}`} onSubmit={submit}>
          <label className="strong" htmlFor={ids.field}>
            Capture to {place}
          </label>
          {held}
          <input
            id={ids.field}
            className="field"
            autoFocus
            maxLength={MAX_TITLE}
            value={text}
            placeholder="What's on your mind?"
            {...combo}
            onFocus={opened}
            onKeyDown={onKeys}
            onChange={(e) => type(e.target.value)}
          />
          {offer}
          {list}
          {time}
          {row}
          {rowLines}
          <div className="row caplinks">
            {detailsToggle('link')}
            {rowToggle('link')}
          </div>
          {details && (
            <>
              {detailsTime}
              <div className="stack8">
                <label className="small quiet" htmlFor={ids.where}>
                  Send to
                </label>
                {whereSelect}
              </div>
              {milestoneSelect && (
                <div className="stack8">
                  <label className="small quiet" htmlFor={ids.milestone}>
                    Milestone
                  </label>
                  {milestoneSelect}
                </div>
              )}
              {description}
              {attachments}
            </>
          )}
          {slot ? (
            // A draft is on the calendar, which Cancel takes away.
            <div className="capbtns">
              <Button type="button" onClick={close}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" onPointerDown={saveTapped}>
                Save
              </Button>
            </div>
          ) : (
            <Button variant="primary" type="submit" onPointerDown={saveTapped} {...(described ? { 'aria-describedby': described } : {})}>
              Save
            </Button>
          )}
        </form>
      </Sheet>
    );
  }

  // The draft is drawn under the page Capture covers, so a press on it, and the cursor over it, are passed back to it.
  const onDraft = (e: { target: EventTarget; currentTarget: EventTarget; clientX: number; clientY: number }) =>
    e.target === e.currentTarget ? (slot?.grabAt?.(e.clientX, e.clientY) ?? null) : null;
  const desktop = (
    <div
      className={`capoverlay${slot ? ' beside' : ''}`}
      onPointerDown={(e) => onDraft(e) && slot?.onGrab?.(e)}
      onPointerMove={(e) => (e.currentTarget.style.cursor = { move: 'grab', resize: 'ns-resize', none: '' }[onDraft(e) ?? 'none'])}
      // A press on the draft keeps Capture open, and the name field its focus.
      onMouseDown={(e) => (onDraft(e) ? e.preventDefault() : e.target === e.currentTarget && !text.trim() && close())}
    >
      <DesktopSheet fade={fade} onClose={close} {...(slot?.anchor ? { anchor: slot.anchor } : {})}>
        <form ref={form} onSubmit={submit}>
          <input
            className="capinput"
            autoFocus
            aria-label={`Capture to ${place}`}
            readOnly={!!saved}
            maxLength={MAX_TITLE}
            value={text}
            placeholder="Type a thought"
            {...combo}
            onFocus={opened}
            onKeyDown={onKeys}
            onChange={(e) => type(e.target.value)}
          />
          {held}
          {offer}
          {list}
          {time && <div className="captime">{time}</div>}
          {row}
          {rowLines}
          {details && !saved && (
            <div className="capdetails">
              {detailsTime}
              <div className="capplace">
                <div className="capfield">
                  <label htmlFor={ids.where}>Send to</label>
                  {whereSelect}
                </div>
                {milestoneSelect && (
                  <div className="capfield">
                    <label htmlFor={ids.milestone}>Milestone</label>
                    {milestoneSelect}
                  </div>
                )}
              </div>
              {description}
              {attachments}
            </div>
          )}
          <div className="capfoot">
            {/* Mounted empty from the start: screen readers skip a live region that arrives already filled. */}
            <span className="capstatus" role="status">
              {saved && (
                <>
                  <Icon name="done" size={16} />{' '}
                  {saved}
                </>
              )}
            </span>
            {!saved && (
              <>
                <span className="row">
                  <span>Saves to {place}</span>
                  {detailsToggle('capact')}
                  {rowToggle('capact capsetwhen')}
                </span>
                <span className="row capkeys">
                  <button className="capact" type="button" onClick={close}>
                    <kbd className="keycap" aria-hidden="true">
                      esc
                    </kbd>
                    Cancel
                  </button>
                  <button className={`capact${text.trim() ? ' ready' : ''}`} type="submit" onPointerDown={saveTapped} {...(described ? { 'aria-describedby': described } : {})}>
                    <kbd className="keycap" aria-hidden="true">
                      ↵
                    </kbd>
                    Save
                  </button>
                </span>
              </>
            )}
          </div>
        </form>
      </DesktopSheet>
    </div>
  );
  // From a calendar it's drawn at the layout's root, as a sheet is, so nothing on the page can hold it under the page.
  const root = slot ? document.querySelector<HTMLElement>('[data-layout]') : null;
  return root ? createPortal(desktop, root) : desktop;
}

/** "today", "tomorrow" or "Fri Dec 4", after Due. */
function dueDay(date: LocalDate, today: LocalDate): string {
  const word = dayWord(date, today);
  return word === 'Today' || word === 'Tomorrow' ? word.toLowerCase() : word;
}

/**
 * "Thu Dec 3, 3pm": a day and time found in the name, which places as found, said as the row's line says it, or the day
 * alone; "Today, 3pm to 5pm" for a time range, or its one end, and "Due Fri Dec 4" for a deadline.
 */
function offerWords(found: FoundWhen, today: LocalDate): string {
  const b = found.between;
  if (found.deadline) return `Due ${dueDay(found.date, today)}`;
  if (b) return `${dayWord(found.date, today)}, ${b.from != null && b.to != null ? `${formatTimeOfDay(b.from)} to ${formatTimeOfDay(b.to)}` : betweenWords(b)}`;
  return found.start === null ? dayWord(found.date, today) : `${dayWord(found.date, today)}, ${formatTimeOfDay(found.start)}`;
}

/**
 * Day and Time, each with its label, then Starts at or the range's two ends: on phone each label above its field, side
 * by side until the text is too large for both; on desktop beside it, under Estimate. As they're typed in or turned, the
 * line follows (onInput); once a field is left, onSettle writes back what gets placed. Not on the browser's change:
 * Chromium sends one for each part of a date or time as it's typed, and writing back then would undo the part half typed.
 */
function ScheduleRow(props: {
  layout: Layout;
  fields: RowFields;
  today: LocalDate;
  describedBy: string;
  refs: { starts: RefObject<HTMLInputElement | null>; kind: RefObject<HTMLSelectElement | null>; end: RefObject<HTMLInputElement | null> };
  onInput(fields: RowFields): void;
  onSettle(fields: RowFields): void;
  onKind(kind: TimeKind): void;
  onDeadline(on: boolean): void;
}) {
  const { fields, layout, refs } = props;
  const ids = { date: useId(), kind: useId(), at: useId() };
  const described = props.describedBy ? { 'aria-describedby': props.describedBy } : {};
  const field = (name: 'date' | 'at' | 'from' | 'to') => ({
    name,
    className: 'field',
    value: fields[name],
    ...described,
    onChange: (e: ChangeEvent<HTMLInputElement>) => props.onInput({ ...fields, [name]: e.target.value }),
    onBlur: (e: FocusEvent<HTMLInputElement>) => props.onSettle({ ...fields, [name]: e.target.value }),
  });
  const date = <input id={ids.date} type="date" min={props.today} {...field('date')} />;
  const kind = (
    <select id={ids.kind} className="field" ref={refs.kind} value={fields.kind} {...described} onChange={(e) => props.onKind(e.target.value as TimeKind)}>
      {TIME_KINDS.map((k) => (
        <option key={k.value} value={k.value}>
          {k.label}
        </option>
      ))}
    </select>
  );
  const at = fields.kind === 'at' && <input id={ids.at} type="time" step={GRID * 60} ref={refs.starts} {...field('at')} />;
  const range = fields.kind === 'between' && (
    <div className="capbetween">
      <input type="time" step={GRID * 60} aria-label="Start time" {...field('from')} />
      <span aria-hidden="true">to</span>
      <input type="time" step={GRID * 60} aria-label="End time" ref={refs.end} {...field('to')} />
    </div>
  );
  // A deadline goes with No set time only: a set start places a block, and a time range is a must already.
  const deadline = fields.kind === 'none' && <Switch checked={fields.deadline} onChange={props.onDeadline} label="Deadline" />;
  // On phone each label sits above its field, as Send to's does, so the field keeps its own type and ink.
  const above = (id: string, label: string, control: ReactNode) => (
    <div className="stack8">
      <label className="small quiet" htmlFor={id}>
        {label}
      </label>
      {control}
    </div>
  );
  return layout === 'phone' ? (
    <>
      <div className="capsched">
        {above(ids.date, 'Day', date)}
        {above(ids.kind, 'Time', kind)}
        {at && above(ids.at, 'Starts at', at)}
      </div>
      {range}
      {deadline}
    </>
  ) : (
    <div className="capsched">
      <label>Day {date}</label>
      <label>Time {kind}</label>
      {at && <label>Starts at {at}</label>}
      {range}
      {deadline && <div className="capdeadline">{deadline}</div>}
    </div>
  );
}

function DesktopSheet(props: { fade: boolean; onClose(): void; anchor?(): DOMRect | undefined; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  // Beside the draft, on the side with room, its top level with the draft's. A draft too wide for either side, as on
  // Today's timeline, has it below, or above where there's no room below. Kept on screen, and placed again after each
  // render, since Add details makes it taller.
  useLayoutEffect(() => {
    const at = props.anchor?.();
    const el = ref.current;
    if (!at || !el) return;
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    let [x, y] = [at.right + BESIDE_PX, at.top - RISE_PX];
    if (x + w > innerWidth - BESIDE_PX) {
      if (at.left - BESIDE_PX - w >= BESIDE_PX) x = at.left - BESIDE_PX - w;
      else {
        x = at.left;
        y = at.bottom + BESIDE_PX + h <= innerHeight - BESIDE_PX ? at.bottom + BESIDE_PX : at.top - BESIDE_PX - h;
      }
    }
    el.style.left = `${Math.max(BESIDE_PX, Math.min(x, innerWidth - w - BESIDE_PX))}px`;
    el.style.top = `${Math.max(BESIDE_PX, Math.min(y, innerHeight - h - BESIDE_PX))}px`;
  });
  return (
    <div ref={ref} className={`capsheet${props.fade ? ' fade' : ''}`} role="dialog" aria-modal="true" aria-label="Capture" tabIndex={-1}>
      {props.children}
    </div>
  );
}
