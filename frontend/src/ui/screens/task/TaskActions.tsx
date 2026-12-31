// What can be done to a task from its popup, in the place a calendar's block puts its own section, opened anywhere
// else: Start now, a block for it from now, as Today's Next up starts one; Mark done, as its row's circle does, a
// repeating one off for this time only; and Schedule…, the times suggested for it this week, then Choose a time… to
// place it by hand on Week, as a block's Move… offers new times. Work that didn't get done has Drop, for a repeat its
// missed time only. A one off without a repeat, or a task in a goal's backlog, has Later, with its choices of when it
// comes back, and Bring back once it's Later. Each saves at once with Undo, as the popup's attachments do, rather than
// on Save. An Inbox item has Process, which opens Process on it in the popup's place, and Mark done: it gets a time once
// it has a home. A done task has Unmark done alone, which opens it again.

import { useContext, useEffect, useRef, useState } from 'react';
import { addDays, formatTimeOfDay, instantMs, localDate, nowInstant, thisWeek } from '../../../core/dates';
import { beforeThisWeek } from '../../../core/dayList';
import { canBeLater, canWait, isLater } from '../../../core/later';
import { laterTask, needsNewTime, taskBlocks } from '../../../core/queries';
import { queueItems } from '../../../core/queue';
import { isRepeating, planOf } from '../../../core/schedule';
import { isOpenTask } from '../../../core/tasks';
import type { Task } from '../../../core/types';
import { useLater } from '../../app/laterSetting';
import { useNav } from '../../app/nav';
import { useApp, useQuery } from '../../app/store';
import { DoneWhen, LeavePopup, UnmarkDone } from '../../components/blocks/BlockSection';
import { dayName } from '../../components/blocks/describe';
import { useBlockActions } from '../../components/blocks/useBlockActions';
import { Button } from '../../components/ds/Button';
import { Icon } from '../../components/ds/Icon';
import { LaterDateForm, laterEntries, LaterSheet, UNTIL_A_DATE, useLaterActions, useLaterChoices } from '../../components/later/LaterChoices';
import { Menu } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { useToast } from '../../components/Toast';
import { useFocusLanding } from '../../components/useFocusLanding';
import { useWeekActions } from '../week/useWeekActions';

/** Where Schedule…'s choices open: this far below the button, as Move…'s do. */
const MENU_GAP = 8;
const CHOOSE = 'schedule:choose';

export function TaskActions(props: { task: Task }) {
  const { task } = props;
  const { clock, layout } = useApp();
  const nav = useNav();
  const toast = useToast();
  const blocks = useBlockActions();
  const week = useWeekActions();
  const leave = useContext(LeavePopup);
  // A control that takes itself away, such as Start now once it's counting, lands focus on the section, or on the
  // popup's name once the section has gone with the task dropped.
  const land = useFocusLanding();
  const ref = useRef<HTMLElement>(null);
  const scheduleButton = useRef<HTMLButtonElement>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const open = isOpenTask(task);
  const timed = open && task.kind !== 'inbox';
  const phone = layout === 'phone';
  // One due within days would come straight back.
  const laterable = useLater() && open && canBeLater(task) && canWait(task, localDate(clock.now(), clock.zone()));
  const asLater = useQuery(
    (sql, clock) => (laterable ? laterTask(sql, { id: task.id, this_week: thisWeek(clock), now: nowInstant(clock) }) : Promise.resolve(undefined)),
    [laterable, task.id],
  ).data;
  const choices = useLaterChoices();
  const later = useLaterActions();
  const laterButton = useRef<HTMLButtonElement>(null);
  const [laterAt, setLaterAt] = useState<{ x: number; y: number } | null>(null);
  const [laterSheet, setLaterSheet] = useState(false);
  const [laterDate, setLaterDate] = useState(false);
  // A block of its own already counting needs no other.
  const counting = useQuery(
    (sql, clock) =>
      timed
        ? taskBlocks(sql, { task_id: task.id }).then((bs) => bs.some((b) => !!b.started_at && !b.ended_at && instantMs(b.start) <= clock.now() && clock.now() < instantMs(b.end)))
        : Promise.resolve(false),
    [timed, task.id],
  ).data;
  // Its last time that didn't get done, which Drop gives up: for a repeat, that's all it gives up. A task whose day went by
  // last week is left over too.
  const missed = useQuery(
    async (sql, clock) => (timed ? queueItems((await needsNewTime(sql)).filter((q) => q.id === task.id), [], [], clock).at(-1) : undefined),
    [timed, task.id],
  ).data;
  const leftOver = timed && (!!missed || (!isRepeating(task) && beforeThisWeek([task], [], clock).length > 0));
  // The week is read only once Schedule… is pressed, for its suggested times, and its code loads then too, as Week's
  // does, rather than with the app.
  const model = useQuery(async (sql, clock) => {
    if (!menuAt) return undefined;
    const { loadWeek, weekModel } = await import('../week/data');
    return weekModel(await loadWeek(sql, clock, thisWeek(clock)), clock);
  }, [!!menuAt]).data;
  const item = menuAt && model ? model.itemFor(task) : undefined;
  // None before the day it's planned for: planned after this week, it has no time here, as Unscheduled would leave it
  // out. Its deadline keeps none away, since it can be done early.
  const from = planOf(task)?.from;
  const offers = item ? item.offers.filter((o) => !from || o.date >= from) : [];
  // A time as Move… says one: Today or Tomorrow by name, another day by its date, and when it starts.
  const today = localDate(clock.now(), clock.zone());
  const dayOf = (date: string) => (date === today ? 'Today' : date === addDays(today, 1) ? 'Tomorrow' : dayName(date));
  const entries: MenuEntry[] = item
    ? [
        ...offers.map((o, i) => ({ id: `schedule:${i}`, label: `${dayOf(o.date)}, ${formatTimeOfDay(o.start)}`, icon: 'calendar' as const })),
        // Week would close a flow it opened over, such as planning's, so there it offers only the suggested times.
        ...(model!.canChoose(task.id) && !nav.flow ? ([...(offers.length ? ['separator' as const] : []), { id: CHOOSE, label: 'Choose a time…', icon: 'week' as const }] as const) : []),
      ]
    : [];
  const empty = !!item && entries.length === 0;
  useEffect(() => {
    if (!empty) return;
    setMenuAt(null);
    toast.show(`No open time fits ${task.title} this week.`);
  }, [empty, task.title, toast]);

  const landHere = () => {
    const name = ref.current?.closest('.taskpop')?.querySelector<HTMLElement>('h2') ?? null;
    land(() => ref.current ?? name);
  };
  const openMenu = () => {
    const r = scheduleButton.current!.getBoundingClientRect();
    setMenuAt({ x: r.left, y: r.bottom + MENU_GAP });
  };
  const closeMenu = () => {
    setMenuAt(null);
    scheduleButton.current?.focus();
  };
  // Later's choices open as a menu on desktop and a sheet on phone. Saved, the button turns to Bring back, or back to
  // Later, and keeps focus: it's never disabled while it saves, since a browser takes focus off a disabled button.
  const openLater = () => {
    if (phone) return setLaterSheet(true);
    const r = laterButton.current!.getBoundingClientRect();
    setLaterAt({ x: r.left, y: r.bottom + MENU_GAP });
  };
  const closeLater = () => {
    setLaterAt(null);
    setLaterSheet(false);
    laterButton.current?.focus();
  };
  const chooseLater = async (id: string) => {
    closeLater();
    if (id === UNTIL_A_DATE) return setLaterDate(true);
    const choice = choices.find((c) => c.id === id);
    if (choice) await later.later(task, choice.until);
  };
  const choose = (id: string) => {
    closeMenu();
    if (id === CHOOSE) {
      if (leave?.() ?? true) nav.go('week', { place: task.id });
      return;
    }
    const slot = offers[Number(id.slice('schedule:'.length))];
    if (item && slot) void week.place(item, slot);
  };

  if (task.done_at)
    return (
      <section ref={ref} className="taskacts" aria-label="Actions" tabIndex={-1}>
        <div className="row blocksecacts">
          <UnmarkDone
            onClick={() => {
              landHere();
              void week.unmarkDone(task);
            }}
          />
          <DoneWhen at={task.done_at} />
        </div>
      </section>
    );
  if (!open) return null;

  return (
    <section ref={ref} className="taskacts" aria-label="Actions" tabIndex={-1}>
      <div className="row blocksecacts">
        {task.kind === 'inbox' && (
          <Button size="compact" type="button" onClick={() => (leave?.() ?? true) && nav.openOverlay('process', { item: task.id })}>
            Process
          </Button>
        )}
        {timed && !counting && (
          // Outlined, as the other actions are: Save is the popup's one filled button.
          <Button
            size="compact"
            type="button"
            disabled={blocks.pending}
            onClick={() => {
              landHere();
              void blocks.startTask(task);
            }}
          >
            Start now
          </Button>
        )}
        <Button
          size="compact"
          type="button"
          onClick={() => {
            landHere();
            void week.markDone(task);
          }}
        >
          <Icon name="done" size={16} />
          Mark done
        </Button>
        {laterable &&
          asLater &&
          (isLater(asLater, today) ? (
            <Button ref={laterButton} size="compact" type="button" onClick={() => void later.bringBack(task)}>
              Bring back
            </Button>
          ) : (
            <Button
              ref={laterButton}
              size="compact"
              type="button"
              aria-haspopup={phone ? 'dialog' : 'menu'}
              aria-expanded={phone ? laterSheet : !!laterAt}
              onClick={openLater}
            >
              Later
              <Icon name="chevron-down" size={16} />
            </Button>
          ))}
        {timed && (
          <Button ref={scheduleButton} variant="quiet" size="compact" type="button" aria-haspopup="menu" aria-expanded={!!menuAt} onClick={openMenu}>
            Schedule…
          </Button>
        )}
        {leftOver && (
          <Button size="compact" type="button" onClick={() => void week.drop(task, missed, landHere)}>
            Drop
          </Button>
        )}
      </div>
      {laterDate && (
        <LaterDateForm
          title={task.title}
          onSave={(until) => later.later(task, until)}
          onClose={() => {
            setLaterDate(false);
            laterButton.current?.focus();
          }}
        />
      )}
      {menuAt && entries.length > 0 && <Menu label="Schedule" entries={entries} at={menuAt} onChoose={choose} onClose={closeMenu} />}
      {laterAt && <Menu label="Later" entries={laterEntries(choices)} at={laterAt} onChoose={(id) => void chooseLater(id)} onClose={closeLater} />}
      {laterSheet && <LaterSheet choices={choices} onChoose={(id) => void chooseLater(id)} onClose={closeLater} />}
    </section>
  );
}
