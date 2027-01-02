// Process: one Inbox item at a time, added to a project or One offs from one searchable field, whose list also holds a
// goal's backlog, a note and the new homes: a project, practice or goal. Every choice commits at once and keeps its exact reverse, so Undo can step back as
// far as you like, and a toast says what each did, with Undo. Once Process closes, each change it made and didn't undo
// joins the window's undo history, in order. The desktop card and the phone card differ: on phone the field sits low,
// in thumb reach, and its list opens in a sheet, as does the form for a new home.
//
// A goal's backlog takes an item too: B, or A goal's backlog in the list, swaps the picker for the goals on desktop, and
// opens a sheet of them on phone. With Later on this device, L or Later, after Mark done, sends it to One offs as Later,
// in the same way: its choices of when it comes back in place of the picker, or a sheet of them (Later.tsx). Not with a
// project in the picker. K, or Save as a note, asks where the note lives, Attach note to, in one search over
// goals, projects and practices with On its own first: in place of the picker on desktop, in a sheet on phone. The home
// picked there only chooses where the item goes, shown in the place field; the filled button, or Enter, saves the note.
//
// The place last added to carries to the next card, said and with Same as last to clear it, but never into a run's first
// card, and not at all in a person's first three runs: there the list opens on it instead, and says what each home is.
//
// Opened from the Inbox or a planning step's Inbox, it follows the tag filter: it walks only the items with the chosen tags, its slot in the top bar
// saying where it is, and after the last says what else waits, with Show all and keep going. Show all carries on through
// the whole Inbox from the item on the card, and other tags start the walk over the items that have them. The card's
// Tags change as they go, inside its Undo.
//
// params.planning is the week being planned, so Add to this week adds to that plan; params.item opens on one item.
// params.stretchStart and stretchEnd are the stretch being planned: its projects come first, and new projects end with it.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { flushSync } from 'react-dom';
import { addWeeks, formatDate, formatMinutes, formatTime, formatWeekRange, isDay, localDate, nowInstant, thisWeek } from '../../../core/dates';
import { backlogTitle, fileToBacklog } from '../../../core/backlog';
import { canWait, setLater } from '../../../core/later';
import { applyPlanChange, dueAfter, effectiveDue, msReached, sortedMilestones } from '../../../core/plan';
import type { PlanChange, RecordWrite, Stretch } from '../../../core/plan';
import { inputNow, perf } from '../../../core/perf';
import type { InboxRow } from '../../../core/queries';
import { makeExample, sparingExample, unmakeExample } from '../../../core/example';
import { reached } from '../../../core/reached';
import { getRecord, setWeekPick, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { onDayList } from '../../../core/dayList';
import { dayWhen, isRepeating, planOf, projectDates, whenSet } from '../../../core/schedule';
import { saveAsNote } from '../../../core/memos';
import { colourOf, hereCounts, matchesFilter, setTags, tagsOf } from '../../../core/tags';
import type { TagChange, TagFilter as Filter } from '../../../core/tags';
import type { MemoHome } from '../../../core/types';
import { closeTask, makeHome, saveTask, undoHome } from '../../../core/tasks';
import type { Home, Made } from '../../../core/tasks';
import type { Fields, LocalDate, Minutes, Task } from '../../../core/types';
import { recorded } from '../../../core/undo';
import { useLargeText } from '../../app/largeText';
import { useLater } from '../../app/laterSetting';
import { useProcessKeys } from '../../app/processKeys';
import type { ScreenProps } from '../../app/registry';
import { useCutShares } from '../../app/shareImport';
import { useApp, useMutation, useQuery, useStickyState, useToday } from '../../app/store';
import { undoMessage } from '../../app/undoHistory';
import type { HeldStep, UndoStep } from '../../app/undoHistory';
import { HomeForm } from '../../components/editors';
import type { HomeKind } from '../../components/editors';
import { EstimateSlider } from '../../components/EstimateSlider';
import { LateWarning, lateText } from '../../components/LateWarning';
import { Menu, nativeMenu } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { dayDraft, emptyDraft, oneOffFields } from '../../components/oneoff';
import { useDialogFocus } from '../../components/useDialogFocus';
import { useToast } from '../../components/Toast';
import { BacklogChooser, BacklogSheet } from './BacklogChooser';
import { loadProcess } from './data';
import { Milestones } from './Milestones';
import type { MilestoneChoice } from './Milestones';
import { dayWord, formatRange } from '../../components/blocks/describe';
import { Item } from './Item';
import { AllKeys, capText, keyshortcuts, Legend } from './Keys';
import type { Editing } from './Item';
import type { Destination, ProcessData } from './data';
import { LaterChooser, LaterSheet } from './Later';
import { homeName, ONE_OFFS, Picker, placeKey, placeName } from './Picker';
import type { Place } from './Picker';
import { swipeBack, swipeOff, uncover } from './swipe';
import type { Went } from './Went';
import './process.css';
import { Button } from '../../components/ds/Button';
import { DeleteQuestion } from '../../components/ds/DeleteQuestion';
import { WeekPills } from '../../components/ds/WeekPills';
import type { WeekChoice } from '../../components/ds/WeekPills';
import { addedToWeek } from '../../components/week/ownAdd';
import { nothingTagged, tagsNamed, TagFilter, useFilterTags, useTagFilter } from '../../components/ds';
import { Sheet } from '../../components/Sheet';
import { begun, progressOf } from '../../tour/progress';
import { HomeList, useHomes } from '../notes/HomePicker';
import type { HomeOption } from '../notes/HomePicker';

export default function Screen(props: ScreenProps) {
  const { stretchStart, stretchEnd } = props.params;
  const stretch = useMemo<Stretch | undefined>(
    () => (isDay(stretchStart) && isDay(stretchEnd) ? { start: stretchStart, end: stretchEnd } : undefined),
    [stretchStart, stretchEnd],
  );
  // The first tutorial's menu has a project to show, for somebody with none of their own.
  const example = begun('first-week') && !progressOf('first-week').over;
  const data = useQuery((sql, clock) => loadProcess(sql, clock, stretch, example), [stretch, example]).data;
  return data ? <Cards {...props} data={data} stretch={stretch} /> : null;
}

/** Where the cards are: everything Undo puts back. */
interface Step {
  idx: number;
  /** The slider, or null for the item's own estimate. */
  est: Minutes | null;
  /** The week the item also goes to: this week or next, or, while a week is planned, the plan, as 'this'. */
  week: WeekChoice;
  sorted: number;
  /** Finished as done or deleted. */
  closed: number;
  /** A project just made from the card, which the picker holds until the item is added. */
  made: { id: string } | null;
  /** The place last added to in this run, by its key, which the next card carries. */
  last: string | null;
  /** Where in the queue this walk began: changing the tag filter starts another, which the count starts over for. */
  from: number;
}

const START: Step = { idx: 0, est: null, week: null, sorted: 0, closed: 0, made: null, last: null, from: 0 };

/** A home made from the card, for its Undo and the toast that reports it. */
interface HomeUndo {
  made: Made;
  itemId: string;
  item: string;
  title: string;
  /** A goal made with it, by name. */
  goal: string | null;
  /** Whether the item left the Inbox, so Undo brings it back. */
  left: boolean;
}

/** One step back: where the cards were, and the exact reverse of what was saved. */
interface Entry {
  step: Step;
  reverse: PlanChange | null;
  home?: HomeUndo;
  /** The item's title then, for the toast once it's back. */
  title: string;
  /** Each change it saved, as the undo history takes them once Process closes. */
  changes: UndoStep[];
}

/** What the undo history calls a change made from the card. Its words and subject come once it's saved. */
interface Change {
  name: string;
  words?: () => string;
  subject?: () => UndoStep['subject'];
}

/** Where Process remembers the place last added to, on this device. */
const LAST_KEY = 'processLast';
/** How many runs have handled an item, on this device; the first three carry nothing and label the list. */
const RUNS_KEY = 'processRuns';
const FIRST_RUNS = 3;

/** When the item is planned for and due, as its chip says it, '' with neither. */
const whenOf = (task: Task | undefined) => (task && !isRepeating(task) ? dayWhen(task) : '');

const isField = (el: EventTarget | null): boolean =>
  el instanceof Element && (/^(TEXTAREA|SELECT)$/.test(el.tagName) || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range'));

/** The key as Process names it. Option with a key types another character on a Mac, so its code says which key it was. */
function keyOf(event: ReactKeyboardEvent): string {
  if (!event.altKey) return event.key.toLowerCase();
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(event.code);
  return m ? (m[1] ?? m[2]!).toLowerCase() : event.key.toLowerCase();
}

/** What the toast says once a home is made: made and kept on the card, or what the item became. */
function homeLine(home: Home, item: string, goal: string | null): string {
  if (home.keep) return `Created ${home.title}${goal ? `, under ${goal}` : ''}.`;
  return `${item} is now ${home.title === item ? `a ${home.kind}` : `the ${home.kind} ${home.title}`}.`;
}

/** What the toast says once a home is undone, or kept because another device has put tasks in it since. */
function undoneLine(home: HomeUndo, kept: boolean): string {
  const back = home.left ? ` ${home.item} is back.` : '';
  if (kept) return `Kept ${home.title}, it has other tasks now.${back}`;
  return `Undone: ${home.goal ? `${home.goal} and ` : ''}${home.title} removed.${back}`;
}

function Cards(props: ScreenProps & { data: ProcessData; stretch: Stretch | undefined }) {
  const { data, layout, close, stretch } = props;
  const planning: LocalDate | undefined = props.params.planning;
  const phone = layout === 'phone';
  const { clock, platform, history: shared } = useApp();
  const today = useToday();
  const toast = useToast();
  const [keysOn] = useProcessKeys();
  const [cutShares] = useCutShares();
  const [lastKey, setLastKey] = useStickyState(LAST_KEY, '');
  // shortcut: counted on this device, not synced, so each device has its own first three runs; sync it with settings if
  // that ever matters, once older apps can carry a new settings field.
  // Someone with a place used last has used Process before runs were counted, so starts past the first runs.
  const [runs, setRuns] = useStickyState(RUNS_KEY, lastKey ? FIRST_RUNS : 0);
  const [firstRun] = useState(() => runs < FIRST_RUNS);
  const counted = useRef(false);
  const tags = useFilterTags(true);
  const known = tags?.known;
  const tagged = useTagFilter(known);
  const { filter } = tagged;
  const statusId = useId();
  const [queue, setQueue] = useState<InboxRow[]>(() => {
    const first = data.inbox.find((i) => i.id === props.params.item);
    const rest = data.inbox.filter((i) => i !== first && matchesFilter(i.tags, filter));
    return first ? [first, ...rest] : rest;
  });
  const [s, setS] = useState<Step>(START);
  // The exact reverse of what's been changed on each item, latest first, which puts it back as it arrived. Kept by item,
  // since a change can finish saving after its card has moved on.
  const [edits, setEdits] = useState<Record<string, RecordWrite[]>>({});
  const [history, setHistory] = useState<Entry[]>([]);
  const [delAsk, setDelAsk] = useState(false);
  // More: Delete and All keys, a menu below its button on desktop, a sheet on phone.
  const [more, setMore] = useState(false);
  const moreAt = useRef({ x: 0, y: 0 });
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const [allKeys, setAllKeys] = useState(false);
  // Whether focus is in a field on the card, where a key needs Option or Alt held whatever the setting.
  const [inField, setInField] = useState(false);
  // Each change comes back with what it wrote, for the undo history.
  const write = useMutation(async (w, fn: (w: Writer) => Promise<PlanChange>) => recorded(w.sql, await fn(w)));
  const busy = useRef(false);
  /** The minutes the item just added to a week went in at. */
  const weekMinutes = useRef<Minutes>(0);
  // The form for a new home, and what opened it, by its key, which gets focus back when it closes.
  const [form, setForm] = useState<{ kind: HomeKind; name?: string; keep: boolean; opener: string } | null>(null);
  // The goal picked last, where the next form starts.
  const [lastGoal, setLastGoal] = useState('');
  // Choosing a goal's backlog: the goals in place of the picker on desktop, a sheet on phone.
  const [choosing, setChoosing] = useState(false);
  const [lastBacklog, setLastBacklog] = useState('');
  // Later's choices of when it comes back: in place of the picker on desktop, a sheet on phone.
  const laterOn = useLater();
  const [latering, setLatering] = useState(false);
  // Attach note to, Save as note's second step. The home picked there is where the item goes, as a picked place is,
  // shown in the place field and saved by the filled button; until then the item stays as it is, and can still change.
  const [noting, setNoting] = useState(false);
  const [noteTo, setNoteTo] = useState<{ itemId: string; option: HomeOption } | null>(null);
  const homes = useHomes();
  // Where focus goes once the next render has drawn it: the picker, the filled button, the title, the date (else Add
  // details, once the date's chip has gone), the card, More, the delete question's Cancel, back to where it was, or a
  // form's opener.
  const refocus = useRef<string | null>('pick');
  // The item whose card that focus waits for, when a step moves to another card: the effects of a render from before the
  // step, run once its save is in, would otherwise focus the card being left, which then goes and takes focus with it.
  const refocusFor = useRef<string | undefined>(undefined);
  const titleRef = useRef<HTMLElement | null>(null);
  const pickRef = useRef<HTMLElement | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const dateRef = useRef<HTMLButtonElement | null>(null);
  const detailsRef = useRef<HTMLButtonElement | null>(null);
  // Where focus goes back to once the delete question is answered no: More, or wherever Option D was pressed.
  const backRef = useRef<HTMLElement | null>(null);
  // A toast's Undo can come after Process has closed, or after the step it reports has been stepped back over.
  const live = useRef(true);
  const historyRef = useRef(history);
  historyRef.current = history;
  // Every change saved and not undone here, oldest first, each with the item it changed on the card, if it did. Once
  // Process closes they join the undo history as steps of their own, which don't open it again, and pushed is what went.
  const log = useRef<{ change: UndoStep; item?: string }[]>([]);
  const pushed = useRef<{ change: UndoStep; held: HeldStep | undefined }[]>([]);
  // Set on mount as well as cleared on unmount, since StrictMode mounts twice.
  useEffect(() => {
    live.current = true;
    const changes = log;
    return () => {
      live.current = false;
      pushed.current = changes.current.map(({ change }) => ({ change, held: shared.push(change) }));
      changes.current = [];
    };
  }, [shared]);

  const item = queue[s.idx];
  const note = noteTo && noteTo.itemId === item?.id ? noteTo.option : null;
  // The item as it is now, with any changes made on the card.
  const task = useQuery((sql) => (item ? getRecord(sql, 'task', item.id) : Promise.resolve(undefined)), [item?.id]).data;
  // shortcut: until its record loads, a moment after it shows, the card draws the item from its Inbox row, with no
  // description; load whole records with the Inbox if that moment ever shows.
  const current = task?.id === item?.id ? task : item && ({ id: item.id, kind: 'inbox', title: item.title, estimate_min: item.estimate_min ?? null } as Task);
  const name = current?.title ?? '';
  // Its block, which hold to create gives it: filing keeps it, and what closes the item takes it off.
  const zone = clock.zone();
  const block = item?.block_start && item.block_end ? { start: item.block_start, end: item.block_end } : null;
  const day = block && dayWord(localDate(block.start, zone), today);
  const near = day === 'Today' || day === 'Tomorrow';
  const onCalendar = block && `On the calendar ${near ? day!.toLowerCase() : day}, ${formatRange(block.start, block.end, zone)}.`;
  const blockAt = block && `${day === 'Today' ? '' : ` ${near ? day!.toLowerCase() : `on ${day}`}`} at ${formatTime(block.start, zone)}`;
  const stays = block ? ` Its block${blockAt} stays.` : '';
  /** Runs what closes the item, noting whether that took its block off. */
  let freed = false;
  const closing = (run: (w: Writer) => Promise<PlanChange>) => async (w: Writer) => {
    const reverse = await run(w);
    freed = reverse.writes.some((r) => r.type === 'time_block');
    return reverse;
  };
  const cameOff = () => (freed ? ` Its block${blockAt} came off the calendar.` : '');
  // One with a day, or on the calendar, has its week from that, so the pills go and the week chosen before adds nothing.
  const dayed = !!item && ((!!block && localDate(block.start, zone) >= thisWeek(clock)) || onDayList({ ...item, ...current } as Task, clock));
  const toWeek = dayed ? null : s.week;
  const est = s.est ?? current?.estimate_min ?? item?.estimate_min ?? 0;
  const itemEdits = (item && edits[item.id]) || [];
  const [editing, setEditing] = useState<Editing>(null);
  // What's typed in the card's open title, date or description and not yet saved, which goes with its item as it moves on.
  const pending = useRef<(() => Promise<boolean>) | null>(null);
  // Whether the last press on the desktop card was Enter, rather than another key or the pointer.
  const entered = useRef(false);
  const focusTitle = () => titleRef.current?.focus();
  const focusPicker = () => pickRef.current?.focus();
  const dests = data.groups.flatMap((g) => g.dests);
  const placeOf = (key: string | undefined): Place | undefined => (key === ONE_OFFS ? null : dests.find((d) => d.plan.project.id === key));
  // The picker shows a place picked from its list for this item, else a project just made, else the place last added to
  // while it's still there.
  const [pick, setPick] = useState<{ itemId: string; key: string } | null>(null);
  const picked = pick && pick.itemId === item?.id ? placeOf(pick.key) : undefined;
  // The place last added to in this run, past a person's first runs, unless cleared on this card.
  const [cleared, setCleared] = useState<string | null>(null);
  const carriedPlace = !firstRun && s.last !== null && cleared !== item?.id ? placeOf(s.last) : undefined;
  const shown = note ? undefined : picked !== undefined ? picked : s.made ? placeOf(s.made.id) : carriedPlace;
  const carried = !note && picked === undefined && !s.made && carriedPlace !== undefined;
  // Later sends the item to One offs, so not while a project or a note is chosen for it.
  const canLater = laterOn && !!item && !note && !shown && (!current || canWait(current, today));
  useEffect(() => setLatering(false), [item?.id]);
  // What's typed in the place field, which a new practice or goal from P or G is named by.
  const typedRef = useRef('');
  // The milestone picked in the project the picker holds, for this item, else the one suggested.
  const [msPick, setMsPick] = useState<{ itemId: string; projectId: string; choice: MilestoneChoice } | null>(null);
  // The milestone each project's last item went under in this run, null for none.
  const [lastMs, setLastMs] = useState<Record<string, string | null>>({});
  const [naming, setNaming] = useState(false);
  // The milestone list, from Change or Option U.
  const [listing, setListing] = useState(false);
  // The list of places, on phone.
  const [placing, setPlacing] = useState(false);
  // Where the item has just gone, on its card as that swipes off (swipe.ts).
  const [went, setWent] = useState<Went | null>(null);
  // A key or a press, before anything acts on it, uncovers the live card, and so does closing.
  useLayoutEffect(() => {
    const on = (event: Event) => (event as KeyboardEvent).repeat || uncover();
    for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, on, true);
    return () => {
      for (const type of ['keydown', 'pointerdown']) window.removeEventListener(type, on, true);
      uncover();
    };
  }, []);
  // Starts the card Undo brings back moving, once it's drawn with its record, and with what it draws again on measuring
  // itself, such as a long description's Show all: before the browser paints, but after every layout effect.
  const comeBack = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!comeBack.current || (item && task?.id !== item.id)) return;
    queueMicrotask(comeBack.current);
    comeBack.current = null;
  });

  const closeForm = () => {
    refocus.current = form?.opener ?? null;
    setForm(null);
  };
  // A field on the card closes with focus back on the title, where the keys work again. Saved with Enter, focus goes to
  // the place field instead, as on a new card, so the next Enter adds the item rather than editing the field again:
  // not while the delete question is open, or a chooser is in the place field's stead.
  const closeEditing = (saved = false) => {
    // Unless focus has moved on from the field meanwhile, as it can while a change saves.
    const active = document.activeElement;
    const movedOn = !!active && !!ref.current?.contains(active) && !active.closest('.pxtitleform, .pxdateform, .pxnotes, .tagfieldsec');
    const onward = saved && entered.current && !delAsk && pickRef.current;
    if (!movedOn) refocus.current = onward ? 'pick' : editing === 'date' ? 'date' : 'title';
    setEditing(null);
  };
  const ref = useDialogFocus<HTMLDivElement>(() => {
    if (noting) closeNoting();
    else if (form) closeForm();
    else if (editing) closeEditing();
    else if (delAsk) cancelDelete();
    // From Add to a project just made, or from its milestones, back into the picker to put the item somewhere else.
    else if ((addRef.current && document.activeElement === addRef.current) || document.activeElement?.closest('.pkms')) focusPicker();
    else if (isField(document.activeElement)) focusTitle();
    else close();
  }, { onBack: () => (choosing ? closeChooser() : latering ? closeLater() : close()) });
  // Focus is passed on explicitly, once what it goes to is drawn: a key that opened a form left it on the card.
  useEffect(() => {
    const to = refocus.current;
    if (!to || form || (refocusFor.current !== undefined && refocusFor.current !== item?.id)) return;
    const targets: Record<string, RefObject<HTMLElement | null>> = { pick: pickRef, add: addRef, date: dateRef, card: ref, more: moreRef, back: backRef };
    const el = !item || to === 'title' ? titleRef.current : (targets[to]?.current ?? (to === 'date' ? detailsRef.current : null));
    if (!el) return;
    refocus.current = null;
    refocusFor.current = undefined;
    // On phone a new card opens at its top, the item first, even where the place field is below it, as at larger text:
    // focused without scrolling, a frame later, out of the tap that moved on, since a phone's browser scrolls what a tap
    // focuses into view whatever preventScroll says. Unless focus has moved on meanwhile, as to a sheet opened.
    if (phone && to === 'pick') {
      const was = document.activeElement;
      requestAnimationFrame(() => el.isConnected && document.activeElement === was && el.focus({ preventScroll: true }));
    } else el.focus();
  });
  // On phone the card has focus first, and asks for no scroll with it: WebKit puts one off until after the next frame, then
  // goes to whatever has the focus, which is the place field by then, and the item was scrolled away. On desktop the field
  // has it from the start.
  useLayoutEffect(() => {
    if (phone) ref.current?.focus({ preventScroll: true });
    // As it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const scroll = phone && ref.current?.querySelector('.pxscroll');
    if (scroll) scroll.scrollTop = 0;
  }, [item?.id]);

  /** Puts back what an entry saved, while Process is open. True when a project made stays. */
  const revert = useMutation(async (w, entry: Entry) => {
    if (!entry.reverse) return false;
    if (entry.home) return undoHome(w, entry.home.itemId, entry.home.made, entry.reverse);
    await applyPlanChange(w, await sparingExample(w.sql, entry.reverse));
    return false;
  });

  /**
   * Changes to the item on the card, each saved as it's made. Its reverse joins the item's, for one Undo. Both go to the
   * item the change was made on, by its id: the card may have moved on by the time the change saves.
   */
  const edit = useMutation(async (w, id: string, fields: Fields<'task'>, tags: readonly string[]) => {
    const { writes } = await saveTask(w, id, fields, clock);
    return recorded(w.sql, { writes: tags.length ? [...writes, ...(await setTags(w, 'task', id, { add: tags })).writes] : writes });
  });
  const keepReverse = (itemId: string, reverse: RecordWrite) =>
    setEdits((all) => {
      const now = all[itemId] ?? [];
      // Only the first change to a field matters: its reverse is what the item arrived with.
      const known = new Set(now.filter((r) => r.id === reverse.id).flatMap((r) => Object.keys(r.fields)));
      const fields = Object.fromEntries(Object.entries(reverse.fields).filter(([f]) => !known.has(f)));
      return Object.keys(fields).length ? { ...all, [itemId]: [{ ...reverse, fields }, ...now] } : all;
    });
  /** tags are ones to add with the fields. control names the slider, whose quick changes the undo history takes as one. */
  const save = async (fields: Fields<'task'>, tags: readonly string[] = [], control?: string) => {
    if (!item) return false;
    const { id } = item;
    const done = await edit.run(id, fields, tags);
    if (!done) return false;
    for (const reverse of done.reverse.writes) keepReverse(id, reverse);
    const words = `Saved ${fields.title ?? name}.`;
    log.current.push({ item: id, change: { name: 'Save', words, subject: { type: 'task', id }, ...done, ...(control ? { control } : {}) } });
    return true;
  };
  const revertEdits = useMutation((w, writes: RecordWrite[]) => applyPlanChange(w, { writes }));
  // The card's Tags, saved as they change: only what was added or removed, so a change synced meanwhile stays.
  const retag = useMutation((w, id: string, change: TagChange) => setTags(w, 'task', id, change));
  const saveTags = async (next: string[]) => {
    if (!item) return;
    const { id } = item;
    const now = tagsOf(current?.tags);
    const reverse = await retag.run(id, { add: next.filter((t) => !now.includes(t)), remove: now.filter((t) => !next.includes(t)) });
    if (reverse?.writes[0]) keepReverse(id, reverse.writes[0]);
  };
  const tagsReadable = current?.tags == null || Array.isArray(current.tags);
  /** Alt+T, or T with single keys on: to the card's Tags field, shown first if the item has none. */
  const addTags = () => {
    const field = ref.current?.querySelector<HTMLInputElement>('.pxitem .tagfield input');
    if (field) field.focus();
    else setEditing('tags');
  };

  const back = history[history.length - 1];
  const undo = async () => {
    if (busy.current) return;
    // First the item goes back as it arrived, then the step before.
    if (item && itemEdits.length) {
      busy.current = true;
      const done = await revertEdits.run(itemEdits);
      busy.current = false;
      if (!done) return;
      setS({ ...s, est: null });
      setEdits((all) => ({ ...all, [item.id]: [] }));
      log.current = log.current.filter((l) => l.item !== item.id);
      setEditing(null);
      refocus.current = 'pick';
      return toast.show(`${item?.title} is back as it arrived.`);
    }
    if (!back) return;
    busy.current = true;
    const kept = await revert.run(back);
    busy.current = false;
    if (kept === undefined) return;
    log.current = log.current.filter((l) => !back.changes.includes(l.change));
    if (back.step.idx !== s.idx) comeBack.current = swipeBack(ref.current);
    setHistory((h) => h.slice(0, -1));
    setS(back.step);
    setDelAsk(false);
    setForm(null);
    setEditing(null);
    setNaming(false);
    refocus.current = 'pick';
    refocusFor.current = queue[back.step.idx]?.id;
    toast.show(back.home ? undoneLine(back.home, kept) : `${back.title} is back.`);
  };
  const undoRef = useRef(undo);
  undoRef.current = undo;
  /**
   * The toast's Undo: the step back while it's still the last step, or once Process has closed, its changes from the undo
   * history while they're its newest steps. left is what it hasn't undone yet, when one can't be saved and it's pressed again.
   */
  const undoFromToast = async (entry: Entry, left?: HeldStep[]): Promise<void> => {
    if (live.current) return historyRef.current.at(-1) === entry ? undoRef.current() : undefined;
    if (!entry.changes.length || pushed.current.at(-1)?.change !== entry.changes.at(-1)) return;
    const steps = left ?? pushed.current.flatMap(({ change, held }) => (held && entry.changes.includes(change) ? [held] : []));
    for (let i = steps.length - 1; i >= 0; i--) {
      const outcome = await shared.undo({ showing: true, step: steps[i] });
      if (outcome.kind === 'failed') return toast.show(undoMessage(outcome), { undo: () => undoFromToast(entry, steps.slice(0, i + 1)) });
      if (outcome.kind !== 'done') return toast.show(undoMessage(outcome));
    }
  };

  /**
   * Runs one choice as one transaction, then shows the next card, unless next() keeps this one, and says what happened
   * in a toast whose Undo steps back over it. merge folds it into the step before, as an item added to the project just
   * made from it is one step with making it, though each stays a change of its own for the undo history, named by change
   * and said by the toast, or by words, its first sentence, when the toast says more. went is what the card says as it
   * swipes off to the next. True once done.
   */
  const commit = async (
    run: ((w: Writer) => Promise<PlanChange>) | null,
    next: () => Partial<Step>,
    says: () => string,
    options: { change?: Change; home?: () => HomeUndo; merge?: boolean; went?: Went } = {},
  ) => {
    if (busy.current) return false;
    busy.current = true;
    perf.start('process.step', inputNow());
    const from = document.activeElement;
    // Anything typed on the card and not yet saved is saved to this item first.
    const kept = !pending.current || (await pending.current());
    const done = !kept ? undefined : run ? await write.run(run) : null;
    busy.current = false;
    if (done === undefined) {
      perf.cancel('process.step');
      return false;
    }
    const reverse = done?.reverse ?? null;
    const planned = !!planning && !!item && !!reverse?.writes.some((x) => x.id === weekPickId(planning, item.id));
    if (planned) addedToWeek(planning);
    const { change } = options;
    const changes: UndoStep[] =
      done && change && item ? [{ name: change.name, words: change.words?.() ?? says(), subject: change.subject?.() ?? { type: 'task', id: item.id }, ...done }] : [];
    log.current.push(...changes.map((c) => ({ change: c })));
    // Focus moved on the card while it saved, as by Esc, stays where it was put.
    const moved = document.activeElement !== from && !!ref.current?.contains(document.activeElement);
    const step: Step = { ...s, idx: s.idx + 1, est: null, week: null, made: null, ...next() };
    if (step.idx !== s.idx) {
      // Where the item went is drawn on its card and the card sent off, then the next card replaces it, all in one frame.
      // The next card opens with nothing being edited.
      flushSync(() => {
        setWent(options.went ?? null);
        setEditing(null);
        setNaming(false);
        setListing(false);
        setDelAsk(false);
      });
      swipeOff(ref.current);
      setWent(null);
    }
    const prev = history[history.length - 1];
    const merged = options.merge && prev?.home;
    const entry: Entry = merged
      ? {
          step: prev.step,
          reverse: { writes: [...(reverse?.writes ?? []), ...(prev.reverse?.writes ?? [])] },
          home: { ...merged, left: true },
          title: prev.title,
          changes: [...prev.changes, ...changes],
        }
      : { step: s, reverse, title: name, changes, ...(options.home ? { home: options.home() } : {}) };
    setHistory((h) => [...(merged ? h.slice(0, -1) : h), entry]);
    setS(step);
    setDelAsk(false);
    // A run counts once it has handled an item.
    if (!counted.current) {
      counted.current = true;
      setRuns(runs + 1);
    }
    if (step.made || !moved) {
      refocus.current = step.made ? 'add' : 'pick';
      refocusFor.current = queue[step.idx]?.id;
    }
    // Planning's ring shows the minutes, which are the app's own for an item with no estimate, so they're said too.
    toast.show(says(), { undo: () => undoFromToast(entry), ...(planned ? { spoken: `${formatMinutes(weekMinutes.current)} planned.` } : {}) });
    // It ends with the next card drawn, so a choice that keeps this one, or the last, isn't a step.
    if (step.idx !== s.idx && queue[step.idx]) perf.stopAfterPaint('process.step');
    else perf.cancel('process.step');
    if (!queue[step.idx]) finish(step);
    return true;
  };

  /**
   * After the last item, Process closes itself, and a green check over the page it was opened from says how many were
   * processed: added, made into a home, done or deleted. The last item's toast waits for it, its Undo still to hand.
   */
  const finish = (step: Step) => {
    // With tags chosen and other items waiting, it stays, saying so, with a way on through them.
    if (waiting > 0) return;
    const done = step.sorted + step.closed;
    const left = queue.length - done;
    const items = `${done} ${done === 1 ? 'item' : 'items'} processed`;
    if (left > 0) toast.check(items, `${left} still in your Inbox`, false);
    else {
      reached('app.inbox.emptied');
      toast.check('Inbox clear', items, true);
    }
    close();
  };
  // The Inbox's items outside this run's walks, once tags are chosen: what's left after the last with them.
  const waiting = filter ? data.inbox.filter((i) => !queue.some((q) => q.id === i.id)).length : 0;
  /**
   * The tags changed in the slot. Other tags start the walk over the items that have them; Show all carries on through
   * the whole Inbox from the item on the card. The items already passed in this run stay where they are, so Undo steps
   * back over them as before.
   */
  const retarget = (next: Filter | null) => {
    tagged.setFilter(next);
    const passed = queue.slice(0, s.idx);
    const fresh = data.inbox.filter((i) => !passed.some((p) => p.id === i.id));
    const walk = next ? fresh.filter((i) => matchesFilter(i.tags, next)) : [...(item ? [item] : []), ...fresh.filter((i) => i.id !== item?.id)];
    if (!walk.length && !next) return finish(s);
    const stays = walk[0]?.id === item?.id;
    if (!stays) {
      // What's typed on the card goes with its item, as when the card moves on.
      void pending.current?.();
      setEditing(null);
      setNaming(false);
      setListing(false);
    }
    setQueue([...passed, ...walk]);
    setS({ ...s, est: stays ? s.est : null, from: s.idx });
  };
  // Opened with nothing to process, as when another device has just emptied the Inbox, it closes again.
  useEffect(() => {
    if (!queue.length) close();
  }, []);

  /** With the week toggle on, the item is added to the week too, in the same change. It waits there for a time you choose. */
  const addToWeek = async (w: Writer, minutes: Minutes, reverse: PlanChange): Promise<PlanChange> => {
    // Next week is the same pick, dated a week later.
    const week = addWeeks(planning ?? thisWeek(clock), s.week === 'next' ? 1 : 0);
    weekMinutes.current = minutes;
    await setWeekPick(w, week, item!.id, minutes);
    return { writes: [{ type: 'week_pick', id: weekPickId(week, item!.id), fields: { deleted_at: nowInstant(clock) } }, ...reverse.writes] };
  };
  // Planning a week, the pills are the week planned and the one after: This week and Next week while they're those, as
  // outside planning, and any other week by its dates. Each pill's name says its dates too.
  const thisMonday = thisWeek(clock);
  const weekName = (week: LocalDate) => (week === thisMonday ? 'This week' : week === addWeeks(thisMonday, 1) ? 'Next week' : formatWeekRange(week));
  const weekDates = planning ? ([formatWeekRange(planning), formatWeekRange(addWeeks(planning, 1))] as const) : undefined;
  const weekNames = planning ? ([weekName(planning), weekName(addWeeks(planning, 1))] as const) : undefined;
  /** The week after the one planned, inside a sentence: this week, next week, or its dates. */
  const afterSaid = weekNames && (weekNames[1] === weekDates![1] ? weekNames[1] : weekNames[1].toLowerCase());
  const weekWords = weekNames ? (s.week === 'next' ? `and to ${afterSaid}` : 'and to the plan') : s.week === 'next' ? 'and to next week' : 'and to this week';
  const ctx = { settings: data.settings, clock };
  /** A project's milestones still to reach, by date. */
  const openMilestones = (dest: Destination) => sortedMilestones(dest.plan, ctx).filter((m) => !m.dropped_at && !msReached(dest.plan, m));
  /** Where an item goes in a project unless another is picked: under the milestone its last item went under in this run, else the next. */
  const suggested = (dest: Destination): MilestoneChoice => {
    const open = openMilestones(dest);
    const id = dest.plan.project.id;
    if (id in lastMs && (lastMs[id] === null || open.some((m) => m.id === lastMs[id]))) return lastMs[id] ? { id: lastMs[id]! } : null;
    return open[0] ? { id: open[0].id } : null;
  };
  const msFor = (dest: Destination): MilestoneChoice =>
    msPick && msPick.itemId === item?.id && msPick.projectId === dest.plan.project.id ? msPick.choice : suggested(dest);
  const lateFor = (dest: Destination) => {
    if (!current) return null;
    const ms = msFor(dest);
    const late = dueAfter(dest.plan, { ...current, milestone_id: ms && 'id' in ms ? ms.id : null }, ctx);
    return late && lateText(late);
  };
  // A date the item came with, rather than one set on the card this time.
  const dated = !itemEdits.some((r) => r.id === item?.id && ('schedule' in r.fields || 'planned_for' in r.fields));

  /** Adds the item to a project, under the milestone chosen there, or to One offs as null. A new milestone is made with it. */
  const send = (dest: Place) => {
    if (!item) return Promise.resolve(false);
    // shortcut: no estimate picks 30m for a one off and 1h for a project, ask later if these prove wrong.
    const minutes = est || (dest ? 60 : 30);
    const made = dest && s.made?.id === dest.plan.project.id ? s.made : null;
    const ms = dest ? msFor(dest) : null;
    let madeMs: string | null = null;
    /** The project it goes in, as it is once there is one. */
    let home: { id: string; title: string } | null = dest && { id: dest.plan.project.id, title: dest.title };
    // The item as it stands, read in the same change: a title or date saved on the card a moment ago may not show yet.
    let latest = current;
    let into = toWeek;
    const run = async (w: Writer): Promise<PlanChange> => {
      latest = (await getRecord(w.sql, 'task', item.id)) ?? current;
      const example = dest?.unmade ? await makeExample(w, dest.plan) : null;
      home = example ?? home;
      // Undated, as any milestone named without a date: it goes by the stretch, or the project's end, until given one.
      if (home && ms && 'name' in ms) madeMs = await w.create('milestone', { project_id: home.id, title: ms.name, stretch: stretch?.start ?? null, added_on: today });
      const milestone_id = madeMs ?? (ms && 'id' in ms ? ms.id : null);
      // Fields merge one by one, so each kind clears the other's: another device may have sent this item the other way.
      const fields: Fields<'task'> = home
        ? { kind: 'project', project_id: home.id, milestone_id, ...projectDates(latest ?? {}), estimate_min: est || null }
        : oneOffFields({ ...emptyDraft(today), ...dayDraft(latest ?? {}), title: latest?.title ?? name, estimate: est }, today, latest ?? null);
      const filed = await applyPlanChange(w, { writes: [{ type: 'task', id: item.id, fields }] });
      const reverse: PlanChange = { writes: [...filed.writes, ...(madeMs ? [{ type: 'milestone' as const, id: madeMs, fields: { deleted_at: nowInstant(clock) } }] : []), ...(example?.made ? [unmakeExample(example.id, nowInstant(clock))] : [])] };
      if (latest && onDayList(latest, clock)) into = null;
      return into ? addToWeek(w, minutes, reverse) : reverse;
    };
    const under = !dest || !ms ? '' : 'name' in ms ? `, under the new milestone ${ms.name}` : `, under ${dest.plan.milestones.find((m) => m.id === ms.id)?.title}`;
    const added = () => {
      const when = whenOf(latest);
      const where = `${home?.title ?? placeName(null)}${under}${when ? `, ${when.startsWith('due') ? '' : 'for '}${when}` : ''}`;
      return `Added ${latest?.title ?? name} to ${where}${into ? ` ${weekWords}` : ''}.`;
    };
    const says = () => {
      const repeatGoes = dest && latest && isRepeating(latest) ? " Repeats stay with One offs, so it won't repeat." : '';
      return `${added()}${repeatGoes}${stays}`;
    };
    const change = { name: 'Add', words: added };
    return commit(run, () => ({ sorted: s.sorted + 1, last: placeKey(dest) }), says, { change, merge: !!made, went: { look: dest ? 'project' : 'one_off', text: placeName(dest) } }).then((done) => {
      if (!done) return done;
      setLastKey(home?.id ?? placeKey(null));
      if (home) setLastMs((all) => ({ ...all, [home!.id]: madeMs ?? (ms && 'id' in ms ? ms.id : null) }));
      return done;
    });
  };

  /**
   * Makes a new home for the item, in one change with one Undo. Kept on the card, the item waits to be added: to the
   * project just made, which the picker then holds, or anywhere after a practice or goal. A new goal can take it into
   * its backlog, as Goal backlog files it. Otherwise the item becomes it.
   */
  const addHome = async (home: Home) => {
    if (!item) return false;
    let made: Made | undefined;
    const pick = home.kind === 'goal' ? null : home.goal;
    const goal = pick ? ('title' in pick ? pick.title : (data.goals.find((g) => g.id === pick.id)?.title ?? null)) : null;
    const filing = home.kind === 'goal' && !!home.backlog;
    const once = filing && whenOf(current);
    const run = closing(async (w: Writer): Promise<PlanChange> => {
      const result = await makeHome(w, item.id, home, clock, filing ? { estimate_min: est || null } : {});
      made = result.made;
      return filing && toWeek ? addToWeek(w, est || 60, result.reverse) : result.reverse;
    });
    const says = () =>
      filing
        ? `Added ${name} to ${backlogTitle(home.title)}${toWeek ? `, ${weekWords}` : ''}.${once ? ' Tasks with no project have no date, so its date was cleared.' : ''}${stays}`
        : `${homeLine(home, name, goal)}${cameOff()}`;
    const done = await commit(
      run,
      () =>
        home.keep
          ? {
              idx: s.idx,
              est: s.est,
              week: s.week,
              made: made!.type === 'project' ? { id: made!.id } : null,
            }
          : { sorted: s.sorted + 1 },
      says,
      {
        // Named as HomeForm's button is, and done to what it made.
        change: {
          name: home.kind === 'project' || home.keep ? `Add ${home.kind}` : `Make it a ${home.kind}`,
          words: () => homeLine(home, name, goal),
          subject: () => ({ type: made!.type, id: made!.id }),
        },
        home: () => ({ made: made!, itemId: item.id, item: name, title: home.title, goal: made!.goal ? goal : null, left: !home.keep }),
        went: filing ? { look: 'backlog', text: backlogTitle(home.title) } : { look: home.kind, text: `${home.kind[0]!.toUpperCase()}${home.kind.slice(1)}` },
      },
    );
    if (!done || !made) return false;
    if (filing) setLastBacklog(made.id);
    // The picker holds a project just made, over a place picked before it.
    if (home.keep && made.type === 'project') setPick(null);
    if (home.kind !== 'goal') setLastGoal(made.goal ?? (home.goal && 'id' in home.goal ? home.goal.id : ''));
    setForm(null);
    return true;
  };

  /** Adds the item to a goal's backlog, made if it's new: no milestone and no date, last in arrival order. */
  const file = (goalId: string) => {
    const goal = data.backlogs.find((g) => g.id === goalId);
    if (!item || !goal) return Promise.resolve(false);
    const minutes = est || 60;
    const once = whenOf(current);
    const run = async (w: Writer): Promise<PlanChange> => {
      const filed = await fileToBacklog(w, goalId, [item.id], clock, { estimate_min: est || null });
      return toWeek ? addToWeek(w, minutes, filed) : filed;
    };
    const added = () => `Added ${name} to ${backlogTitle(goal.title)}${toWeek ? `, ${weekWords}` : ''}.`;
    const says = () => `${added()}${once ? ' Tasks with no project have no date, so its date was cleared.' : ''}${stays}`;
    setChoosing(false);
    const change = { name: 'Add', words: added };
    return commit(run, () => ({ sorted: s.sorted + 1 }), says, { change, went: { look: 'backlog', text: backlogTitle(goal.title) } }).then((done) => {
      if (done) setLastBacklog(goalId);
      return done;
    });
  };
  const closeChooser = () => {
    setChoosing(false);
    refocus.current = 'pick';
  };

  /** Adds the item to One offs as Later, back on `until` or with no date. Later takes off a day it came with, and its block, and keeps its deadline. */
  const toLater = (until: LocalDate | null) => {
    if (!item) return;
    setLatering(false);
    const run = closing(async (w: Writer): Promise<PlanChange> => {
      const latest = (await getRecord(w.sql, 'task', item.id)) ?? current;
      const filed = await applyPlanChange(w, { writes: [{ type: 'task', id: item.id, fields: oneOffFields({ ...emptyDraft(today), ...dayDraft(latest ?? {}), title: latest?.title ?? name, estimate: est }, today, latest ?? null) }] });
      const marked = await setLater(w, [item.id], until, clock);
      return { writes: [...marked.writes, ...filed.writes] };
    });
    const added = () => `Added ${name} to Later in One offs.`;
    // Like a goal's backlog, it leaves the place carried to the next card as it was.
    void commit(run, () => ({ sorted: s.sorted + 1 }), () => `${added()}${cameOff()}`, {
      change: { name: 'Later', words: added },
      went: { look: 'one_off', text: 'Later in One offs' },
    });
  };
  const closeLater = () => {
    setLatering(false);
    refocus.current = 'pick';
  };

  const openForm = (kind: HomeKind, name?: string, keep = false) => setForm({ kind, opener: 'pick', keep, ...(name !== undefined ? { name } : {}) });
  /** A new practice or goal from its key, named by what's typed in the place field, as its row in the list is. */
  const openHome = (kind: 'practice' | 'goal') => {
    const made = homeName(kind, typedRef.current, name);
    openForm(kind, made.name, made.keep);
  };

  const skip = () => item && void commit(null, () => ({}), () => `Skipped ${name}. It stays in your Inbox.`, { went: { look: 'skip', text: 'Skipped' } });
  // Done finishes the item as any task finishes, so Done lists it; Delete asks first and leaves no trace there.
  // shortcut: an item that repeats, which only a field-by-field merge from another device can make, fails to finish as
  // done and says so; give Done a repeat's own finish if that ever turns up.
  const markDone = () =>
    item &&
    void commit(closing((w) => closeTask(w, item.id, 'done', clock)), () => ({ closed: s.closed + 1 }), () => `Marked ${name} done.${cameOff()}`, {
      change: { name: 'Mark done', words: () => `Marked ${name} done.` },
      went: { look: 'done', text: 'Done' },
    });
  const remove = () =>
    item &&
    void commit(
      closing((w) => closeTask(w, item.id, 'deleted', clock)),
      () => ({ closed: s.closed + 1 }),
      () => (freed ? `Deleted ${name} and its block${blockAt}.` : `Deleted ${name}.`),
      { change: { name: 'Delete' }, went: { look: 'delete', text: 'Deleted' } },
    );
  // The item becomes a note, with what was written and attached, on the home chosen or on its own. Never on the week.
  const saveNote = (option: HomeOption) => {
    if (!item) return;
    const home: MemoHome | null = option.home;
    setNoting(false);
    const saved = () => `Saved ${name} ${home ? `as a note on ${option.label}` : 'in Notes'}.`;
    void commit(
      closing((w) => saveAsNote(w, item.id, clock, home)),
      () => ({ sorted: s.sorted + 1 }),
      () => `${saved()}${toWeek ? " Notes aren't added to the week." : ''}${cameOff()}`,
      { change: { name: 'Save as a note', words: saved }, went: { look: 'note', text: home ? option.label : 'Notes' } },
    );
  };
  const closeNoting = () => {
    setNoting(false);
    refocus.current = 'pick';
  };
  const chooseNote = (option: HomeOption) => {
    if (item) setNoteTo({ itemId: item.id, option });
    closeNoting();
  };
  // A week key says what it did, for a screen reader whose focus is elsewhere, such as in the place field.
  const [weekSaid, setWeekSaid] = useState('');
  const toggleWeek = (week: 'this' | 'next') => {
    const next = s.week === week ? null : week;
    setS({ ...s, week: next });
    setWeekSaid(next ? (weekNames?.[next === 'next' ? 1 : 0] ?? (next === 'this' ? 'This week' : 'Next week')) : 'No week');
  };

  // More, from its button: macOS's own menu in the Mac app, else the app's Menu below it on desktop, a sheet on phone.
  const keyFor = (k: string) => (keysOn ? k : `Alt+${k}`);
  const moreEntries: MenuEntry[] = [{ id: 'delete', label: 'Delete…', icon: 'bin', tone: 'danger', shortcut: keyFor('D') }, 'separator', { id: 'keys', label: 'All keys', shortcut: keyFor('H') }];
  const openMore = (from: HTMLElement) => {
    if (!phone && platform.showMenu) {
      void platform.showMenu(nativeMenu(moreEntries)).then((id) => (id === 'delete' ? askDelete() : id === 'keys' ? setAllKeys(true) : undefined));
      return;
    }
    moreAt.current = below(from);
    setMore(true);
  };
  const closeMore = () => {
    moreRef.current?.focus({ preventScroll: true });
    setMore(false);
  };
  const openAllKeys = () => {
    closeMore();
    setAllKeys(true);
  };

  // On phone the decision is pinned in a thumb bar under the card: whole when it fits, else only the filled button and
  // the bottom row, with the place, its line and the week flowing after the card. At the accessibility text sizes even
  // that bar would leave the card too little room, so the whole of Process scrolls, the bar after the card.
  // While something in it is open, or being typed in, it stays where it is: drawn anew in the other place, that would go.
  const full = useFullBar(phone, ref, placing || listing || naming);
  useLayoutEffect(() => {
    if (document.activeElement === document.body) refocus.current ??= 'pick';
  }, [full]);
  const big = useLargeText();

  // Single keys need the device setting, since speech input can type them; with Option or Alt they always work, in Add
  // to as well, where letters only search. Never while a form or the delete question is open, and never on a phone.
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (form || phone || allKeys) return;
    const target = event.target as HTMLElement;
    // The tag filter's picker keeps its own keys.
    if (target.closest('.tagpicker')) return;
    const k = keyOf(event);
    const command = event.metaKey || event.ctrlKey;
    const inPicker = target === pickRef.current;
    const run = (fn: () => unknown) => {
      event.preventDefault();
      setMore(false);
      fn();
    };
    // In Add to, Cmd or Ctrl and Z steps back only while nothing is typed, else it's the field's own undo.
    if (delAsk || (isField(target) && !(inPicker && (event.altKey || (command && !target.dataset.typed))))) return;
    if (command) return k === 'z' && !event.shiftKey && !event.altKey ? run(undo) : undefined;
    const single = event.altKey || (keysOn && !inPicker);
    if (k === 'z' && single) return run(undo);
    if (!item) return;
    if (!single) return;
    // Held down, a key does what it does once, never to each card in turn.
    if (event.repeat) return event.preventDefault();
    const keys: Record<string, () => unknown> = {
      e: () => setEditing('title'),
      s: skip,
      f: markDone,
      d: () => askDelete(target),
      h: () => setAllKeys(true),
      p: () => openHome('practice'),
      g: () => openHome('goal'),
      k: () => setNoting(true),
      ...(tagsReadable ? { t: addTags } : {}),
      ...(data.backlogs.length ? { b: () => setChoosing(true) } : {}),
      ...(canLater ? { l: () => setLatering(true) } : {}),
      ...(dayed ? {} : { w: () => toggleWeek('this'), n: () => toggleWeek('next') }),
      ...(shown ? { m: () => setNaming(true), u: () => setListing(true) } : {}),
    };
    const fn = keys[k];
    if (fn) run(fn);
  };

  // Enter adds the item, as the filled button does, from Time or the card itself, or opens the place list while no place
  // is shown. Caught on its way down, before Time's own Enter. A field keeps its Enter: in the title, date or
  // description, Enter or Cmd Enter saves only that field, since someone editing a name means to keep it, not file the
  // item; the next Enter does that. A button keeps Enter too, as does the place field, whose own Enter adds. Held down,
  // Enter counts once, so it never saves a field and then adds the item, but for new lines in a description.
  const onEnter = (event: ReactKeyboardEvent) => {
    entered.current = event.key === 'Enter';
    if (entered.current && event.repeat && (event.target as HTMLElement).tagName !== 'TEXTAREA') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key !== 'Enter' || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    if (form || phone || delAsk || choosing || latering || allKeys || !item) return;
    const target = event.target as HTMLElement;
    if (target !== ref.current && (target as HTMLInputElement).type !== 'range') return;
    event.preventDefault();
    event.stopPropagation();
    addRef.current?.click();
  };

  // Counted from where this walk began.
  const total = queue.length - s.from;
  // The bar and the count say the same: on the third of four it's three quarters full.
  const at = item ? s.idx - s.from + 1 : total;
  const pos = `${at} of ${total}`;
  const pct = Math.round((at / Math.max(1, total)) * 100);

  // No button shows a key: the legend and All keys do, and each control names its own for screen readers. A key needs
  // Option or Alt held until Settings makes single keys work, and still in a field.
  const cap = (k: string) => capText(k, keysOn && !inField);
  const keyed = (k: string) => (phone ? {} : { 'aria-keyshortcuts': keyshortcuts(k, keysOn) });
  const keycap = (k: string) => (
    <kbd className="keycap" aria-hidden="true">
      {cap(k)}
    </kbd>
  );
  // The pills choose the week: this week or next, or planning a week, that week or the one after.
  const weekToggle = !dayed && (
    <>
      <WeekPills className="pxweek" data-tour="process-week" names={weekNames} dates={weekDates} value={s.week} onChange={(week) => setS({ ...s, week })} keys={phone ? undefined : { this: keyshortcuts('W', keysOn), next: keyshortcuts('N', keysOn) }} />
      <span className="sr pxweeksaid" aria-live="polite">
        {weekSaid}
      </span>
    </>
  );
  const exit = (
    <Button variant={phone ? 'secondary' : 'link'} className={phone ? undefined : 'small'} type="button" onClick={close}>
      {stretch ? 'Back to planning' : 'Exit'}
    </Button>
  );
  // A goal's backlog takes no date, which its chooser says before a goal is picked.
  const dateOff = whenOf(current) || null;
  // Later takes off its day, and not its deadline.
  const dayOff = (current && !isRepeating(current) && dayWhen({ ...current, ...whenSet(null, planOf(current), null), planned_for: null })) || null;
  const ownRow: HomeOption = { key: 'own', label: 'On its own', type: 'In Notes, no home', home: null };
  const attachList = item && homes && (
    <HomeList key={item.id} label="Attach note to" homes={homes} first={[ownRow]} value={note?.key} onChoose={chooseNote} onCancel={closeNoting} />
  );
  const noter = !phone && noting && attachList && (
    <div className="pxnoting stack8" role="group" aria-label="Attach note to">
      <div className="between">
        <h2 className="strong">Attach note to</h2>
        <Button size="compact" type="button" onClick={closeNoting}>
          Back
        </Button>
      </div>
      {attachList}
    </div>
  );
  const chooser = !phone && choosing && item && (
    <BacklogChooser key={item.id} goals={data.backlogs} dateOff={dateOff} keysOn={keysOn} cap={keycap} onAdd={(id) => void file(id)} onBack={closeChooser} />
  );
  const laterChooser = !phone && latering && item && (
    <LaterChooser key={item.id} settings={data.settings} today={today} dateOff={dayOff} keysOn={keysOn} cap={keycap} onLater={toLater} onBack={closeLater} />
  );
  const homeForm = form && item && (
    <HomeForm
      key={item.id}
      item={name}
      kind={form.kind}
      name={form.name}
      keep={form.keep}
      goals={data.goals}
      goal={lastGoal}
      end={data.end}
      onSave={addHome}
      onClose={closeForm}
    />
  );
  // Under a project the picker holds, its milestones.
  const milestones = item && shown && (
    <Milestones
      key={shown.plan.project.id}
      phone={phone}
      project={shown.title}
      milestones={openMilestones(shown)}
      due={(m) => formatDate(effectiveDue(shown.plan, m, ctx))}
      chosen={msFor(shown)}
      onChoose={(choice) => setMsPick({ itemId: item.id, projectId: shown.plan.project.id, choice })}
      naming={naming}
      setNaming={setNaming}
      onNamed={() => void (refocus.current = 'add')}
      listing={listing}
      setListing={setListing}
      keys={phone ? undefined : { change: keyshortcuts('U', keysOn), make: keyshortcuts('M', keysOn), cap: keycap('M') }}
    />
  );
  const picker = item && (
    <Picker
      // Its own key beside the form's: a fresh field, with nothing typed, for each item.
      key={`pick ${item.id}`}
      phone={phone}
      groups={data.groups}
      value={shown}
      note={note ? (note.home ? `Note on ${note.label}` : 'Note, on its own') : undefined}
      carried={carried}
      onClear={() => setCleared(item.id)}
      first={firstRun ? { last: placeOf(lastKey) } : null}
      item={name}
      backlogs={data.backlogs.length > 0}
      later={laterOn}
      tag={toWeek ? { text: weekNames ? (s.week === 'next' ? `+ ${afterSaid}` : '+ the plan') : s.week === 'next' ? '+ next week' : '+ this week', says: weekWords } : null}
      fieldRef={pickRef}
      onOpen={setPlacing}
      typedRef={typedRef}
      keys={phone ? undefined : { shortcut: (k) => keyshortcuts(k, keysOn), cap }}
      late={lateFor}
      onAdd={() => (note ? saveNote(note) : shown !== undefined && void send(shown))}
      onPick={(place) => {
        setNoteTo(null);
        setPick({ itemId: item.id, key: placeKey(place) });
      }}
      onBacklog={() => setChoosing(true)}
      onNote={() => setNoting(true)}
      onNew={openForm}
    />
  );
  // What Add will change, on the place line: the late warning, with the milestone before it.
  const late = item && shown ? lateFor(shown) : null;
  const placeLine = item && (
    <div className="pxline">
      <div className="pxlinemain">
        {milestones}
        {late && (
          <p className="pklate">
            <LateWarning text={late} />
          </p>
        )}
      </div>
      {!phone && weekToggle}
    </div>
  );
  // The one filled button, always in the same slot: it names the next step, and once there's a place, where Add goes.
  const goLabel = note
    ? `Save as a note${note.home ? ` on ${note.label}` : ''}`
    : shown === undefined
      ? 'Choose where it goes'
      : `Add to ${placeName(shown)}${carried ? ' again' : ''}${toWeek ? (weekNames ? (s.week === 'next' ? ` and ${afterSaid}` : ' and the plan') : ` and ${s.week} week`) : ''}`;
  const openPicker = () => {
    pickRef.current?.focus();
    pickRef.current?.click();
  };
  const goButton = item && (
    // Outlined while the delete question has the one filled button.
    <Button ref={addRef} variant={delAsk ? 'secondary' : 'primary'} className="pxgo" type="button" {...(phone || delAsk ? {} : { 'aria-keyshortcuts': 'Enter' })} onClick={() => (note ? saveNote(note) : shown === undefined ? openPicker() : void send(shown))}>
      {/* Drawn again when the label changes, which fades it in place. */}
      <span key={goLabel} className="pxgolabel">
        {goLabel}
      </span>
    </Button>
  );
  // Time saves as it moves, so the item keeps it however it's handled.
  const slider = (
    <EstimateSlider
      label="Time"
      data-tour="process-time"
      value={est}
      onChange={(m) => {
        setS({ ...s, est: m });
        if (item) void save({ estimate_min: m || null }, [], `estimate:${item.id}`);
      }}
    />
  );
  const itemCard = () =>
    current && (
      <Item
        task={current}
        phone={phone}
        editing={editing}
        setEditing={(next, saved) => (next ? setEditing(next) : closeEditing(saved))}
        titleRef={titleRef}
        dateRef={dateRef}
        detailsRef={detailsRef}
        dated={dated}
        cut={cutShares.includes(current.id)}
        save={save}
        pending={pending}
        onAttachment={(reverse) => {
          keepReverse(current.id, reverse);
          // One added is a change for the undo history too, which has only to find it still there. One removed has its own
          // toast's Undo.
          const change = { name: 'Save', words: `Saved ${name}.`, subject: { type: 'task' as const, id: current.id }, reverse: { writes: [reverse] } };
          if (reverse.fields.deleted_at) log.current.push({ item: current.id, change: { ...change, wrote: [{ ...reverse, fields: { deleted_at: null } }] } });
        }}
        undo={() => void undoRef.current()}
        shortcut={(k) => keyshortcuts(k, keysOn)}
        slider={slider}
        went={went}
        when={onCalendar}
        known={tags?.tags ?? []}
        colourOf={tagColour}
        onTags={(next) => void saveTags(next)}
      />
    );
  const askDelete = (from: HTMLElement | null = moreRef.current) => {
    setMore(false);
    setDelAsk(true);
    backRef.current = from;
    // The question puts focus on its Cancel, which puts it back on More, or where Option D was pressed.
    refocus.current = null;
  };
  const cancelDelete = () => {
    setDelAsk(false);
    refocus.current = backRef.current?.isConnected ? 'back' : 'more';
  };
  const deleteAsk = (
    <DeleteQuestion what={name} onYes={remove} onCancel={cancelDelete}>
      {block && `Its block${blockAt} comes off the calendar.`}
    </DeleteQuestion>
  );
  const moreButton = (
    <Button
      ref={moreRef}
      size="compact"
      icon="more"
      type="button"
      aria-label={`More for ${name}`}
      aria-haspopup={phone ? 'dialog' : 'menu'}
      aria-expanded={more}
      onClick={(event) => openMore(event.currentTarget)}
    >
      More
    </Button>
  );
  const markDoneButton = (
    <Button size="compact" icon="done" type="button" {...keyed('F')} onClick={markDone}>
      Mark done
    </Button>
  );
  const laterButton = canLater && (
    <Button size="compact" type="button" {...keyed('L')} onClick={() => setLatering(true)}>
      Later
    </Button>
  );
  const skipButton = (
    <Button size="compact" type="button" {...keyed('S')} onClick={skip}>
      Skip
    </Button>
  );
  // The tag filter's slot, as on the Inbox, its count where the card is in the walk.
  const tagColour = (tag: string) => colourOf(tag, data.settings);
  const slotted = (known?.length ?? 0) > 0 || !!filter;
  const slot = slotted && (
    <TagFilter
      filter={filter}
      onChange={retarget}
      known={known ?? []}
      here={hereCounts(data.inbox.map((i) => i.tags))}
      shown={at}
      total={total}
      colourOf={tagColour}
      phone={phone}
      statusId={statusId}
      notice={tagged.notice}
    />
  );
  const counter = !filter && <span className="small quiet">{pos}</span>;
  // After the last item with the chosen tags: what else waits, and a way on through it.
  const ended =
    !item && filter ? (
      <WalkEnd
        text={`${total > 0 ? `That's every ${tagsNamed(filter)} item.` : nothingTagged('the Inbox', filter)}${waiting ? ` ${waiting} more ${waiting === 1 ? 'is' : 'are'} waiting in the Inbox.` : ''}`}
        onKeepGoing={waiting ? () => retarget(null) : undefined}
      />
    ) : null;
  const weekKeys: [string, string][] = dayed ? [] : [['W', weekNames?.[0] ?? 'This week'], ['N', weekNames?.[1] ?? 'Next week']];
  const allKeysSheet = allKeys && <AllKeys cap={cap} week={weekKeys} later={laterOn} onClose={() => setAllKeys(false)} />;

  if (phone) {
    // The place, its line and the week: pinned above the filled button when they fit, else after the card.
    const decision = (
      <div className="pxdecide">
        {picker}
        {placeLine}
        {weekToggle}
      </div>
    );
    return (
      <div ref={ref} className={big ? 'pxflow big' : 'pxflow'} role="dialog" aria-modal="true" aria-label="Process Inbox" aria-describedby={slotted ? statusId : undefined} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="pxtop">
          {exit}
          {slot}
          {counter}
          <span className="pxbar" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </span>
        </div>
        {item ? (
          <>
            <div className="pxscroll">
              {itemCard()}
              {!full && decision}
            </div>
            <div className="pxthumb" data-dock>
              {full && decision}
              {goButton}
              {delAsk ? (
                deleteAsk
              ) : (
                // With Later, its four choices sit two by two.
                <div className={laterButton ? 'pxacts pxacts4' : 'pxacts'}>
                  {/* Four with icons don't fit a phone's width, so Undo keeps only its icon. */}
                  <Button variant="icon" label="Undo and go back" type="button" disabled={!back && !itemEdits.length} onClick={() => void undo()} icon="undo" />
                  {skipButton}
                  {markDoneButton}
                  {laterButton}
                  {moreButton}
                </div>
              )}
            </div>
            {choosing && <BacklogSheet goals={data.backlogs} dateOff={dateOff} last={lastBacklog} onAdd={(id) => void file(id)} onClose={closeChooser} />}
            {latering && <LaterSheet settings={data.settings} today={today} dateOff={dayOff} onLater={toLater} onClose={closeLater} />}
            {noting && attachList && (
              <Sheet label="Attach note to" tall className="pksheet" onClose={closeNoting}>
                {attachList}
              </Sheet>
            )}
            {more && (
              <Sheet label={`More for ${name}`} title="More" onClose={() => setMore(false)}>
                <Button variant="destructive" icon="bin" type="button" onClick={() => askDelete()}>
                  Delete…
                </Button>
              </Sheet>
            )}
            {homeForm}
          </>
        ) : (
          ended
        )}
      </div>
    );
  }

  const legend: (readonly [string, string])[] = delAsk
    ? [['esc', 'Cancel']]
    : [
        ['↩', note ? 'Save' : shown === undefined ? 'Choose' : 'Add'],
        [cap('S'), 'Skip'],
        [cap('F'), 'Mark done'],
        ...(canLater ? [[cap('L'), 'Later'] as const] : []),
        [cap('Z'), 'Undo'],
        [cap('H'), 'All keys'],
      ];
  return (
    // A press on the veil around the card closes Process, as Exit does.
    <div className="pxwrap" onMouseDown={(event) => event.target === event.currentTarget && !aimedAtLastCard(event) && close()}>
      <div
        ref={ref}
        className="pxcard"
        role="dialog"
        aria-modal="true"
        aria-label="Process Inbox"
        aria-describedby={slotted ? statusId : undefined}
        tabIndex={-1}
        onKeyDownCapture={onEnter}
        onPointerDownCapture={() => void (entered.current = false)}
        onKeyDown={onKeyDown}
        onFocus={(event) => setInField(isField(event.target))}
      >
        <div className="pxtop">
          <Button size="compact" type="button" label="Undo and go back" disabled={!back && !itemEdits.length} onClick={() => void undo()} icon="undo" {...keyed('Z')}>
            Undo
          </Button>
          {slot}
          {counter}
          <span className="pxbar" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </span>
          {stretch && <span className="small quiet">{`Planning ${formatDate(stretch.start)} to ${formatDate(stretch.end)}`}</span>}
          {exit}
        </div>
        {item ? (
          <>
            {itemCard()}
            {homeForm || chooser || noter || laterChooser || (
              <>
                <h2 className="pxask">Where does it go?</h2>
                {picker}
                {placeLine}
                {goButton}
                <div className="pxfoot">
                  {delAsk ? (
                    deleteAsk
                  ) : (
                    <div className="row pxchoices">
                      {skipButton}
                      {markDoneButton}
                      {laterButton}
                      {moreButton}
                    </div>
                  )}
                  <Legend keys={legend} />
                </div>
              </>
            )}
          </>
        ) : (
          ended
        )}
        {more && (
          <Menu
            label={`More for ${name}`}
            entries={moreEntries}
            at={moreAt.current}
            onChoose={(id) => (id === 'delete' ? askDelete() : openAllKeys())}
            onClose={closeMore}
          />
        )}
        {allKeysSheet}
      </div>
    </div>
  );
}

/** After the last item with the chosen tags: what's said, and Show all and keep going, focused, while others wait. */
function WalkEnd(props: { text: string; onKeepGoing: (() => void) | undefined }) {
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => go.current?.focus(), []);
  return (
    <div className="pxend stack8">
      <p role="status">{props.text}</p>
      {props.onKeepGoing && (
        <Button ref={go} variant="primary" type="button" onClick={props.onKeepGoing}>
          Show all and keep going
        </Button>
      )}
    </div>
  );
}

/**
 * Whether a press was aimed at the card that has just gone. The next one can be shorter, which leaves the veil under a
 * pointer still clicking where Mark done was. It's a later press of a run, as the system counts a double click, or one
 * made while the last card is still on its way off.
 */
const aimedAtLastCard = (event: { detail: number }) => event.detail > 1 || !!document.querySelector('.pxghost');

/** Below a button, where its menu hangs. */
const below = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4 };
};

/**
 * Whether the phone's whole decision fits pinned in the thumb bar: a portrait screen at least 700pt tall, at the default
 * text size or smaller. A shorter screen, such as the iPhone SE's, landscape and larger text pin less. While held, the
 * answer stays as it was.
 */
function useFullBar(phone: boolean, ref: RefObject<HTMLElement | null>, held: boolean) {
  const fits = () => {
    // Body text, 17pt at the default size, which the phone's text size setting scales.
    const body = parseFloat(getComputedStyle(ref.current ?? document.querySelector('[data-layout]') ?? document.body).fontSize) || 17;
    // The page's height, which the keyboard leaves alone: iOS takes innerHeight down as it comes (app/keyboard.ts).
    const height = Math.max(window.innerHeight, document.documentElement.clientHeight);
    return height >= 700 && height > window.innerWidth && body <= 17.5;
  };
  // Known from the first draw, so the place field isn't drawn in one place and then moved, losing focus.
  const [full, setFull] = useState(() => phone && fits());
  useLayoutEffect(() => {
    if (!phone || held) return;
    const read = () => setFull(fits());
    read();
    window.addEventListener('resize', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      window.removeEventListener('resize', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [phone, held]);
  return full;
}

