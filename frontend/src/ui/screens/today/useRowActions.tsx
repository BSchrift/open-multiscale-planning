// What a row of a day's list does besides its tick. Dragged onto the day, held first on phone and at once with a mouse,
// it's placed where it's let go, its ghost saying the hours it would take; a drop on a block asks first, as Unscheduled's
// rows do. On desktop a right-click, or Shift-F10 or the menu key on its name, opens Mark done, Schedule
// (the suggested times, and Choose a time) and Move to (Tomorrow, the week's other days, and Pick a day in the popup). A
// row under No day yet does the same, with Today to move to, and so does one here only because it's due soon, which ends in
// Add day too. One that can't have a day has no Move to, such as a repeating
// task, whose days are its schedule's: a day would replace the repeat.

import { useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { addDays, formatTimeOfDay, formatWeekdayLong, today, weekStart } from '../../../core/dates';
import { canHaveDay, onDayList } from '../../../core/dayList';
import type { DayBlock, DayListRow } from '../../../core/dayList';
import type { Slot } from '../../../core/slots';
import type { LocalDate, Task } from '../../../core/types';
import { useNav } from '../../app/nav';
import { useApp } from '../../app/store';
import { GiveDay } from '../../components/day/GiveDay';
import { useDayTick } from '../../components/day/useDayTick';
import { useFocusLanding } from '../../components/useFocusLanding';
import { Menu, nativeMenu } from '../../components/Menu';
import type { MenuEntry } from '../../components/Menu';
import { useOpenTask } from '../../components/task/TaskName';
import { dayName, dragCard } from '../../components/weekgrid';
import { useLanding } from '../week/landing';
import { useWeekActions } from '../week/useWeekActions';
import { useToSchedule } from './ToSchedule';

/** Where the menu opens from the keys: this far in from the name's left, under it. */
const MENU_INSET = 24;

/** `blocks` are the ones the list is drawn from. */
export function useRowActions(date: LocalDate, blocks: readonly DayBlock[]) {
  const { clock, layout, platform } = useApp();
  const nav = useNav();
  const open = useOpenTask();
  const act = useWeekActions();
  const ticks = useDayTick();
  const land = useFocusLanding();
  const lane = useToSchedule(date);
  const { landing, takeOff, asking } = useLanding(lane?.model.blocks ?? [], lane?.week ?? weekStart(date));
  const [menu, setMenu] = useState<{ row: DayListRow; at: { x: number; y: number }; from: HTMLElement } | null>(null);
  const on = today(clock);

  const place = async (task: Task, slot: Slot) => {
    if (!lane) return;
    const { go, off } = await landing(task.title, slot);
    if (go && (await act.place(lane.model.itemFor(task), slot))) takeOff(off);
  };
  const offers = (task: Task) => (lane ? lane.model.itemFor(task).offers.filter((o) => o.date >= on) : []);
  // Tomorrow, then the rest of the week after it.
  const days = Array.from({ length: 7 }, (_, n) => addDays(on, n + 1)).filter((d, n) => n === 0 || weekStart(d) === weekStart(on));
  // A task with no day can be moved to today too.
  const daysOf = (task: Task) => [
    ...(onDayList(task, clock) ? [] : [{ id: `day:${on}`, label: 'Today' }]),
    ...days.map((d, n) => ({ id: `day:${d}`, label: n === 0 ? 'Tomorrow' : formatWeekdayLong(d) })),
  ];
  const entries = (task: Task): MenuEntry[] => [
    { id: 'done', label: 'Mark done', icon: 'done' },
    {
      id: 'schedule',
      label: 'Schedule',
      icon: 'calendar',
      submenu: [
        ...offers(task).map((o, i) => ({ id: `at:${i}`, label: `${o.date === on ? 'Today' : o.date === days[0] ? 'Tomorrow' : dayName(o.date)}, ${formatTimeOfDay(o.start)}` })),
        { id: 'choose', label: 'Choose a time…' },
      ],
    },
    ...(canHaveDay(task, blocks)
      ? [{ id: 'move', label: 'Move to', icon: 'week' as const, submenu: [...daysOf(task), 'separator' as const, { id: 'pick', label: 'Pick a day…' }] }]
      : []),
  ];
  const rowAt = (id: string) => document.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
  // On to the row after one that goes, or the one before, or with neither the list's heading, a button on phone.
  const onward = (li: Element | null) => {
    const next = li?.nextElementSibling ?? li?.previousElementSibling;
    const head = li?.closest('.dlcol, .dlband')?.querySelector<HTMLElement>('.dlfold, .dlt');
    land(() => next?.querySelector<HTMLElement>('.dlname') ?? head);
  };
  const choose = (row: DayListRow, id: string, from: HTMLElement) => {
    const { task } = row;
    // Done, placed or moved, the row goes: focus goes on to the next one's name, or the one before.
    if (id !== 'choose' && id !== 'pick') onward(from.closest('li'));
    if (id === 'done') void ticks.tick(row);
    else if (id === 'choose') nav.go('week', { place: task.id });
    else if (id === 'pick') open(task.id);
    else if (id.startsWith('at:')) {
      const slot = offers(task)[Number(id.slice(3))];
      if (slot) void place(task, slot);
    } else if (id.startsWith('day:')) void act.giveDay(task, id.slice(4));
  };
  const openMenu = (row: DayListRow, at: { x: number; y: number }, from: HTMLElement) => {
    if (platform.showMenu) void platform.showMenu(nativeMenu(entries(row.task))).then((id) => id && choose(row, id, from));
    else setMenu({ row, at, from });
  };
  const close = () => {
    menu?.from.focus({ preventScroll: true });
    setMenu(null);
  };

  return {
    /** One on the list only because it's due ends in Add day, as the rows with no day do: it isn't planned for this one. */
    end: (row: DayListRow) =>
      row.unplanned && !row.done && date >= on && canHaveDay(row.task, blocks) ? (
        <GiveDay
          task={row.task}
          week={weekStart(date)}
          today={on}
          day={date}
          onGive={(to) => (to === date ? land(() => rowAt(row.task.id)?.querySelector<HTMLElement>('.dlname')) : onward(rowAt(row.task.id)))}
          onUndone={() => land(() => rowAt(row.task.id)?.querySelector<HTMLElement>('.giveday button'))}
        />
      ) : null,
    /** The week's tasks with no day, for the end of the list (useNoDay). */
    noDay: lane?.model.noDay ?? [],
    /**
     * A press on a row: dragged onto the day, it's placed there. A press on its circle is the tick's. None until the
     * week's free time is read, which a drop is measured against.
     */
    press: lane
      ? (e: ReactPointerEvent<HTMLElement>, row: DayListRow) => {
          if ((e.target as Element).closest('input')) return;
          const item = lane.model.itemFor(row.task);
          dragCard(e, { length: item.length, offers: [] }, lane.model.ctx, { preview: () => undefined, drop: (slot) => void place(row.task, slot), haptic: platform.haptic, range: true });
        }
      : undefined,
    /** A right-click, on desktop. */
    menu:
      layout === 'phone'
        ? undefined
        : (e: MouseEvent<HTMLElement>, row: DayListRow) => {
            e.preventDefault();
            openMenu(row, { x: e.clientX, y: e.clientY }, e.currentTarget);
          },
    /** Shift-F10 or the menu key on its name, on desktop. */
    menuKey:
      layout === 'phone'
        ? undefined
        : (e: KeyboardEvent<HTMLElement>, row: DayListRow) => {
            if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            openMenu(row, { x: r.left + MENU_INSET, y: r.bottom }, e.currentTarget);
          },
    shown: (
      <>
        {asking}
        {menu && (
          <Menu
            label={menu.row.task.title}
            entries={entries(menu.row.task)}
            at={menu.at}
            onClose={close}
            onChoose={(id) => {
              close();
              choose(menu.row, id, menu.from);
            }}
          />
        )}
      </>
    ),
  };
}
