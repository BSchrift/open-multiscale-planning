// What's waiting in the Inbox, in added order with those given a day first, as rows of one card that end clean: the whole
// row opens the item's popup, to rename it, write its description or Process it. Process for one item is also a long
// press on phone or a right-click on desktop, whose menu has Process, Open and Delete…, which asks in place; on phone a
// swipe, and a button only screen readers reach, say the same, since WebKit doesn't reliably offer custom actions on web
// content. Select ticks many items and gives them all a home at once, so a long Inbox takes a few actions rather than a
// card each. A page can put its own controls at the start of the Select row (lead) and after it (trail). The Inbox, the Plan screen and planning's Inbox step show it. Given colourOf, each row's tags
// show at the end of its meta line; with the tag filter on, the rows given are the ones shown, so Select all reaches only
// those, and says so.

import { useRef, useState } from 'react';
import type { MouseEvent, PointerEvent, ReactNode } from 'react';
import { formatMinutes, localDate } from '../../../core/dates';
import { whenWords } from '../../../core/dayWords';
import { deleteTasks } from '../../../core/tasks';
import { datedFirst } from '../../../core/queries';
import type { InboxRow } from '../../../core/queries';
import { tagsShown } from '../../../core/tags';
import type { TagColour, TagFilter } from '../../../core/tags';
import { recorded } from '../../../core/undo';
import { useLargeText } from '../../app/largeText';
import { useApp, useMutation, useToday } from '../../app/store';
import { dayWord, formatRange } from '../blocks/describe';
import { TaskName, useOpenTask } from '../task/TaskName';
import { useToast } from '../Toast';
import { useFocusLanding } from '../useFocusLanding';
import { Menu } from '../Menu';
import type { MenuEntry } from '../Menu';
import { HOLD_MS, SLOP_PX, swallowClick } from '../weekgrid';
import { SelectBar } from './SelectBar';
import './inbox.css';
import { Button } from '../ds/Button';
import { Icon } from '../ds/Icon';
import { ConfirmQuestion } from '../ds/Parts';
import { TagPills } from '../ds/TagPill';

/** How far a row is swiped before letting go opens Process: two tap targets, past any wobble of a scroll. */
const SWIPE_PX = 88;

const MENU: readonly MenuEntry[] = [
  { id: 'process', label: 'Process' },
  { id: 'open', label: 'Open' },
  'separator',
  { id: 'delete', label: 'Delete…', tone: 'danger' },
];

/** What the Process button says; with tags chosen it counts what shows, and its name says which tags, as the slot above does. */
export function processWords(n: number, filter: TagFilter | null): { text: string; name: string | undefined } {
  const text = filter ? `Process ${n === 1 ? 'this' : 'these'} ${n}` : `Process ${n} ${n === 1 ? 'item' : 'items'}`;
  return { text, name: filter ? `${text}, tagged ${filter.tags.join(filter.match === 'all' ? ' and ' : ' or ')}` : undefined };
}

export function InboxList(props: {
  rows: readonly InboxRow[];
  phone: boolean;
  onOpen(id: string): void;
  colourOf?(tag: string): TagColour;
  filter?: TagFilter | null;
  /** The page's own controls at the start of the Select row, such as its title and tag filter; drawn even with no rows. */
  lead?(selecting: boolean): ReactNode;
  /** The page's own controls after Select, while not selecting. */
  trail?: ReactNode;
  /** What goes between the Select row and the rows, such as desktop's Process button. */
  under?: ReactNode;
}) {
  const { phone, onOpen, colourOf, filter = null } = props;
  const rows = datedFirst(props.rows);
  const land = useFocusLanding();
  const large = useLargeText();
  const [selecting, setSelecting] = useState(false);
  // The row whose Delete… is asking, in its place.
  const [asking, setAsking] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // The row whose menu is open, where it opens, and the row's name to give focus back to.
  const [menu, setMenu] = useState<{ row: InboxRow; at: { x: number; y: number }; from: HTMLElement | null } | null>(null);
  // The row being swiped, which shows Process behind it.
  const [swiping, setSwiping] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const openTask = useOpenTask();
  const toast = useToast();
  const { clock } = useApp();
  // With what it wrote, for the undo history.
  const remove = useMutation(async (w, id: string) => recorded(w.sql, await deleteTasks(w, [id], clock)));
  const zone = clock.zone();
  const today = useToday();
  if (rows.length === 0 && !props.lead) return null;

  // Anywhere on the row opens the popup, as its name does; its own buttons do their own thing.
  const openRow = (event: MouseEvent, id: string) => {
    if (!(event.target as Element).closest('button, input, a, form')) openTask(id);
  };
  const nameOf = (el: Element) => el.querySelector<HTMLElement>('.rowname');
  // A finger held still on a row opens its menu there. One that moves right first swipes the row, which follows it
  // with Process behind, and let go past SWIPE_PX opens Process; one that moves any other way is scrolling, and lets go.
  const press = (i: InboxRow) => (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' || event.button !== 0) return;
    const row = event.currentTarget;
    const { clientX: x, clientY: y } = event;
    let held = false;
    let swiped = 0;
    const on: Record<string, (ev: Event) => void> = {
      pointermove: (ev) => {
        const m = ev as globalThis.PointerEvent;
        const dx = m.clientX - x;
        if (swiped) {
          swiped = Math.max(1, dx);
          row.style.setProperty('--swipe', `${swiped}px`);
        } else if (!held && dx > SLOP_PX && dx > Math.abs(m.clientY - y)) {
          clearTimeout(timer);
          swiped = dx;
          row.style.setProperty('--swipe', `${dx}px`);
          // Set here rather than through React, so the row slides back the moment it's let go (inbox.css).
          row.toggleAttribute('data-swiping', true);
          setSwiping(i.id);
        } else if (!held && (Math.abs(dx) > SLOP_PX || Math.abs(m.clientY - y) > SLOP_PX)) stop();
      },
      pointerup: () => {
        stop();
        // The release after a hold or a swipe also taps the row; that tap shouldn't open it.
        if (held || swiped) swallowClick(row);
        if (swiped >= SWIPE_PX) onOpen(i.id);
      },
      pointercancel: stop,
    };
    function stop() {
      clearTimeout(timer);
      for (const [k, f] of Object.entries(on)) window.removeEventListener(k, f);
      if (!swiped) return;
      row.style.removeProperty('--swipe');
      row.removeAttribute('data-swiping');
      setSwiping(null);
    }
    for (const [k, f] of Object.entries(on)) window.addEventListener(k, f);
    const timer = setTimeout(() => {
      held = true;
      setMenu({ row: i, at: { x, y }, from: nameOf(row) });
    }, HOLD_MS);
  };
  const rightClick = (i: InboxRow) => (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    setMenu({ row: i, at: { x: event.clientX, y: event.clientY }, from: nameOf(event.currentTarget) });
  };
  const closeMenu = () => {
    menu?.from?.focus();
    setMenu(null);
  };
  const rowEl = (id: string | undefined) => [...(list.current?.querySelectorAll<HTMLElement>('[data-id]') ?? [])].find((el) => el.dataset.id === id);
  const choose = (id: string) => {
    const row = menu?.row;
    setMenu(null);
    if (!row) return;
    if (id === 'process') return onOpen(row.id);
    if (id === 'open') return openTask(row.id);
    // Asks in place, focus on its Cancel.
    setAsking(row.id);
  };
  const cancelDelete = (id: string) => {
    setAsking(null);
    land(() => rowEl(id)?.querySelector<HTMLElement>('.rowname'));
  };
  const deleteRow = async (row: InboxRow) => {
    const at = rows.indexOf(row);
    const next = rows[at + 1] ?? rows[at - 1];
    const done = await remove.run(row.id);
    setAsking(null);
    if (!done) return;
    // Focus goes on to the next row; with nothing left in the list, Undo is the one place left for it.
    if (next) land(() => rowEl(next.id)?.querySelector<HTMLElement>('.rowname'));
    toast.show(`Deleted ${row.title}.`, { step: { name: 'Delete', subject: { type: 'task', id: row.id }, ...done }, focusUndo: !next });
  };

  // Only items still in the Inbox count, so one given a home elsewhere meanwhile drops out.
  const selected = rows.filter((i) => ticked.has(i.id));
  const tick = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // Nothing is written while selecting, so leaving only forgets the ticks.
  const leave = () => {
    setSelecting(false);
    setTicked(new Set());
  };
  const toggle = () => top.current?.querySelector<HTMLElement>('[data-toggle]');
  // A tap on phone WebKit focuses the page around a button rather than the button, so focus is put on it.
  const toggleSelect = () => {
    land(toggle);
    if (selecting) leave();
    else setSelecting(true);
  };
  /** Once the action has saved: focus the item after the first one gone, or Select. With none left, Undo takes it. */
  const done = (gone: readonly string[]) => {
    const at = rows.findIndex((i) => gone.includes(i.id));
    const next = rows.slice(at).find((i) => !gone.includes(i.id));
    const row = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-id]') ?? [])].find((el) => el.dataset.id === next?.id);
    if (rows.some((i) => !gone.includes(i.id))) land(() => row()?.querySelector('button') ?? toggle());
    leave();
  };

  // At the large text sizes only Add to… stays pinned over the rows: the count, Select all and Cancel scroll with them,
  // and Delete… goes after them, as a form's Delete goes last.
  const apart = selecting && large;
  const bar = (
    <div className="inboxbar">
      {props.lead?.(selecting)}
      {selecting && (
        <>
          <Button variant="quiet" size={phone ? 'default' : 'compact'} type="button" onClick={() => setTicked(new Set(rows.map((i) => i.id)))}>
            {filter ? `Select all shown (${rows.length})` : 'Select all'}
          </Button>
          <span className="inboxcount" role="status">
            {selected.length} selected
          </span>
        </>
      )}
      {/* One button that changes its words, so focus stays on it either way. */}
      {rows.length > 0 && (
        <Button variant="quiet" size={phone ? 'default' : 'compact'} className="inboxtoggle" type="button" data-toggle onClick={toggleSelect}>
          {selecting ? 'Cancel' : 'Select'}
        </Button>
      )}
      {!selecting && props.trail}
    </div>
  );
  return (
    <>
      {apart ? (
        <div ref={top}>
          {bar}
          <div className="inboxsel">
            <SelectBar selected={selected} total={rows.length} phone={phone} onDone={done} part="add" />
          </div>
        </div>
      ) : (
        <div ref={top} className={selecting ? 'inboxsel' : undefined}>
          {bar}
          {selecting && <SelectBar selected={selected} total={rows.length} phone={phone} onDone={done} />}
        </div>
      )}
      {props.under}
      {rows.length > 0 && <div ref={list} className="card inboxlist">
        {rows.map((i) => {
          // An item already on the calendar says when, which says its length too, in place of its estimate; one given a
          // day or hours says those.
          const when = whenWords(i, today);
          const est = i.block_start && i.block_end ? (
            <>
              <Icon name="calendar" size={16} />
              {`${dayWord(localDate(i.block_start, zone), today)}, ${formatRange(i.block_start, i.block_end, zone)}`}
            </>
          ) : when ? (
            <>
              <Icon name={when.clock ? 'clock' : 'calendar'} size={16} />
              {when.shown}
            </>
          ) : i.estimate_min ? (
            `${formatMinutes(i.estimate_min)} estimate`
          ) : null;
          // Its tags at the end of the line, less those the filter chose.
          const pills = colourOf && <TagPills tags={tagsShown(i.tags, filter)} colourOf={colourOf} size="meta" />;
          const meta = (est || (colourOf && tagsShown(i.tags, filter).length > 0)) && (
            <>
              {est && <span>{est}</span>}
              {pills}
            </>
          );
          // While selecting, the whole row is the checkbox's label.
          if (selecting) {
            return (
              <label key={i.id} className={`inboxrow inboxtick${phone ? ' phone' : ''}`} data-id={i.id}>
                <input type="checkbox" aria-label={i.title} checked={ticked.has(i.id)} onChange={() => tick(i.id)} />
                <span className="inboxlines">
                  <span className="rowname">{i.title}</span>
                  {meta && <span className="small quiet inboxmeta">{meta}</span>}
                </span>
              </label>
            );
          }
          if (asking === i.id) {
            return (
              <div key={i.id} className="inboxrow inboxasking" data-id={i.id}>
                <ConfirmQuestion
                  question={`Delete ${i.title}?`}
                  line={i.block_start ? 'It goes from the Inbox, and its block comes off the calendar.' : 'It goes from the Inbox.'}
                  yes="Yes, delete"
                  verb="destructive"
                  busy={remove.pending}
                  onYes={() => void deleteRow(i)}
                  onCancel={() => cancelDelete(i.id)}
                />
              </div>
            );
          }
          const name = <TaskName id={i.id} title={i.title} details={!!i.has_notes} className={phone ? 'rowname inboxname' : 'rowname'} />;
          const estimate = meta && <span className="small quiet inboxest inboxmeta">{meta}</span>;
          return phone ? (
            <div key={i.id} className="inboxrow phone whole" data-id={i.id} onClick={(event) => openRow(event, i.id)} onPointerDown={press(i)}>
              {swiping === i.id && (
                <span className="inboxswipe" aria-hidden="true">
                  Process
                </span>
              )}
              {name}
              {estimate}
              <button className="sr" type="button" aria-label={`Process ${i.title}`} onClick={() => onOpen(i.id)} />
            </div>
          ) : (
            <div key={i.id} className="inboxrow whole" data-id={i.id} onClick={(event) => openRow(event, i.id)} onContextMenu={rightClick(i)}>
              <div className="rowmain">
                {name}
                {estimate}
              </div>
            </div>
          );
        })}
      </div>}
      {apart && (
        <div className="inboxafter">
          <SelectBar selected={selected} total={rows.length} phone={phone} onDone={done} part="delete" />
        </div>
      )}
      {menu && <Menu label={menu.row.title} entries={MENU} at={menu.at} onChoose={choose} onClose={closeMenu} />}
    </>
  );
}
