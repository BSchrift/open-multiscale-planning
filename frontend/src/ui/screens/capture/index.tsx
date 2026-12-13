// Capture: one field, with Time, the estimate, right under it. Enter saves to the Inbox and Esc cancels. Add details is
// optional and folded away: Send to, where choosing a project, and then one of its milestones, or One offs skips the
// Inbox, then Tags, then a description, in which Enter makes a new line and ⌘Enter saves, then attachments, which
// upload once the task is saved. A goal's backlog can take it straight away too, with no milestone. Tags typed in the
// line, and the Saves as line under it, are tags.tsx's.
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
// On phone it's a sheet, which a drag down from its top closes, as a tap outside it does.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { addToBacklog, backlogTitle, isBacklog } from '../../../core/backlog';
import { placeBlock } from '../../../core/blocks';
import { captureTitle, MAX_TITLE } from '../../../core/captureTitle';
import { addWeeks, formatTimeOfDay, nowInstant, thisWeek } from '../../../core/dates';
import { perf } from '../../../core/perf';
import type { PlanChange, RecordWrite } from '../../../core/plan';
import { inboxCount, openTasks } from '../../../core/queries';
import { listRecords, setWeekPick } from '../../../core/records';
import { GRID, slotInstants } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import type { Fields, LocalDate, Minutes } from '../../../core/types';
import { recorded } from '../../../core/undo';
import type { Layout, ScreenProps } from '../../app/registry';
import { useLargeText } from '../../app/largeText';
import { useNav } from '../../app/nav';
import { useApp, useMutation, useQuery, useToday } from '../../app/store';
import type { BlockKind } from '../../components/blocks/describe';
import { DraftAttachments, recordOf } from '../../components/attachments/Attachments';
import { dragToClose } from '../../components/dragToClose';
import { dayWord } from '../../components/blocks/describe';
import type { NewAttachment } from '../../components/attachments/Attachments';
import { EstimateSlider } from '../../components/EstimateSlider';
import { WeekPills } from '../../components/ds/WeekPills';
import type { WeekChoice } from '../../components/ds/WeekPills';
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
import { Icon } from '../../components/ds/Icon';
import { openFindable, search } from './existing';
import { CaptureLine, useCaptureTags } from './tags';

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
  hint?: string | undefined;
  /** A hint that only informs, drawn quieter than Fits. */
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

function fieldsFor(title: string, where: string, milestone: string, est: Minutes, notes: string, today: LocalDate): Fields<'task'> {
  const described = notes.trim() ? { notes } : {};
  if (where === ONE_OFFS) return { ...oneOffFields({ ...emptyDraft(today), title, estimate: est }, today), ...described };
  if (where) return { kind: 'project', project_id: where, milestone_id: milestone || null, title, estimate_min: est || null, ...described };
  return { kind: 'inbox', title, estimate_min: est || null, ...described };
}

export default function Screen(props: ScreenProps) {
  return <Capture layout={props.layout} close={props.close} finder={useOwnFinder()} untagged={props.params.from === 'outside'} />;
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

/** Untagged: opened from outside the app, as by the Capture control, so it never takes the tag filter's tags. */
export function Capture(props: { layout: Layout; close(): void; slot?: CaptureSlot | undefined; finder?: TaskFinder | undefined; untagged?: boolean | undefined }) {
  const { layout, close, slot } = props;
  const today = useToday();
  const toast = useToast();
  const { platform, clock } = useApp();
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
    setLit(0);
    slot?.onName?.(value);
    perf.stopAfterPaint('capture.key');
  };
  const [details, setDetails] = useState(false);
  const [where, setWhere] = useState('');
  const [milestone, setMilestone] = useState('');
  // Once Send to is a project or One offs, the task can go in this week or next too. An Inbox item gets its week when
  // it's processed, a backlog task waits for its project, and one captured into a time on the calendar has its time.
  const [week, setWeek] = useState<WeekChoice>(null);
  const weekable = !slot && (where === ONE_OFFS || (!!where && !where.startsWith(BACKLOG)));
  const chosenWeek = weekable ? week : null;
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
  // With a time, Time is the block's length, which the calendar keeps, never under a quarter hour.
  const est = slot ? slot.slot.end - slot.slot.start : estimate;
  const setTime = (minutes: Minutes) => (slot ? slot.onLength(Math.max(GRID, minutes)) : setEstimate(minutes));
  const [notes, setNotes] = useState('');
  const [drafts, setDrafts] = useState<NewAttachment[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [fade, setFade] = useState(false);
  const ids = { field: useId(), where: useId(), milestone: useId() };
  const save = useMutation(async (w, fields: Fields<'task'>, drafts: readonly NewAttachment[], at: Slot | undefined, into: WeekChoice) => {
    const goal = where.startsWith(BACKLOG) ? where.slice(BACKLOG.length) : null;
    const task = goal ? await addToBacklog(w, goal, { ...fields, ...tagged.fields }, clock) : await w.create('task', { ...fields, ...tagged.fields });
    // Each attachment goes in with the task; a photo's bytes are kept once both are saved.
    const kept: [string, Blob][] = [];
    const attached: string[] = [];
    for (const a of drafts) {
      const id = await w.create('attachment', { task_id: task, ...recordOf(a) });
      attached.push(id);
      if (a.kind === 'photo') kept.push([id, a.file]);
    }
    const placed = at ? await placeBlock(w, task, slotInstants(at, clock.zone()), clock) : null;
    // Next week is the same pick, dated a week later. With no estimate it counts as Process counts it: an hour in a
    // project, half an hour in One offs.
    const pickWeek = into && addWeeks(thisWeek(clock), into === 'next' ? 1 : 0);
    if (pickWeek) await setWeekPick(w, pickWeek, task, fields.estimate_min || (fields.kind === 'project' ? 60 : 30));
    // Undo takes away what this made: the block, the attachments and the task.
    const gone = { deleted_at: nowInstant(clock) };
    const undo: PlanChange = {
      writes: [
        ...(placed?.writes ?? []),
        ...attached.map((id): RecordWrite => ({ type: 'attachment', id, fields: gone })),
        { type: 'task', id: task, fields: gone },
      ],
    };
    return { waiting: await inboxCount(w.sql), kept, task, undo: await recorded(w.sql, undo) };
  });

  const project = projects.find((p) => p.id === where)?.title;
  const goal = goals.find((g) => `${BACKLOG}${g.id}` === where)?.title;
  const ms = milestones.find((m) => m.id === milestone)?.title;
  const place = where === ONE_OFFS ? 'One offs' : goal ? `the backlog for ${goal}` : project ? (ms ? `${project}, ${ms}` : project) : 'Inbox';
  // Where it saves, with the week once one is chosen, since that's all that shows once the details are hidden.
  const savesTo = `${place}${chosenWeek ? `, ${chosenWeek} week` : ''}`;
  const phone = layout === 'phone';
  const big = useLargeText();

  useEffect(() => {
    if (!saved) return;
    const timers = [setTimeout(() => setFade(true), SAVED_MS), setTimeout(close, SAVED_MS + FADE_MS)];
    return () => timers.forEach(clearTimeout);
  }, [saved, close]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = captureTitle(tagged.title);
    if (!title || saved || save.pending) return;
    const done = await save.run(fieldsFor(title, where, milestone, est, notes, today), drafts, slot?.slot, chosenWeek);
    if (done === undefined) return perf.cancel('capture.save');
    const { waiting, kept, task, undo } = done;
    for (const [id, file] of kept) await platform.files.put(id, file);
    if (slot) {
      const at = slot.slot;
      toast.show(`Saved to ${place}, ${at.date === today ? '' : `${dayWord(at.date, today)}, `}${slotRange(at)}`, {
        step: { name: 'Save', subject: { type: 'task', id: task }, ...undo },
      });
      perf.stopAfterPaint('capture.save');
      close();
      return;
    }
    const message = where ? `Saved to ${savesTo}` : phone ? 'Saved to Inbox' : `Saved to Inbox, ${waiting} waiting`;
    if (phone) {
      toast.show(message);
      close();
    } else {
      setText('');
      setNotes('');
      setDrafts([]);
      setSaved(message);
    }
    perf.stopAfterPaint('capture.save');
  };

  // The tags typed in the line and picked besides, which the new task gets.
  const tagged = useCaptureTags({ text, type, phone, untagged: !!props.untagged, save: () => form.current?.requestSubmit() });
  const whereSelect = (
    <select
      id={ids.where}
      className="field"
      value={where}
      onChange={(e) => {
        setWhere(e.target.value);
        setMilestone('');
        setWeek(null);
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
  const weekPills = weekable && <WeekPills className="stacked capweek" value={week} onChange={setWeek} />;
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
  const matches = finder && !details && !saved ? finder.find(typed) : [];
  const total = matches.reduce((n, g) => n + g.tasks.length, 0);
  const [listed, setListed] = useState(false);
  const listing = !!finder && (!!slot || (!!typed && (listed || total > 0)));
  if (!slot && listing !== listed) setListed(listing);
  const listShown = listing && !details && !saved;
  const slider = <EstimateSlider label="Time" value={est} onChange={setTime} {...(slot ? { onMove: setTime } : {})} />;
  // Under the name from the start, but in Add details on a draft, whose time already gives the length, and on phone
  // while the list is open, which needs the room above the keyboard.
  const [time, detailsTime] = slot || (phone && listing) ? [null, slider] : [slider, null];
  // Under the name: when the new task's block will be, and what it overlaps or why it moved.
  const when = slot && (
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
  const named = tagged.title;
  const taskChoice = (t: FoundTask): Choice => ({
    key: t.key,
    said: [t.title, t.where, t.meta, t.hint].filter(Boolean).join(', '),
    off: t.off,
    body: (
      <>
        <span className={`pkkind k-${LOOK[t.kind]}`} aria-hidden="true" />
        <span className="pkmain">
          <span className="pktitle">{mark(t.title, typed)}</span>
          <span className="pkmeta">{t.meta}</span>
        </span>
        {t.hint && !t.off && <span className={`pktag${t.quiet ? ' mute' : ''}`}>{t.hint}</span>}
      </>
    ),
  });
  const groups: ChoiceGroup[] = listShown
    ? [
        {
          key: NEW,
          // What Enter saves: the name, without the tags at its end.
          choices: [{ key: NEW, said: named ? `${newWords}: ${named}` : newWords, className: 'pknew', body: <span>{named ? `${newWords}: ${named}` : newWords}</span> }],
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
    if (tagged.onKeys(event)) return;
    if (listShown &&!event.altKey && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing) {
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
  // What a screen reader hears of the list, once typing pauses: how many match, and how many of them are drawn.
  const said = listShown && typed ? (total > MAX_SHOWN ? `${count(total)}, first ${MAX_SHOWN} shown` : count(total)) : '';
  const [heard, setHeard] = useState('');
  useEffect(() => {
    if (!said) {
      setHeard('');
      return;
    }
    const timer = setTimeout(() => setHeard(said), SAY_MS);
    return () => clearTimeout(timer);
  }, [said]);
  // While the caret is in a tag word, the list is of tags, in place of the tasks found, and then Saves as.
  const combo = (finder || tagged.open) && {
    role: 'combobox',
    autoComplete: 'off',
    'aria-expanded': listShown || tagged.open,
    'aria-autocomplete': 'list' as const,
    ...(tagged.open ? tagged.combo : listShown ? { 'aria-controls': listId, 'aria-activedescendant': optionId(listId, at) } : {}),
  };
  const list = (
    <>
      {tagged.list ||
        (listShown && (
          <SearchList id={listId} label="A new task or one you have" groups={groups} lit={at} onChoose={(c) => void pick(c.key)}>
            {/* The count is the live region's to say, so this isn't a row a screen reader steps onto. */}
            {total > MAX_SHOWN && (
              <div className="pkempty" aria-hidden="true">
                {`${total - MAX_SHOWN} more`}
              </div>
            )}
          </SearchList>
        ))}
      {/* Mounted empty from the start, as a live region that arrives already filled can go unread. */}
      {finder && (
        <span className="sr" aria-live="polite">
          {tagged.heard ?? heard}
        </span>
      )}
      {tagged.saves}
    </>
  );
  const detailsToggle = (className: string) => {
    const toggle = (
      <button className={className} type="button" aria-expanded={details} onClick={() => setDetails(!details)}>
        {details ? 'Hide details' : 'Add details'}
      </button>
    );
    return tagged.plusTag ? (
      <span className="caplinkrow">
        {toggle}
        {tagged.plusTag}
      </span>
    ) : (
      toggle
    );
  };

  if (picking) return null;
  if (phone) {
    return (
      // Listing on its own, it may rise higher above the keyboard; a draft's sheet keeps clear of the draft above it.
      <Sheet label="Capture" onClose={close} {...(listShown && !slot ? { className: 'caplisting' } : {})}>
        <form ref={form} className={`stack capform${listShown ? ' listing' : ''}${big ? ' big' : ''}`} onSubmit={submit}>
          {/* Its top, the grabber and the heading, drags the sheet down to close it. */}
          <div className="capgrab" onPointerDown={(e) => dragToClose(e, close)}>
            <div className="capgrabber" aria-hidden="true" />
            <label className="strong" htmlFor={ids.field}>
              Capture to {place}
            </label>
          </div>
          {when}
          <CaptureLine
            tags={tagged.line}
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
          {list}
          {time}
          <div>{detailsToggle('link')}</div>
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
              {weekPills}
              {tagged.field}
              {description}
              {attachments}
            </>
          )}
          {/* Cancel closes it as a tap outside or a drag down does, and takes away a draft waiting on the calendar. It's
              the way to close that a screen reader or a switch can reach. */}
          <div className="capbtns">
            <Button type="button" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" onPointerDown={saveTapped}>
              Save
            </Button>
          </div>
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
          <CaptureLine
            tags={tagged.line}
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
          {when}
          {list}
          {time && <div className="captime">{time}</div>}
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
              {weekPills}
              {tagged.field}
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
                  <span>Saves to {savesTo}</span>
                  {detailsToggle('capact')}
                </span>
                <span className="row capkeys">
                  <button className="capact" type="button" onClick={close}>
                    <kbd className="keycap" aria-hidden="true">
                      esc
                    </kbd>
                    Cancel
                  </button>
                  <button className={`capact${text.trim() ? ' ready' : ''}`} type="submit" onPointerDown={saveTapped}>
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
