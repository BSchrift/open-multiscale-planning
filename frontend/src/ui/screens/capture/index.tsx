// Capture: one field, with Time, the estimate, right under it. Enter saves to the Inbox and Esc closes it. Add details is
// optional and folded away: Send to, one list of places, where a project, one of its milestones, One offs or a goal's
// backlog skips the Inbox, then Tags, then a description, in which Enter makes a new line and ⌘Enter saves, then
// attachments, which upload once the task is saved. Tags typed in the line, and the Saves as line under it, are tags.tsx's.
// On its own it can make something else: Make it a…, or ⌥Enter from any field, lists a task in a project, a project, a
// practice and a goal (make.tsx). Choosing one saves nothing: it says what was chosen in the button's place and on the
// save button, a kind has its own fields in place of a task's, and Esc or Back goes back to Capture as it was. Enter then
// saves it, and Undo takes it away and opens Capture as it was just before. Typing with the list open shuts it and goes on
// in the name. For half a second after the popup or a list changes, a tap or a click on what has just come does nothing,
// and neither does a key still held down.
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
// On its own, it opens with no day and no time, as the task popup does: Add day shows Day under Time estimate, and once
// a day is chosen Add time shows Time, on Set time, its Starts at empty until filled, with Clear day taking both away and
// Clear time the time. A day alone saves with the task. Add deadline shows Deadline, a day of its own that goes with any
// of these, or with none, since it says only when the task must be done by. With a start,
// Add end time shows Ends at, where Time estimate ends it, and typing an end sets Time estimate; a line says when the
// block will be and what it overlaps, and Save places it as a hold's does, with Undo. Time can instead be a Time range,
// which saves a range on the day and no block. An emptied Starts at, or a range with neither end, is the day alone. A day and time, a deadline (by Friday) or a time range (between 3 and 5, after 2pm) found in
// the name is only ever offered, and fills them once taken. While Day shows, the list of tasks you have is closed: the
// row is for the new task, and picking another would drop its day. Add task on a day's list opens it on that day, as Add
// day would once the day is chosen.
// On phone it's a sheet, which a drag down from its top closes, as a tap outside it does.
// What's typed stays on the device until it's saved or Cancel clears it: a tap outside, a drag down, the × and Esc close
// Capture and keep the name, the details, the links taken and what Make it a… chose, and the next Capture opens with them.
// Photos and files picked are kept the same way while the app is open (heldFiles.ts).

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, FocusEvent, FormEvent, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { protocol } from '@multiscale/config';
import { addToBacklog, backlogTitle, isBacklog } from '../../../core/backlog';
import { placeBlock } from '../../../core/blocks';
import { captureWhen, fieldTime, findWhen, firstOverlap, lengthTo, nextFreeStart, timeField } from '../../../core/captureSlot';
import type { FoundWhen, WhenFields } from '../../../core/captureSlot';
import { captureTitle, MAX_TITLE } from '../../../core/captureTitle';
import { addressKey, findLinks, fingerprint, MAX_ANSWERED, tidyTitle } from '../../../core/linkOffers';
import type { FoundLink } from '../../../core/linkOffers';
import { addWeeks, formatMinutes, formatTimeOfDay, isDay, localMinutes, nowInstant, thisWeek, weekStart } from '../../../core/dates';
import { perf } from '../../../core/perf';
import { validateBetween } from '../../../core/dayList';
import type { Between } from '../../../core/dayList';
import { whenSet } from '../../../core/schedule';
import type { Plan } from '../../../core/schedule';
import { newProjectEnd, NO_ESTIMATE_MIN } from '../../../core/plan';
import type { PlanChange, RecordWrite } from '../../../core/plan';
import { inboxCount } from '../../../core/queries';
import { withFiles } from '../../../core/files';
import { dueBlockId, getSettings, listRecords, newId, setWeekPick } from '../../../core/records';
import { DRAWN_DAY, GRID, slotInstants, weekContext } from '../../../core/slots';
import type { Slot, WorkKind } from '../../../core/slots';
import { addHome } from '../../../core/tasks';
import type { Home } from '../../../core/tasks';
import type { Fields, LocalDate, Minutes } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { plural } from '../../../core/words';
import { useDrawNow } from '../../app/drawNow';
import { handOn, useFileDrop } from '../../app/FileDrop';
import type { Dropped } from '../../app/FileDrop';
import { addAgain, fromCapture, holdInCapture, holdOnlyInCapture } from '../../app/heldFiles';
import type { KeptFile } from '../../app/heldFiles';
import { useOptionalNav } from '../../app/nav';
import type { Nav } from '../../app/nav';
import type { Layout, ScreenProps } from '../../app/registry';
import { useLargeText } from '../../app/largeText';
import { useApp, useMutation, useQuery, useStickyState, useToday } from '../../app/store';
import type { BlockKind } from '../../components/blocks/describe';
import { DraftAttachments, keepBytes, MAX_PER_TASK, recordOf, useCanAttach } from '../../components/attachments/Attachments';
import { dayWord } from '../../components/blocks/describe';
import type { NewAttachment } from '../../components/attachments/Attachments';
import { keepFocus, LinkOffer } from '../../components/attachments/LinkOffer';
import { PlaceField } from '../../components/editors/PlaceField';
import { PlacePicker } from '../../components/editors/PlacePicker';
import { DayField } from '../../components/DayField';
import { EstimateSlider } from '../../components/EstimateSlider';
import { WeekPills } from '../../components/ds/WeekPills';
import type { WeekChoice } from '../../components/ds/WeekPills';
import { NotesField } from '../../components/notes/NotesField';
// From draft rather than the folder's index, so the app's first chunk doesn't carry the one off form and row.
import { emptyDraft, oneOffFields } from '../../components/oneoff/draft';
import { Sheet } from '../../components/Sheet';
import { keyText, Menu } from '../../components/Menu';
import { useFromKeys, useToast } from '../../components/Toast';
import type { ToastStep } from '../../components/Toast';
import { useDialogFocus } from '../../components/useDialogFocus';
import { useProjectWhens } from '../../components/useProjectWhens';
import { addedToWeek } from '../../components/week/ownAdd';
import './capture.css';
import { Button } from '../../components/ds/Button';
import { AddDeadline, DeadlineField } from '../../components/DeadlineField';
import { TimeFields } from '../../components/TimeFields';
import type { TimeChoice } from '../../components/TimeFields';
import { Icon } from '../../components/ds/Icon';
import { Fold } from '../../components/ds/Fold';
import { kindName, makeDates, makeEntries, MakeFieldset, MakeSheet, madeWords, NAME_IT, noFields, PLACE, toMake } from './make';
import type { MakeFields, MakeKind } from './make';
import { allPlaces, BACKLOG, ONE_OFFS, placeKey, projectPlaces, readPlace } from './places';
import { CaptureLine, useCaptureTags } from './tags';
import type { ExtraTags } from './tags';
import { useOwnFinder, useTaskSearch } from './TaskSearch';

/** How long desktop shows what it saved before it fades and closes. */
const SAVED_MS = 700;
const FADE_MS = 120;
/** How long the day and time rest before a screen reader hears the line, so a wheel turning isn't read at each step. */
const SAY_WHEN_MS = 600;
/** How long after the popup or a list changes a tap or a click on what has just come does nothing. */
const SETTLE_MS = 500;
/** How long a screen reader has to hear that typing shut the list. */
const SHUT_MS = 2000;

// The capture KPIs (docs/performance.md), each from its key's own timestamp: Enter to saved, and a key to its character
// drawn. Open ends when the field takes focus; Shell starts it, and the iPhone's Control Center button its own
// (platform/capacitor.ts).
function startKey(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter') perf.start('capture.save', e.timeStamp);
  else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) perf.start('capture.key', e.timeStamp);
}
const opened = () => {
  perf.stopAfterPaint('capture.open');
  perf.stopAfterPaint('capture.control');
};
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
  hint?: string | undefined;
  /** A hint that only informs, drawn quieter than Fits. */
  quiet?: boolean | undefined;
  /** Why it can't go here, so it's greyed: "Already on Monday, 7am". */
  off?: string | undefined;
}

/** What Capture offers besides a new task: the tasks you have, and taking one instead. */
export interface TaskFinder {
  /** Reads what it searches. Called at the first pause once the field has drawn. */
  start?(): void;
  /** The tasks that match what's typed, in groups under their headings, in order. Another function only once they change. */
  find(typed: string): { label: string; tasks: readonly FoundTask[] }[];
  /**
   * Takes the task instead of a new one, which closes Capture: a calendar's puts it in the time, asking first if it
   * lands on a block, and Capture's own opens its popup. Resolves to whether it did; if not, Capture comes back.
   */
  pick(key: string): Promise<boolean>;
}

/** The row's Time: none until Add time, then a set time, whose start places a block, or a time range. */
type TimeKind = 'none' | TimeChoice;

/**
 * Capture's own Day, Time, Starts at and a time range's two ends, as the fields hold them, and why the last change moved
 * them.
 */
type RowFields = WhenFields & { kind: TimeKind; from: string; to: string; note?: string | undefined };

/** A day with no time, or '' for one still to be chosen. */
const dayAloneOn = (date: LocalDate): RowFields => ({ date, at: '', kind: 'none', from: '', to: '' });

/** Starts at emptied, or a range with neither end: the day alone. */
const emptied = (f: RowFields) => (f.kind === 'at' && fieldTime(f.at) === null) || (f.kind === 'between' && fieldTime(f.from) === null && fieldTime(f.to) === null);

/** "between 3pm and 5pm", "after 3pm" or "before 5pm". */
function betweenWords(b: Between): string {
  if (b.from != null && b.to != null) return `between ${formatTimeOfDay(b.from)} and ${formatTimeOfDay(b.to)}`;
  return b.from != null ? `after ${formatTimeOfDay(b.from)}` : `before ${formatTimeOfDay(b.to!)}`;
}

/**
 * The new task's fields. A one off placed at a time also takes its day as its date and its start as its time of day, which
 * set times keep. A day alone, or a range on it, is its plan wherever it goes, and its deadline goes with any of them.
 */
function fieldsFor(title: string, where: string, milestone: string | null, est: Minutes, notes: string, today: LocalDate, at: Slot | undefined, day: Plan | null, due: LocalDate | null): Fields<'task'> {
  const described = notes.trim() ? { notes } : {};
  const plan = at && where === ONE_OFFS ? { from: at.date, to: null, time: at.start, between: null } : at ? null : day;
  const when = plan || due ? whenSet(null, plan, due) : {};
  if (where === ONE_OFFS) return { ...oneOffFields({ ...emptyDraft(today), title, estimate: est }, today), ...when, ...described };
  if (where) return { kind: 'project', project_id: where, milestone_id: milestone || null, title, estimate_min: est || null, ...when, ...described };
  return { kind: 'inbox', title, estimate_min: est || null, ...when, ...described };
}

/** Capture on its own: picking a task you have opens it in Capture's place. */
export default function Screen(props: ScreenProps) {
  const { db } = useApp();
  const phone = props.layout === 'phone';
  // On phone Capture covers the page, which reads and draws the task just saved for longer than it takes to open Capture
  // for the next one. That held up its keys and its save, so the page catches up once Capture closes.
  useEffect(() => (phone ? db.hold() : undefined), [db, phone]);
  const { id, day, from, words, list } = props.params;
  // Opened again over itself, as by Undo or the Mac's one line window, it starts afresh on what it's given.
  return <Capture key={id ?? ''} layout={props.layout} close={props.close} finder={useOwnFinder()} day={day} untagged={from === 'outside'} opened={id} words={words} list={!!list} />;
}

/** What Capture keeps on the device between opens, until it's saved or cancelled. */
interface Kept {
  text: string;
  notes: string;
  where: string;
  milestone: string | null;
  links: { found: FoundLink; taken?: { was: string; now: string } }[];
  /** What Make it a… chose, and a kind's fields. Kept by no app from before them. */
  step?: Step | null;
  making?: MakeFields;
  /** Its links, photos and files, which stay with its words. */
  files?: KeptFile[];
  /** What was kept when Undo or the Mac's one line window opened Capture with other words, which comes back after them. */
  before?: Kept;
}
/** Every file a draft keeps, those put aside under it too. */
const filesIn = (draft: Kept | null | undefined): KeptFile[] => (draft ? [...(Array.isArray(draft.files) ? draft.files : []), ...filesIn(draft.before)] : []);

/** What Make it a… chose: a kind, or null for a task in a project, with the place Back puts back. */
interface Step {
  kind: MakeKind | null;
  before: Place;
}
interface Place {
  where: string;
  milestone: string | null;
  week: WeekChoice;
}

/** All of Capture as it was when it saved what Make it a… chose, with what isn't kept on the device. */
interface Whole extends Kept {
  details: boolean;
  estimate: Minutes;
  rowSetTime: boolean;
  sched: RowFields | null;
  due: string | null;
  taken: Taken;
  timeDismissed: string | null;
  week: WeekChoice;
  drafts: NewAttachment[];
  tags: ExtraTags;
}
interface TakenWords {
  was: string;
  now: string;
  words: string;
}
type Taken = { [K in 'when' | 'due']?: TakenWords | undefined };
/** A name with words taken from it back in: in their place if it's as it was left, or after it once added to. */
const withWords = (name: string, { was, now, words }: TakenWords) => (name === now ? was : `${name.trimEnd()} ${words}`);

/** The last of those that Undo took back, for the Capture it opens, by the id it opens it with. In memory, for its files. */
let undone: { id: string; was: Whole } | null = null;
let opens = 0;
/** For the undo history, which holds up to 50 of these: made out here, so each holds `was` and nothing else of its Capture. */
const reopen = (nav: Nav | null, was: Whole) => () => {
  undone = { id: `undo${++opens}`, was };
  nav?.openOverlay('capture', { id: undone.id });
};

/**
 * `day` is the day it opens on, as from Add task on a day's list, which is still there to take focus back. `untagged` is
 * for one opened from outside the app, as by the Capture control, which never takes the tag filter's tags.
 */
export function Capture(props: {
  layout: Layout;
  close(): void;
  slot?: CaptureSlot | undefined;
  finder?: TaskFinder | undefined;
  day?: LocalDate | undefined;
  untagged?: boolean | undefined;
  /** Set when something other than its button opened it: Undo, or the Mac's one line window, with that window's words. */
  opened?: string | undefined;
  words?: string | undefined;
  /** Opens with Make it a…'s list open. */
  list?: boolean | undefined;
}) {
  const { layout, slot } = props;
  // While a file picked is being read, or what it saves being kept, only Cancel closes it, as the file would go with it.
  // Anything else says so, and it closes once what was being read is in. Each by its name.
  const reading = useRef(new Map<Promise<boolean>, string>());
  const filing = useRef('');
  const closing = useRef(false);
  const closeNow = props.close;
  const close = useCallback(() => {
    const [read] = reading.current.values();
    if (!filing.current && !read) return closeNow();
    closing.current = !filing.current;
    tell.current(filing.current ? `Still saving ${filing.current}.` : `Still adding ${read}.`);
  }, [closeNow]);
  const nav = useOptionalNav();
  const today = useToday();
  const toast = useToast();
  const tell = useRef(toast.show);
  tell.current = toast.show;
  const { platform, clock } = useApp();
  const allProjects = useQuery((sql) => listRecords(sql, 'project'), []).data;
  const allGoals = useQuery((sql) => listRecords(sql, 'objective'), []).data;
  const projects = allProjects?.filter((p) => p.state === 'active' && !isBacklog(p)) ?? [];
  const goals = allGoals?.filter((g) => g.state !== 'archived') ?? [];
  // shortcut: the estimate and the day and time aren't kept, and a photo's or file's bytes only until the page loads again
  // (heldFiles.ts), when Capture says which to add again; keep them too if people miss them.
  const [kept, setKept] = useStickyState<Kept | null>('captureDraft', null);
  const [{ was, aside, files: filesWere, missing: missingWere }] = useState((): { was: (Kept & Partial<Whole>) | null; aside: Kept | null } & ReturnType<typeof fromCapture> => {
    const back = undone && undone.id === props.opened ? undone.was : null;
    if (back) return { was: back, aside: kept, files: back.drafts, missing: [] };
    if (props.words) return { was: { text: props.words, notes: '', where: '', milestone: null, links: [] }, aside: kept, files: [], missing: [] };
    return { was: kept, aside: kept?.before ?? null, ...fromCapture(kept?.files) };
  });
  const [text, setText] = useState(was?.text ?? '');
  const finder = slot ? slot.finder : props.finder;
  // While the finder places a task, which may first ask about a block it lands on, Capture stands aside.
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (was?.text) slot?.onName?.(was.text);
  }, []);
  const type = (value: string) => {
    setText(value);
    setNotice('');
    if (makeError === NAME_IT) setMakeError('');
    search.light(0);
    slot?.onName?.(value);
    perf.stopAfterPaint('capture.key');
  };
  // A task on a time held on the calendar, or for a day from its list, is a task on that day, so it's never anything else.
  const canMake = !slot && !props.day;
  const [step, setStep] = useState<Step | null>((canMake && was?.step) || null);
  const making = step?.kind ?? null;
  const [fields, setFields] = useState<MakeFields>(was?.making ?? noFields);
  const [makeError, setMakeError] = useState('');
  // Make it a…'s list, or the projects, and where on the screen it hangs from.
  const [makeList, setMakeList] = useState<'kinds' | 'projects' | null>(null);
  const [listAt, setListAt] = useState({ x: 0, y: 0 });
  // Send to's place opens the details, but one Make it a… chose is said in its own button.
  // So do files that come back, which would go with the next task unseen.
  const [details, setDetails] = useState(filesWere.length + missingWere.length > 0 || (was?.details ?? !!(was?.notes || (was?.where && !was.step))));
  const whens = useProjectWhens(details || makeList === 'projects');
  const [where, setWhere] = useState(was?.where ?? '');
  const [milestone, setMilestone] = useState<string | null>(was?.milestone ?? null);
  // What was kept may name a project or a goal that has gone since: then it's the Inbox.
  const gone = !!allProjects && !!allGoals && !!where && where !== ONE_OFFS && !projects.some((p) => p.id === where) && !goals.some((g) => BACKLOG + g.id === where);
  useEffect(() => {
    if (!gone) return;
    setWhere('');
    setMilestone(null);
    if (!making) setStep(null);
  }, [gone]);
  // Once Send to is a project or One offs, the task can go in this week or next too. An Inbox item gets its week when
  // it's processed, a backlog task waits for its project, and one captured into a time on the calendar has its time.
  const [week, setWeek] = useState<WeekChoice>(was?.week ?? null);
  // Every open milestone, soonest due first, read once there's a list to show them in or one is chosen.
  const milestonesOn = details || !!makeList || !!milestone;
  const openMilestones = useQuery(
    async (sql) =>
      milestonesOn
        ? (await listRecords(sql, 'milestone'))
            .filter((m) => !m.met_at && !m.dropped_at)
            .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title))
        : null,
    [milestonesOn],
  ).data;
  const milestones = openMilestones ?? [];
  const [estimate, setEstimate] = useState<Minutes>(was?.estimate ?? 0);
  // Its own day and time, as the row's fields hold them, and why the last change moved them; null until Add day, as each
  // time Capture opens but for a day.
  const [sched, setSched] = useState<RowFields | null>(was?.sched ?? (props.day ? dayAloneOn(props.day) : null));
  // One with a day has its week from it.
  const weekable = !slot && !sched?.date && (where === ONE_OFFS || (!!where && !where.startsWith(BACKLOG)));
  const chosenWeek = weekable ? week : null;
  // Its deadline, apart from all of those: '' once Add deadline shows it, null until then.
  const [due, setDue] = useState<string | null>(was?.due ?? null);
  // What Time comes to: an emptied Starts at, or a range with neither end, is no time, the day alone.
  const timeKind: TimeKind | null = sched && (emptied(sched) ? 'none' : sched.kind);
  // Add time turned No estimate into the length a task with none is given, which taking the time away gives back,
  // unless Time has moved since.
  const [rowSetTime, setRowSetTime] = useState(was?.rowSetTime ?? false);
  // A day and time, or a deadline, taken from the name: the name as typed, the name without those words, and the words,
  // which Clear day or Clear deadline puts back.
  const [taken, setTaken] = useState<Taken>(was?.taken ?? {});
  // What a screen reader hears of a change to the name it didn't type: a day and time taken out, or put back.
  const [notice, setNotice] = useState('');
  // With a time, Time estimate is the block's length, which the calendar keeps, never under a quarter hour; so it is with
  // Starts at, so the line and the slider never disagree.
  const est = slot ? slot.slot.end - slot.slot.start : estimate;
  const setTime = (minutes: Minutes) => {
    if (slot) return slot.onLength(Math.max(GRID, minutes));
    setRowSetTime(false);
    setEstimate(timeKind === 'at' ? Math.max(GRID, minutes) : minutes);
    if (sched) say(SAY_WHEN_MS);
  };
  const [notes, setNotes] = useState(was?.notes ?? '');
  /** Opened with files, they come first, in view on a phone too, and stay there, as in a task's popup. */
  const [filesFirst] = useState(filesWere.length + missingWere.length > 0);
  const [drafts, setDrafts] = useState(filesWere);
  const [saving, setSaving] = useState(false);
  // Files let go over the window open the details, which add them.
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const attaches = useCanAttach();
  // Those only said to be missing, until they're picked again or dismissed.
  const [missing, setMissing] = useState(missingWere);
  // As they are now, for a save that waited for one: what it began with was drawn before.
  const draftsNow = useRef(drafts);
  const putDrafts = (change: (all: readonly NewAttachment[]) => NewAttachment[]) => {
    if (cancelled.current) return;
    const next = (draftsNow.current = change(draftsNow.current));
    setDrafts(next);
    setMissing((all) => all.filter((m) => !next.some((a) => a.kind !== 'link' && m.kind !== 'link' && a.sha256 === m.sha256)));
  };
  // Web addresses in the name or description, offered as links one at a time, each taken or dismissed here: one taken
  // has the name as it was and as the site's name left it. Saved with the task, the links taken and every one answered.
  const [links, setLinks] = useState<Kept['links']>(was?.links ?? []);
  // The field typed in last, while it has focus, where an address at the end may still be being typed. A paste ends it.
  const [typing, setTyping] = useState<'title' | 'notes' | null>(null);
  const pasted = useRef(false);
  const typedIn = (field: 'title' | 'notes') => {
    setTyping(pasted.current ? null : field);
    pasted.current = false;
  };
  // Kept as it changes, so however Capture closes, even with the app, nothing typed is lost. Only Cancel, a save and a task
  // picked in its place let it go.
  // A Capture for a day, which has no choice, leaves the one kept as it was; and a day, time or deadline taken from the name,
  // which isn't kept, goes back into it as words.
  const keeping: Kept = { text, notes, where, milestone, links, step: canMake ? step : (was?.step ?? null), making: fields };
  const whole = text.trim() && [taken.due, taken.when].reduce((name, words) => (words ? withWords(name, words) : name), text);
  const keep = (draft: Kept | null) => {
    setKept(draft);
    holdOnlyInCapture(filesIn(draft));
  };
  useEffect(() => {
    const files = [...holdInCapture(drafts), ...missing];
    if (whole || notes.trim() || files.length) keep({ ...keeping, text: whole, ...(files.length ? { files } : {}), ...(aside ? { before: aside } : {}) });
    else if (kept !== aside) keep(aside);
  }, [whole, notes, where, milestone, links, step, fields, drafts, missing]);
  // After the files just read are in the draft, above.
  const [readIn, setReadIn] = useState(false);
  useEffect(() => {
    if (readIn) closeNow();
  }, [readIn, closeNow]);
  const onReading = (name: string, added: Promise<boolean>) => {
    reading.current.set(added, name);
    void added.then((done) => {
      reading.current.delete(added);
      // Something else took Capture's place meanwhile, so there's nowhere for it to go.
      if (done && closed.current && !cancelled.current) return tell.current(addAgain(name));
      // One that couldn't be added says why, here.
      if (!done) closing.current = false;
      if (closing.current && !reading.current.size) setReadIn(true);
    });
  };
  /** Saved, cancelled, or a task picked in its place: what was put aside for it is what's kept. */
  const letGo = () => keep(aside);
  // Closes it whatever is under way, as the files it saves may never be kept: then nothing is saved.
  const cancelled = useRef(false);
  const cancel = () => {
    cancelled.current = true;
    letGo();
    closeNow();
  };
  const nameRef = useRef<HTMLInputElement>(null);
  const linkRef = useRef<HTMLButtonElement>(null);
  // Set by Remove, for the offer back in its place to take focus once drawn.
  const toOffer = useRef(false);
  useLayoutEffect(() => {
    if (toOffer.current && linkRef.current) {
      toOffer.current = false;
      linkRef.current.focus();
    }
  });
  // A day and time in the name dismissed, by its words, while the name holds them.
  const [timeDismissed, setTimeDismissed] = useState<string | null>(was?.timeDismissed ?? null);
  const form = useRef<HTMLFormElement>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const takeDrop = (dropped: Dropped) => {
    const { dropped: handed, added } = handOn(dropped);
    if (added) onReading(dropped.files[0]!.name, added);
    setDetails(true);
    setDropped(handed);
  };
  useFileDrop({ on: 'task', at: form, take: attaches && !making && !saved && !saving && drafts.length < MAX_PER_TASK ? takeDrop : null });
  const [fade, setFade] = useState(false);
  // On desktop the app's toast says it again with Undo as Capture closes, so the two never show at once. Closed sooner,
  // it says so then, or as soon as it's saved when Esc came while Enter's save was still on its way.
  const unsaid = useRef<{ message: string; step: ToastStep } | null>(null);
  const closed = useRef(false);
  const sayUnsaid = useRef<() => void>(() => undefined);
  sayUnsaid.current = () => {
    const said = unsaid.current;
    unsaid.current = null;
    if (said) toast.show(said.message, { step: said.step });
  };
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      sayUnsaid.current();
    };
  }, []);
  // Pressed with Capture already open, it opened nothing to time.
  useEffect(() => () => perf.cancel('capture.control'), []);
  const ids = { field: useId(), where: useId(), when: useId(), overlap: useId(), note: useId(), left: useId(), nameless: useId() };
  const save = useMutation(async (w, fields: Fields<'task'>, drafts: readonly (readonly [string, NewAttachment])[], at: Slot | undefined, into: WeekChoice) => {
    const goal = where.startsWith(BACKLOG) ? where.slice(BACKLOG.length) : null;
    const task = goal ? await addToBacklog(w, goal, fields, clock) : await w.create('task', fields);
    for (const [id, a] of drafts) await w.create('attachment', { task_id: task, ...recordOf(a) }, id);
    // A one off's block for its day goes under the id set times use, so they never place a second.
    const placed = at ? await placeBlock(w, task, slotInstants(at, clock.zone()), clock, fields.kind === 'one_off' ? dueBlockId(task, at.date) : undefined) : null;
    // Next week is the same pick, dated a week later. With no estimate it counts as Process counts it: an hour in a
    // project, half an hour in One offs.
    const pickWeek = into && addWeeks(thisWeek(clock), into === 'next' ? 1 : 0);
    if (pickWeek) await setWeekPick(w, pickWeek, task, fields.estimate_min || (fields.kind === 'project' ? 60 : 30));
    // Undo takes away what this made: the block, the attachments and the task.
    const gone = { deleted_at: nowInstant(clock) };
    const undo: PlanChange = {
      writes: [
        ...(placed?.writes ?? []),
        ...drafts.map(([id]): RecordWrite => ({ type: 'attachment', id, fields: gone })),
        { type: 'task', id: task, fields: gone },
      ],
    };
    return { waiting: await inboxCount(w.sql), task, undo: await recorded(w.sql, undo) };
  });
  const make = useMutation(async (w, chosen: Home) => {
    // Enter can come before the settings are read below, so the stretch's end is read again here.
    const home = chosen.kind === 'project' && !fields.end ? { ...chosen, end: newProjectEnd(await getSettings(w.sql), today) } : chosen;
    const { made, reverse } = await addHome(w, home, clock);
    return { home, made, undo: await recorded(w.sql, reverse) };
  });
  // From the list on, so a project's dates are there as it's chosen.
  const datesOn = !!makeList || making === 'project';
  const settings = useQuery((sql) => (datesOn ? getSettings(sql) : Promise.resolve(undefined)), [datesOn]).data;
  const dates = makeDates(fields, today, newProjectEnd(settings, today));

  const ms = milestones.find((m) => m.id === milestone)?.title;
  const placeName = (of: Pick<Place, 'where' | 'milestone'>) => {
    const project = projects.find((p) => p.id === of.where)?.title;
    const goal = goals.find((g) => `${BACKLOG}${g.id}` === of.where)?.title;
    const under = milestones.find((m) => m.id === of.milestone)?.title;
    return of.where === ONE_OFFS ? 'One offs' : goal ? backlogTitle(goal) : project ? (under ? `${project}, ${under}` : project) : 'Inbox';
  };
  const place = placeName({ where, milestone });
  // Where it saves, with the week once one is chosen, since that's all that shows once the details are hidden.
  const savesTo = `${place}${chosenWeek ? `, ${chosenWeek} week` : ''}`;
  const phone = layout === 'phone';
  const big = useLargeText();
  // The tags typed in the line and picked besides, which the new task gets.
  const tagged = useCaptureTags({ text, type, phone, untagged: !!props.untagged, was: was?.tags });

  // The row's day and time: now, read each render, which Capture's day keeps fresh; the week of the day chosen, for what
  // it overlaps and the next free time; and what the fields place.
  const earliestNow = () => ({ date: today, minutes: localMinutes(clock.now(), clock.zone()) });
  const earliest = earliestNow();
  const kind: WorkKind = where === ONE_OFFS ? 'one_off' : 'project';
  const schedWeek = sched && isDay(sched.date) ? weekStart(sched.date) : null;
  // Tagged with its week, as the query keeps the last week's rows while the next one's are read: until they're in, no
  // clash is known, so neither focus nor the status line goes ahead without one.
  const weekRead = useQuery((sql, c) => (schedWeek ? weekContext(sql, schedWeek, c).then((r) => ({ week: schedWeek, ctx: r.ctx })) : Promise.resolve(null)), [schedWeek]);
  const weekCtx = weekRead.data?.week === schedWeek ? weekRead.data.ctx : null;
  const weekKnown = !schedWeek || !!weekCtx || !!weekRead.error;
  // Only Starts at places a block; with no start, the day alone, and a range on it, which has to end after it starts.
  const placing = (f: RowFields): WhenFields => (timeKind === 'at' ? f : { date: f.date, at: '' });
  const when = sched ? captureWhen(placing(sched), est, earliest) : null;
  const rowSlot = when?.slot ?? null;
  const clash = rowSlot && weekCtx ? firstOverlap(rowSlot, weekCtx) : undefined;
  const next = clash && rowSlot && weekCtx ? nextFreeStart(rowSlot, kind, { ...weekCtx, earliest }) : null;
  const between: Between | null = timeKind === 'between' && sched ? { from: fieldTime(sched.from), to: fieldTime(sched.to) } : null;
  const rangeError = between && validateBetween(between);
  const dueDate = due && isDay(due) ? due : null;
  const rowNote = rangeError || (when?.note ?? sched?.note);
  const planText = rowSlot
    ? `${dayWord(rowSlot.date, today)}, ${slotRange(rowSlot)}`
    : between && !rangeError && when?.date
      ? `${dayWord(when.date, today)}, ${betweenWords(between)}`
      : null;
  const whenText = planText ? `${planText}${dueDate ? `, due ${dueDay(dueDate, today)}` : ''}` : dueDate && `Due ${dueDay(dueDate, today)}`;
  const described = sched || dueDate ? [whenText && ids.when, clash && ids.overlap, rowNote && ids.note].filter(Boolean).join(' ') : '';
  // The phone's line, which takes focus, reads itself and then what it overlaps or why it moved.
  const lineDescribed = [clash && ids.overlap, rowNote && ids.note].filter(Boolean).join(' ');
  // A day and time in the name, offered while the row is closed, and only placed once taken. Read at each key, so the
  // offer shows as soon as it's typed; a screen reader hears it once typing pauses, through the task list's status line.
  // Not when it would leave only tags, as with nothing left.
  const inName = !slot && !saved && !making ? findWhen(text, earliest) : null;
  const free = inName && (inName.deadline ? due === null : !sched);
  const found = free && tagged.titleOf(inName.name) ? inName : null;
  const offered = found && found.words !== timeDismissed && offerWords(found, today);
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

  // Where focus goes once what it reads has drawn. After an offer is taken, or Next free time, it waits for the week to
  // be read, so what focus reads includes any clash: on desktop Starts at, ready for typing, or the name with no start, and
  // on phone the line, so VoiceOver reads it and no picker covers the sheet. After Add day or Add time, the field
  // it shows; after Clear day or Clear time, the Add button it brings back, so a keyboard carries on from there.
  const refs = {
    day: useRef<HTMLElement>(null),
    starts: useRef<HTMLInputElement>(null),
    addTime: useRef<HTMLButtonElement>(null),
    from: useRef<HTMLInputElement>(null),
    end: useRef<HTMLInputElement>(null),
  };
  const addDayRef = useRef<HTMLButtonElement>(null);
  const whenRef = useRef<HTMLParagraphElement>(null);
  const dueRef = useRef<HTMLElement>(null);
  const addDueRef = useRef<HTMLButtonElement>(null);
  const [focusTo, setFocusTo] = useState<'row' | 'taken' | 'day' | 'starts' | 'addTime' | 'addDay' | 'due' | 'addDue' | 'name' | null>(null);
  useEffect(() => {
    if (!focusTo || (focusTo === 'row' && !weekKnown)) return;
    // Filled in for them, a date field never takes focus on a phone, where iOS opens its calendar over the sheet for one and
    // the next tap, on Save, only closes that. The line does, or with none, as for a day alone, Add time.
    const row = phone ? (planText ? whenRef.current : refs.addTime.current) : (refs.starts.current ?? refs.from.current ?? refs.day.current);
    // An offer that came back with the name takes the Add buttons' place, so focus goes to the name.
    (({ row, taken: whenRef.current, day: refs.day.current, starts: refs.starts.current, addTime: refs.addTime.current, addDay: addDayRef.current, due: dueRef.current, addDue: addDueRef.current, name: nameRef.current })[focusTo] ?? nameRef.current)?.focus();
    setFocusTo(null);
  });

  // A start places a block, which takes a length, so No estimate becomes the length a task with none is given, and
  // taking the start away gives it back, unless Time has moved since.
  const toStartsAt = () => {
    if (est) return;
    setEstimate(NO_ESTIMATE_MIN);
    setRowSetTime(true);
  };
  const fromStartsAt = () => {
    if (rowSetTime) setEstimate(0);
    setRowSetTime(false);
  };
  /** From a day picked on desktop back to the name, where Enter saves, saying the day, which focus no longer does. */
  const toName = (said: string) => {
    setNotice(`${said}.`);
    nameRef.current?.focus();
  };
  const addDay = () => {
    setSched(dayAloneOn(''));
    sayIn.current = null;
    setWhenStatus('');
    setFocusTo('day');
  };
  const addTime = () => {
    if (!sched) return;
    toStartsAt();
    setSched({ ...sched, kind: 'at', at: '', from: '', to: '' });
    setFocusTo('starts');
  };
  const clearTime = () => {
    if (!sched) return;
    fromStartsAt();
    setSched({ ...sched, kind: 'none', at: '', from: '', to: '', note: undefined });
    say(0);
    setFocusTo('addTime');
  };
  const addDue = () => {
    setDue('');
    setFocusTo('due');
  };
  /** The words taken from the name go back. */
  const putBack = (which: 'when' | 'due') => {
    const [what, words] = [which === 'due' ? 'Deadline' : 'Day and time', taken[which]];
    const back = words && withWords(text, words);
    if (back) type(back);
    setNotice(back ? `${what} removed. Name changed to ${back}.` : `${what} removed.`);
    setTaken({ ...taken, [which]: undefined });
  };
  const clearDue = () => {
    setDue(null);
    putBack('due');
    say(0);
    setFocusTo('addDue');
  };
  /**
   * Fills the fields with what was found in the name, which comes out of it: Day, and Starts at when there's a time, a time
   * range on Time range, or a deadline on Deadline.
   */
  const takeWhen = (from: FoundWhen) => {
    setTaken({ ...taken, [from.deadline ? 'due' : 'when']: { was: text, now: from.name, words: from.words } });
    type(from.name);
    // On desktop a day's own button would open its calendar on Enter, so focus goes to the name, where Enter saves.
    const alone = from.start === null && !from.between;
    const inName = !phone && alone;
    // Said here unless focus goes to the line that says it: a day alone has none.
    setNotice(`${inName || (alone && !from.deadline) ? `${offerWords(from, today)} added. ` : ''}Name changed to ${from.name}.`);
    if (from.deadline) {
      setDue(from.date);
      return setFocusTo(inName ? 'name' : 'taken');
    }
    const timed = from.start !== null;
    if (timed) toStartsAt();
    const settled = captureWhen({ date: from.date, at: timed ? timeField(from.start!) : '' }, est || NO_ESTIMATE_MIN, earliestNow());
    const end = (m: number | null | undefined) => (m == null ? '' : timeField(m));
    const range = from.between ? { kind: 'between' as const, from: end(from.between.from), to: end(from.between.to) } : { kind: timed ? ('at' as const) : ('none' as const), from: '', to: '' };
    setSched({ date: settled.date, at: settled.at, ...range, note: settled.note });
    sayIn.current = null;
    setWhenStatus('');
    setFocusTo(inName ? 'name' : 'row');
  };
  const clearDay = () => {
    sayIn.current = null;
    setSched(null);
    fromStartsAt();
    putBack('when');
    setFocusTo('addDay');
  };
  /** As the fields are typed in or turned, the line follows; once a change settles, the fields show what gets placed. */
  const onRowInput = (fields: RowFields) => {
    setSched({ ...fields, note: undefined });
    say(SAY_WHEN_MS);
  };
  const onRowSettle = (fields: RowFields) => {
    const settled = captureWhen(fields.kind === 'at' ? fields : { date: fields.date, at: '' }, est, earliestNow());
    setSched({ ...fields, date: settled.date, ...(fields.kind === 'at' ? { at: settled.at } : {}), note: settled.note });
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
        !sched.from && !sched.to && start !== null ? { from: timeField(start), to: timeField(Math.min(start + (est || NO_ESTIMATE_MIN), DRAWN_DAY.to)) } : {};
      setSched({ ...sched, kind: choice, ...range, note: undefined });
    }
    say(SAY_WHEN_MS);
  };
  // Ends at: where the block ends, from its start and Time estimate, which an end typed sets, so the two never disagree.
  const rowEnd = timeKind === 'at' && rowSlot ? timeField(rowSlot.end) : '';
  const onEnd = (value: string) => {
    const length = lengthTo(rowSlot?.start ?? null, value);
    if (length !== null) setTime(length);
  };
  const toNextFree = () => {
    if (next === null || !sched) return;
    setSched({ ...sched, at: timeField(next), note: undefined });
    // Focus reads the new line, so the status line lets go of the clash rather than say it twice.
    sayIn.current = null;
    setWhenStatus('');
    setFocusTo('row');
  };

  useEffect(() => {
    if (!saved) return;
    const timers = [
      setTimeout(() => setFade(true), SAVED_MS),
      setTimeout(() => {
        sayUnsaid.current();
        close();
      }, SAVED_MS + FADE_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, [saved, close]);

  // Make it a…: its list, then what was chosen.
  const makeRef = useRef<HTMLButtonElement>(null);
  const fromKeys = useFromKeys();
  // When the popup or a list last changed: a second tap, meant for what was there, does nothing to what has just come.
  const changedAt = useRef(props.opened ? performance.now() : -SETTLE_MS);
  const early = () => !fromKeys.current && performance.now() - changedAt.current < SETTLE_MS;
  const settled = (run: () => void) => () => {
    if (!early()) run();
  };
  /** Draws a change now, then gives the name focus back, within the tap, so the phone's keyboard comes up with it. */
  const change = (draw: () => void) => {
    changedAt.current = performance.now();
    flushSync(draw);
    nameRef.current?.focus();
  };
  // Typing shut the list, which a screen reader hears with the name once it pauses.
  const [shut, setShut] = useState(false);
  useEffect(() => {
    if (!shut) return;
    const timer = setTimeout(() => setShut(false), SHUT_MS);
    return () => clearTimeout(timer);
  }, [shut, text]);
  const openList = () => {
    if (saved || (!canMake && !where)) return;
    const button = makeRef.current?.getBoundingClientRect();
    // Under the popup, so the name and the buttons stay in view.
    const under = (makeRef.current?.closest('.capsheet') ?? makeRef.current)?.getBoundingClientRect();
    setListAt({ x: button?.left ?? 0, y: (under?.bottom ?? 0) + 4 });
    changedAt.current = performance.now();
    setShut(false);
    setMakeList(canMake ? 'kinds' : 'projects');
  };
  useEffect(() => {
    if (props.list) openList();
  }, []);
  const closeList = settled(() => change(() => setMakeList(null)));
  const typeOn = (key: string) => {
    change(() => setMakeList(null));
    setShut(true);
    if (!document.execCommand?.('insertText', false, key)) type(text + key);
  };
  /** The week goes with the place it was chosen for. */
  const putPlace = (to: Place) => {
    setWhere(to.where);
    setMilestone(to.milestone);
    setWeek(to.week);
  };
  const keyPlace = (key: string): Place => {
    const [to, of] = readPlace(key);
    return { where: to, milestone: of, week: to === where ? week : null };
  };
  /** Chosen, it's a step from Capture as it was, whose place Back puts back. Choosing again stays one step from it. */
  const choose = (kind: MakeKind | null, to: Place) =>
    change(() => {
      setMakeList(null);
      setMakeError('');
      if (canMake) setStep({ kind, before: step?.before ?? { where, milestone, week } });
      putPlace(to);
      search.light(0);
    });
  const chooseKind = (id: string) => {
    if (early()) return;
    if (id !== PLACE) return choose(id as MakeKind, step?.before ?? { where, milestone, week });
    changedAt.current = performance.now();
    setMakeList('projects');
  };
  const back = () => {
    const stayed = document.activeElement === nameRef.current;
    change(() => {
      if (step) putPlace(step.before);
      setStep(null);
      setMakeError('');
      // Focus that never left the name doesn't read what it saves now.
      if (stayed && step) setNotice(`Capture to ${placeName(step.before)}.`);
    });
  };
  /** Undo takes it away and opens Capture as it was just before it saved, with the estimate, the days and the files too. */
  const sayMade = (message: string, made: Omit<ToastStep, 'after'>, files: readonly NewAttachment[] = draftsNow.current) => {
    const was: Whole = { ...keeping, details, estimate, rowSetTime, sched, due, taken, timeDismissed, week, drafts: [...files], tags: tagged.extra };
    toast.show(message, { step: { ...made, after: reopen(nav, was) }, focusUndo: true, stay: true });
  };
  const makeIt = async (kind: MakeKind, title: string) => {
    const home = toMake(kind, title, fields, dates, goals);
    if (typeof home === 'string') {
      setMakeError(home);
      return perf.cancel('capture.save');
    }
    const done = await make.run(home);
    if (!done) return perf.cancel('capture.save');
    letGo();
    sayMade(madeWords(done.home), { name: `Add ${kind}`, subject: { type: done.made.type, id: done.made.id }, ...done.undo });
    perf.stopAfterPaint('capture.save');
    close();
  };

  const saveIt = async () => {
    const title = captureTitle(tagged.title);
    if (saved || save.pending || make.pending) return;
    if (!title) {
      if (making) setMakeError(NAME_IT);
      return nameRef.current?.focus();
    }
    // What's still being read goes in too, and one that can't be says so first.
    while (reading.current.size) if (!(await Promise.all(reading.current.keys())).every(Boolean)) return perf.cancel('capture.save');
    if (cancelled.current) return;
    if (making) return makeIt(making, title);
    // A range that ends before it starts waits, the line under it saying why.
    if (rangeError) return void refs.end.current?.focus();
    // The row's time as the clock now has it, so a start the clock has passed while Capture was open moves on. With no
    // start, the day alone goes with the task, with the range on it.
    const own = sched ? captureWhen(placing(sched), est, earliestNow()) : null;
    const at = slot?.slot ?? own?.slot ?? undefined;
    const dayAlone = !at && own?.date ? own.date : null;
    const taken = links.flatMap((l): NewAttachment[] => (l.taken ? [{ kind: 'link', name: l.found.name, url: l.found.url }] : []));
    const answered = await Promise.all(links.map((l) => fingerprint(l.found.key)));
    const day = dayAlone ? { from: dayAlone, to: null, time: null, between } : null;
    // One kept from before may be done since.
    const into = openMilestones ? (ms ? milestone : null) : milestone;
    const task = { ...fieldsFor(title, where, into, est, notes, today, at, day, dueDate), ...tagged.fields };
    const files = draftsNow.current;
    const attached = [...files, ...taken].map((a) => [newId(clock), a] as const);
    const done = await withFiles(attached.map(([id]) => id), async () => {
      try {
        for (const [id, a] of attached) {
          filing.current = a.name;
          const why = await keepBytes(platform.files, id, a);
          if (cancelled.current) return undefined;
          if (!why) continue;
          toast.show(`${why} Try again.`);
          return undefined;
        }
      } finally {
        filing.current = '';
      }
      return save.run(answered.length ? { ...task, link_offers_answered: answered.slice(-MAX_ANSWERED) } : task, attached, at, chosenWeek);
    });
    if (done === undefined) return perf.cancel('capture.save');
    letGo();
    if (at) addedToWeek(weekStart(at.date));
    else if (chosenWeek) addedToWeek(addWeeks(thisWeek(clock), chosenWeek === 'next' ? 1 : 0));
    const { waiting, task: id, undo } = done;
    if (at || dayAlone || dueDate || step) {
      const word = dayAlone && dayWord(dayAlone, today);
      const planned = at
        ? `${at.date === today ? '' : `${dayWord(at.date, today)}, `}${slotRange(at)}`
        : dayAlone && `${word === 'Today' || word === 'Tomorrow' ? word.toLowerCase() : word}${between ? `, ${betweenWords(between)}` : ''}`;
      const said = [step ? `Added task ${title} to ${savesTo}` : `Saved to ${place}`, planned, dueDate && `due ${dueDay(dueDate, today)}`].filter(Boolean).join(', ');
      const message = step ? `${said}.` : said;
      const saving = { name: 'Save', subject: { type: 'task' as const, id }, ...undo };
      if (slot) toast.show(message, { step: saving });
      // The files are in this device's store now, so Undo needs only where.
      else if (step) sayMade(message, { ...saving, name: 'Add task' }, attached.slice(0, files.length).map(([kept, a]) => (a.kind === 'link' ? a : { ...a, bytes: kept })));
      else {
        // The control that saved goes with Capture, so focus moves to Undo, which holds the toast until the next tap,
        // and a screen reader hears what was placed, and beside what. Opened for a day, focus goes back to what opened it,
        // and the toast still stays for the next tap.
        const beside = at && weekCtx && firstOverlap(at, weekCtx)?.title;
        toast.show(message, { step: saving, focusUndo: !props.day, stay: !!props.day, spoken: beside ? `${title}, beside ${beside}.` : `${title}.` });
      }
      perf.stopAfterPaint('capture.save');
      close();
      return;
    }
    const message = where ? `Saved to ${savesTo}` : phone ? 'Saved to Inbox' : `Saved to Inbox, ${waiting} waiting`;
    const saving = { name: 'Save', subject: { type: 'task' as const, id }, ...undo };
    if (phone) {
      toast.show(message, { step: saving });
      close();
    } else {
      unsaid.current = { message, step: saving };
      if (closed.current) sayUnsaid.current();
      setText('');
      setNotes('');
      putDrafts(() => []);
      setMissing([]);
      setLinks([]);
      setTimeDismissed(null);
      setSched(null);
      setDue(null);
      setSaved(message);
    }
    perf.stopAfterPaint('capture.save');
  };

  // One save at a time: a second press while the files are being kept would save the task twice.
  const submitting = useRef(false);
  const drawNow = useDrawNow();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    // No other is picked while those there are are read and kept, as it would be left out.
    if (draftsNow.current.length || reading.current.size) setSaving(true);
    try {
      await saveIt();
    } finally {
      submitting.current = false;
      setSaving(false);
      // Left on the screen with its task saved, it would be saved again.
      drawNow();
    }
  };

  const places = { projects, milestones, goals, whens };
  const sendTo = details && (
    <PlaceField
      label="Send to"
      groups={allPlaces(places)}
      value={placeKey(where, milestone)}
      onChange={(key) => {
        putPlace(keyPlace(key));
        // Back on the Inbox by hand, there's nothing to go back from.
        if (!key) setStep(null);
      }}
      // The press that shuts its list, on the page around Capture, isn't one to close Capture too.
      onShut={() => (changedAt.current = performance.now())}
    />
  );
  const weekPills = weekable && <WeekPills className="stacked capweek" value={week} onChange={setWeek} />;
  // The search: the new task first, then the tasks you have that match, which details fold away, as they're only for a
  // new task. From a calendar it's there from the start; on its own, from when what's typed first matches until the
  // field is cleared. Matches are only found while the list can show.
  const typed = text.trim();
  const [listed, setListed] = useState(false);
  const newWords = where ? `New task in ${place}` : 'New Inbox task';
  const pick = async (key: string) => {
    if (!finder || picking) return;
    setPicking(true);
    if (await finder.pick(key)) letGo();
    else setPicking(false);
  };
  // The next address not yet answered here, once it's ended, while the task has room for another attachment.
  const answeredKeys = new Set([...links.map((l) => l.found.key), ...drafts.flatMap((d) => (d.kind === 'link' ? [addressKey(d.url)] : []))]);
  const roomForLink = drafts.length + links.filter((l) => l.taken).length < protocol.attachments.maxPerTask;
  const linkOffer = (!saved && !making && roomForLink && findLinks(text, notes, { title: typing === 'title', notes: typing === 'notes' }).find((f) => !answeredKeys.has(f.key))) || null;
  const search = useTaskSearch({
    finder,
    typed,
    // While the caret is in a tag word, the list is of tags, in place of the tasks found.
    active: !making && !details && !saved && !sched && due === null && !tagged.open,
    show: (total) => !!slot || (!!typed && (listed || total > 0)),
    busy: save.pending,
    newWords,
    // What Enter saves: the name, without the tags at its end.
    named: tagged.titleOf,
    onNew: () => form.current?.requestSubmit(),
    onPick: (key) => void pick(key),
    // After how many match, or what became a tag, a day and time or an address found in what's typed, as the lines under
    // the name offer them.
    said: (matched) =>
      [shut && `List closed. Name: ${text}.`, notice, making ? '' : [tagged.said || matched, offered && `${offered}? ${offerAction}.`, linkOffer && `${linkOffer.site}? Add this link.`].filter(Boolean).join('. ')]
        .filter(Boolean)
        .join(' '),
  });
  const listing = !!finder && !making && (!!slot || (!sched && due === null && !!typed && (listed || search.total > 0)));
  if (!slot && listing !== listed) setListed(listing);
  const listShown = search.shown || (tagged.open && !making);
  // With a time to follow, the line or the draft takes each step as the thumb moves.
  const slider = <EstimateSlider label="Time estimate" value={est} onChange={setTime} {...(slot || sched ? { onMove: setTime } : {})} />;
  // Under the name from the start, but in Add details on a draft, whose time already gives the length, and on phone
  // while a list is open, which needs the room above the keyboard.
  const [time, detailsTime] = slot || (phone && (listing || tagged.open)) ? [null, slider] : [slider, null];
  // On phone Add deadline goes there too, so the actions keep to one line and the list keeps room for a match.
  const dueInDetails = phone && listShown;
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
  const rowLines = (sched || due !== null) && (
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
  const planned = slot ? slot.slot.date : (rowSlot?.date ?? (when?.date || ''));
  const row = (sched || due !== null) && !saved && (
    <div className="capsched">
      {sched && (
        <ScheduleRow
          fields={sched}
          end={rowEnd}
          today={today}
          describedBy={described}
          refs={refs}
          onInput={onRowInput}
          onSettle={onRowSettle}
          onEnd={onEnd}
          onAddTime={addTime}
          onKind={onKind}
          onClearTime={clearTime}
          onClearDay={clearDay}
          onPick={toName}
        />
      )}
      {due !== null ? (
        <DeadlineField
          value={due}
          planned={planned}
          today={today}
          inputRef={dueRef}
          compact
          onChange={(value) => {
            setDue(value);
            say(SAY_WHEN_MS);
          }}
          onClear={clearDue}
          onPick={toName}
        />
      ) : (
        <AddDeadline buttonRef={addDueRef} onClick={addDue} />
      )}
    </div>
  );
  // Add day, beside Add details until Day shows in the row, whose Clear day brings it back. It waits while a day and
  // time found in the name is offered. Add deadline is beside it till either shows, and then in the row.
  const addDayButton = (className: string) =>
    !making &&
    !slot &&
    !sched &&
    !offered && (
      <button className={className} type="button" ref={addDayRef} onClick={addDay}>
        Add day
      </button>
    );
  const addDueButton = (className: string) =>
    !making &&
    !sched &&
    due === null &&
    !offered && (
      <button className={className} type="button" ref={addDueRef} onClick={addDue}>
        Add deadline
      </button>
    );
  // Typed on since the line was read, the name may no longer hold it: then the line is left to change.
  const takeOffer = () => {
    const now = findWhen(text, earliestNow());
    if (now) takeWhen(now);
  };
  const offer = offered && (
    <p className="capwhen capoffer">
      <Icon name={found?.between ? 'clock' : 'calendar'} size={16} />
      <span>
        <span>{`${offered}?`}</span>{' '}
        <button className="link" type="button" aria-label={`${offerAction}: ${offered}`} onClick={takeOffer} {...keepFocus}>
          {offerAction}
        </button>
      </span>
      <button
        className="offerx"
        type="button"
        aria-label={`Don't offer ${offered} again`}
        onClick={() => {
          setTimeDismissed(found!.words);
          nameRef.current?.focus();
        }}
        {...keepFocus}
      >
        <Icon name="close" size={16} />
      </button>
    </p>
  );
  // Taken, the site's name goes in place of the address as an edit of the field, so the field's own undo puts it back, and
  // focus and the caret stay in the name, keeping the phone's keyboard up.
  const takeLink = (link: FoundLink) => {
    const now = tidyTitle(text, link);
    const input = nameRef.current;
    input?.focus();
    setLinks((all) => [...all, { found: link, taken: { was: text, now } }]);
    const said = now !== text ? `Link added. Name: ${now}.` : 'Link added.';
    if (now === text || !input) return setNotice(said);
    const at = text.indexOf(link.inTitle!);
    const end = at + link.inTitle!.length;
    // The caret goes back where it was, as typing left it, moved with the text after the address.
    const caret = input.selectionEnd ?? text.length;
    const back = caret >= end ? caret - end + at + link.site.length : Math.min(caret, at);
    // After this click's updates, so React takes the field's new value as it takes typing, rather than putting the old
    // one back for a moment, which leaves the browser's undo unable to step back to the address.
    queueMicrotask(() => {
      input.setSelectionRange(at, end);
      if (!document.execCommand?.('insertText', false, link.site)) type(now);
      input.setSelectionRange(back, back);
      setNotice(said);
    });
  };
  // Remove brings the offer back, and the address too if the name is as the site's name left it.
  const removeLink = (entry: (typeof links)[number]) => {
    const back = entry.taken && text === entry.taken.now && entry.taken.was !== text ? entry.taken.was : null;
    if (back !== null) type(back);
    setLinks((all) => all.filter((l) => l !== entry));
    setNotice(back !== null ? `Link removed. Name: ${back}.` : 'Link removed.');
    toOffer.current = true;
  };
  const linkLines = (
    <>
      {links.flatMap((l) =>
        l.taken
          ? [
              <p key={l.found.key} className="linkoffer">
                <Icon name="link" size={16} />
                <span className="linkoffertext">
                  <span>
                    Link <span aria-hidden="true">·</span> {l.found.site}
                  </span>{' '}
                  <button className="link" type="button" aria-label={`Remove link: ${l.found.site}`} onClick={() => removeLink(l)}>
                    Remove
                  </button>
                </span>
              </p>,
            ]
          : [],
      )}
      {linkOffer && (
        <LinkOffer
          found={linkOffer}
          takeRef={linkRef}
          keepFocus
          onTake={() => takeLink(linkOffer)}
          onDismiss={() => {
            setLinks((all) => [...all, { found: linkOffer }]);
            nameRef.current?.focus();
          }}
        />
      )}
    </>
  );
  const description = (
    // Where an address typed at the end of the description waits until it's ended, pasted or left.
    <div className="capnotes" onPaste={() => (pasted.current = true)} onBlur={() => setTyping(null)}>
      <NotesField
        value={notes}
        onChange={(value) => {
          setNotes(value);
          typedIn('notes');
        }}
        onSubmit={() => {
          perf.start('capture.save');
          form.current?.requestSubmit();
        }}
      />
    </div>
  );
  const attachments = <DraftAttachments drafts={drafts} onChange={putDrafts} missing={missing} onDismiss={(file) => setMissing((all) => all.filter((m) => m !== file))} off={saving} onReading={onReading} dropped={dropped} onTaken={() => setDropped(null)} />;
  const onKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    // Held down, it's the Enter that chose what's here, not one to save it.
    if (event.key === 'Enter' && event.repeat) return event.preventDefault();
    if (making || (!tagged.onKeys(event) && !search.onKeys(event))) startKey(event);
  };
  const combo = making ? { autoComplete: 'off' } : (tagged.combo ?? search.combo);
  const list = (
    <>
      {!making && tagged.list}
      {search.list}
      {!saved && !making && tagged.saves}
    </>
  );
  // What was filled in for a task that a project, a practice or a goal has no place for. Back brings it back.
  const files = drafts.length + links.filter((l) => l.taken).length;
  const left =
    making &&
    [
      estimate && formatMinutes(estimate),
      when?.date && dayWord(when.date, today),
      dueDate && `due ${dueDay(dueDate, today)}`,
      ...tagged.tags.map((t) => `#${t}`),
      notes.trim() && 'description',
      files && plural(files, 'attachment'),
    ]
      .filter(Boolean)
      .join(', ');
  const nameless = makeError === NAME_IT;
  const kindFields = making && (making !== 'goal' || left || nameless) && (
    <div className="stack makefields">
      {nameless && (
        <div className="fielderr" id={ids.nameless} role="alert">
          {NAME_IT}
        </div>
      )}
      {making !== 'goal' && (
        <MakeFieldset
          key={making}
          kind={making}
          fields={fields}
          dates={dates}
          goals={goals}
          today={today}
          error={nameless ? '' : makeError}
          onDone={toName}
          onChange={(next) => {
            setFields(next);
            setMakeError('');
          }}
        />
      )}
      {left && (
        <p className="capwhen" id={ids.left}>
          {`Leaves out ${left}`}
        </p>
      )}
    </div>
  );
  /** The name's own words for a screen reader: what it saves, then what's left out. */
  const nameSays = [nameless && ids.nameless, left && ids.left].filter(Boolean).join(' ');
  const nameProps = { ...(making ? { 'aria-label': `Add ${making}, name` } : {}), ...(nameSays ? { 'aria-describedby': nameSays } : {}), ...(nameless ? { 'aria-invalid': true } : {}) };
  // Make it a…, or in its place what was chosen: a kind, or where Send to or it put the task.
  const chosen = making ? kindName(making) : where ? savesTo : null;
  const makeButton = (className: string) =>
    (canMake || chosen) && (
      <button
        key="make"
        className={`${className} capmake${chosen ? ' chosen' : ''}`}
        type="button"
        ref={makeRef}
        aria-label={chosen ? `${chosen}, change` : 'Make it a…, project, practice or goal'}
        aria-haspopup={phone || !canMake ? 'dialog' : 'menu'}
        aria-expanded={!!makeList}
        aria-keyshortcuts="Alt+Enter"
        onClick={openList}
      >
        <span>{chosen ?? 'Make it a…'}</span>
        {chosen && <Icon name="chevron-down" size={16} />}
        {!phone && (
          <kbd className="keycap" aria-hidden="true">
            {keyText('Alt+Enter').replace('⌥Enter', '⌥↵')}
          </kbd>
        )}
      </button>
    );
  // Opened before the projects are read, it has their row: waiting for them, the next keys would go to the name, and Enter
  // would save it to the Inbox.
  const entries = makeEntries(!allProjects || projects.length > 0);
  const makeLists = (
    <>
      {makeList === 'kinds' &&
        (phone ? (
          <MakeSheet entries={entries} onChoose={chooseKind} onClose={closeList} />
        ) : (
          <Menu label="Make it a" entries={entries} at={listAt} onChoose={chooseKind} onClose={closeList} onType={typeOn} />
        ))}
      {makeList === 'projects' && (
        <PlacePicker
          label="Task in a project"
          anchor={makeRef.current}
          at={listAt}
          groups={projectPlaces(places)}
          value={making || !where ? null : placeKey(where, milestone)}
          onChoose={(key) => {
            if (!early()) choose(null, keyPlace(key));
          }}
          onClose={closeList}
        />
      )}
    </>
  );
  const saveWords = making ? `Add ${making}` : where ? 'Add task' : 'Save to Inbox';
  // A second tap, meant for the row chosen, isn't one to save it.
  const saveClicked = (event: { preventDefault(): void }) => early() && event.preventDefault();
  /** ⌥Enter from any field opens the list, but not from a list drawn over it. */
  const onFormKeys = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && !makeList) openList();
  };
  const detailsToggle = (className: string) => (
    <button className={className} type="button" aria-expanded={details} onClick={() => setDetails(!details)}>
      {details ? 'Hide details' : 'Add details'}
    </button>
  );

  if (picking) return null;
  if (phone) {
    return (
      <>
        {/* Listing on its own, it may rise higher above the keyboard; a draft's sheet keeps clear of the draft above it. */}
        <Sheet label="Capture" ownTop onClose={settled(close)} onEscape={step ? back : close} {...(listShown && !slot ? { className: 'caplisting' } : {})}>
          <form ref={form} className={`stack capform${listShown ? ' listing' : ''}${big ? ' big' : ''}`} onSubmit={submit} onKeyDownCapture={onFormKeys}>
            {/* Its top, the grabber and the heading, drags the sheet down to close it. */}
            <div className="capgrab">
              <div className="capgrabber" aria-hidden="true" />
              <label className="strong" htmlFor={ids.field}>
                {making ? `Add ${making}` : `Capture to ${place}`}
              </label>
              <Button variant="icon" size="compact" icon="close" label="Close" type="button" onClick={close} />
            </div>
            {held}
            <CaptureLine
              tags={making ? { ...tagged.line, ...UNTAGGED } : tagged.line}
              id={ids.field}
              className="field"
              autoFocus
              maxLength={MAX_TITLE}
              value={text}
              placeholder="What's on your mind?"
              {...combo}
              {...nameProps}
              ref={nameRef}
              onFocus={opened}
              onKeyDown={onKeys}
              onPaste={() => (pasted.current = true)}
              onBlur={() => setTyping(null)}
              onChange={(e) => {
                type(e.target.value);
                typedIn('title');
              }}
            />
            {kindFields}
            {offer}
            {!making && linkLines}
            {list}
            {!making && time}
            {!making && row}
            {!making && rowLines}
            <div className="row caplinks">
              {!making && detailsToggle('link')}
              {addDayButton('link')}
              {!dueInDetails && addDueButton('link')}
              {!making && tagged.plusTag}
              {makeButton('link')}
            </div>
            <Fold open={details && !making} className="stack">
              {filesFirst && attachments}
              {detailsTime}
              {dueInDetails && addDueButton('link')}
              {sendTo}
              {weekPills}
              {tagged.field}
              {description}
              {!filesFirst && attachments}
            </Fold>
            {/* Cancel clears what was typed and closes it, and takes away a draft waiting on the calendar. Back only undoes
                what Make it a… chose. */}
            <div className="capbtns">
              <Button type="button" onClick={settled(step ? back : cancel)}>
                {step ? 'Back' : 'Cancel'}
              </Button>
              <Button variant="primary" type="submit" onPointerDown={saveTapped} onClick={saveClicked} aria-label={saveWords} {...(described ? { 'aria-describedby': described } : {})}>
                {/* At the largest text sizes the heading says the rest, so Cancel stays beside it and the list keeps its room. */}
                {big ? saveWords.split(' ')[0] : saveWords}
              </Button>
            </div>
          </form>
        </Sheet>
        {makeLists}
      </>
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
      // A press on the draft keeps Capture open, and the name field its focus; a press anywhere else closes it, keeping
      // what was typed.
      onMouseDown={(e) => (onDraft(e) || (e.target === e.currentTarget && early()) ? e.preventDefault() : e.target === e.currentTarget && close())}
    >
      <DesktopSheet fade={fade} onClose={step ? back : close} {...(slot?.anchor ? { anchor: slot.anchor } : {})}>
        <form ref={form} className="capform" onSubmit={submit} onKeyDownCapture={onFormKeys}>
          <CaptureLine
            tags={making ? { ...tagged.line, ...UNTAGGED } : tagged.line}
            className="capinput"
            autoFocus
            aria-label={`Capture to ${place}`}
            readOnly={!!saved}
            maxLength={MAX_TITLE}
            value={text}
            placeholder="Type a thought"
            {...combo}
            {...nameProps}
            ref={nameRef}
            onFocus={opened}
            onKeyDown={onKeys}
            onPaste={() => (pasted.current = true)}
            onBlur={() => setTyping(null)}
            onChange={(e) => {
              type(e.target.value);
              typedIn('title');
            }}
          />
          {kindFields}
          {held}
          {offer}
          {!making && linkLines}
          {list}
          {!making && (time || row) && (
            <div className="stack capbody">
              {time}
              {row}
            </div>
          )}
          {!making && rowLines}
          <Fold open={details && !saved && !making} className="capdetails">
            {filesFirst && attachments}
            {detailsTime}
            {sendTo}
            {weekPills}
            {tagged.field}
            {description}
            {!filesFirst && attachments}
          </Fold>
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
                <span className="row capacts">
                  {/* A place chosen is on the line over the others, and reached before them. */}
                  {!making && chosen && makeButton('capact')}
                  {!making && detailsToggle('capact')}
                  {addDayButton('capact')}
                  {addDueButton('capact')}
                  {(making || !chosen) && makeButton('capact')}
                </span>
                <span className="row capkeys">
                  <Button type="button" size="compact" onClick={settled(step ? back : cancel)}>
                    {step ? 'Back' : 'Cancel'}
                    {step && (
                      <kbd className="keycap" aria-hidden="true">
                        esc
                      </kbd>
                    )}
                  </Button>
                  <Button variant="primary" size="compact" type="submit" onPointerDown={saveTapped} onClick={saveClicked} {...(described ? { 'aria-describedby': described } : {})}>
                    {saveWords}
                    <kbd className="keycap" aria-hidden="true">
                      ↵
                    </kbd>
                  </Button>
                </span>
              </>
            )}
          </div>
        </form>
        {makeLists}
      </DesktopSheet>
    </div>
  );
  // From a calendar it's drawn at the layout's root, as a sheet is, so nothing on the page can hold it under the page.
  const root = slot ? document.querySelector<HTMLElement>('[data-layout]') : null;
  return root ? createPortal(desktop, root) : desktop;
}

/** A kind's name has no tags, so a #word in it lights nothing and keeps no key. */
const UNTAGGED = { fills: () => null, onKeyDownCapture: () => undefined, describedBy: undefined };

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
 * Day, with Clear day, then Add time once a day is chosen, or Time (TimeFields, as the task popup and One offs' add form
 * show it), each label above its field. Day is in words, and picked from a calendar. As the fields are typed in or turned, the line follows (onInput);
 * once a field is left, onSettle writes back what gets placed. Not on the browser's change: Chromium sends one for each
 * part of a date or time as it's typed, and writing back then would undo the part half typed. Ends at is the block's
 * end, from its start and Time estimate; a whole time typed in it sets Time estimate (onEnd).
 */
function ScheduleRow(props: {
  fields: RowFields;
  /** Ends at: the block's end, '' with no start. */
  end: string;
  today: LocalDate;
  describedBy: string;
  refs: {
    day: RefObject<HTMLElement | null>;
    starts: RefObject<HTMLInputElement | null>;
    addTime: RefObject<HTMLButtonElement | null>;
    from: RefObject<HTMLInputElement | null>;
    end: RefObject<HTMLInputElement | null>;
  };
  onInput(fields: RowFields): void;
  onSettle(fields: RowFields): void;
  onEnd(value: string): void;
  onAddTime(): void;
  onKind(kind: TimeKind): void;
  onClearTime(): void;
  onClearDay(): void;
  /** On desktop, once a day is picked. */
  onPick(said: string): void;
}) {
  const { fields, refs } = props;
  const described = props.describedBy ? { 'aria-describedby': props.describedBy } : {};
  const field = (name: 'at' | 'from' | 'to') => ({
    name,
    value: fields[name],
    ...described,
    onChange: (e: ChangeEvent<HTMLInputElement>) => props.onInput({ ...fields, [name]: e.target.value }),
    onBlur: (e: FocusEvent<HTMLInputElement>) => props.onSettle({ ...fields, [name]: e.target.value }),
  });
  return (
    <>
      <DayField
        label="Day"
        value={fields.date}
        today={props.today}
        min={props.today}
        fieldRef={refs.day}
        describedBy={props.describedBy}
        onChange={(date) => props.onInput({ ...fields, date })}
        onSettle={(date) => props.onSettle({ ...fields, date })}
        onPick={props.onPick}
      >
        <Button variant="icon" size="compact" icon="close" label="Clear day" type="button" onClick={props.onClearDay} />
      </DayField>
      {fields.kind === 'none'
        ? isDay(fields.date) && (
            <div className="whenadd">
              <Button variant="quiet" size="compact" type="button" icon="plus" ref={refs.addTime} onClick={props.onAddTime}>
                Add time
              </Button>
            </div>
          )
        : (
            <TimeFields
              kind={fields.kind}
              onKind={props.onKind}
              fields={{ start: { ...field('at'), ref: refs.starts }, from: { ...field('from'), ref: refs.from }, to: { ...field('to'), ref: refs.end } }}
              end={props.end}
              onEnd={props.onEnd}
              describedBy={props.describedBy}
              onClear={props.onClearTime}
              compact
            />
          )}
    </>
  );
}

function DesktopSheet(props: { fade: boolean; onClose(): void; anchor?(): DOMRect | undefined; children: ReactNode }) {
  const ref = useDialogFocus<HTMLDivElement>(props.onClose);
  // Beside the draft, on the side with room, its top level with the draft's. A draft too wide for either side, as on
  // Today's timeline, has it below, or above where there's no room below. Kept on screen, and placed again after each
  // render, and as it grows, since Add details unfolds over several frames with no render of its own.
  const place = () => {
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
  };
  const placed = useRef(place);
  useLayoutEffect(() => {
    placed.current = place;
    place();
  });
  useLayoutEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return;
    const sized = new ResizeObserver(() => placed.current());
    sized.observe(ref.current);
    return () => sized.disconnect();
  }, [ref]);
  return (
    <div ref={ref} className={`capsheet${props.fade ? ' fade' : ''}`} role="dialog" aria-modal="true" aria-label="Capture" tabIndex={-1}>
      {props.children}
    </div>
  );
}
